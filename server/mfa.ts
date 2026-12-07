import crypto from 'node:crypto';
import type { Request } from 'express';
import QRCode from 'qrcode';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { hashPassword, verifyPassword } from './auth.ts';
import type { StoredPasskeyRow } from './db.ts';
import type { User } from '../src/types.ts';

// =========================================================
// 1. TOTP (RFC 6238 / RFC 4226) + BASE32 (RFC 4648)
// =========================================================

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error('Ungültiges Base32-Zeichen im 2FA-Schlüssel.');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20)); // 160-bit secret
}

export function generateTotpCode(base32Secret: string, timeStep: number): string {
  const key = base32Decode(base32Secret);
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(timeStep / 0x100000000);
  const low = timeStep >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    10 ** TOTP_DIGITS;

  return String(code).padStart(TOTP_DIGITS, '0');
}

export function verifyTotpCode(
  base32Secret: string,
  rawCode: string,
  lastUsedStep: number | null = null,
  window = 1,
  nowMs = Date.now()
): { valid: true; matchedStep: number } | { valid: false } {
  const cleaned = rawCode.replace(/[\s-]+/g, '');
  if (!/^\d{6}$/.test(cleaned)) {
    return { valid: false };
  }
  const currentStep = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  const inputBuf = Buffer.from(cleaned, 'utf8');

  for (let delta = -window; delta <= window; delta++) {
    const step = currentStep + delta;
    if (lastUsedStep !== null && step <= lastUsedStep) {
      continue;
    }
    const expected = generateTotpCode(base32Secret, step);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length === inputBuf.length && crypto.timingSafeEqual(expectedBuf, inputBuf)) {
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false };
}

export function buildTotpUri(username: string, base32Secret: string, issuer = 'InkFolio'): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(username)}`;
  const params = new URLSearchParams({
    secret: base32Secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export async function generateQrDataUrl(otpauthUrl: string): Promise<string> {
  return QRCode.toDataURL(otpauthUrl, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 220,
    color: {
      dark: '#111318',
      light: '#FFFFFF',
    },
  });
}

// =========================================================
// 2. SINGLE-USE RECOVERY CODES (SCRYPT HASHED)
// =========================================================

export function normalizeRecoveryCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    let part1 = '';
    let part2 = '';
    for (let j = 0; j < 4; j++) {
      part1 += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)];
      part2 += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)];
    }
    codes.push(`${part1}-${part2}`);
  }
  return codes;
}

export function hashRecoveryCodes(plainCodes: string[]): string[] {
  return plainCodes.map((c) => hashPassword(normalizeRecoveryCode(c)));
}

export function consumeRecoveryCode(
  inputCode: string,
  hashedCodes: string[]
): { matched: true; remainingHashes: string[] } | { matched: false } {
  const normalized = normalizeRecoveryCode(inputCode);
  if (normalized.length < 6) return { matched: false };

  for (let i = 0; i < hashedCodes.length; i++) {
    if (verifyPassword(normalized, hashedCodes[i])) {
      const remainingHashes = [...hashedCodes.slice(0, i), ...hashedCodes.slice(i + 1)];
      return { matched: true, remainingHashes };
    }
  }
  return { matched: false };
}

// =========================================================
// 3. WEBAUTHN / PASSKEYS (FIDO2)
// =========================================================

interface StoredChallenge {
  challenge: string;
  rpID: string;
  origin: string;
  userId?: string;
  purpose: 'register' | 'login';
  expiresAt: number;
}

const CHALLENGE_TTL_MS = 1000 * 60 * 5; // 5 minutes
const MAX_STORED_CHALLENGES = 5000;
const webAuthnChallenges = new Map<string, StoredChallenge>();

function pruneChallenges(): void {
  const now = Date.now();
  for (const [k, v] of webAuthnChallenges) {
    if (v.expiresAt < now) {
      webAuthnChallenges.delete(k);
    }
  }
  if (webAuthnChallenges.size > MAX_STORED_CHALLENGES) {
    const excess = webAuthnChallenges.size - MAX_STORED_CHALLENGES;
    let removed = 0;
    for (const k of webAuthnChallenges.keys()) {
      webAuthnChallenges.delete(k);
      removed++;
      if (removed >= excess) break;
    }
  }
}

export function resolveWebAuthnContext(req: Request): { origin: string; rpID: string } {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const forwardedHost = (
    (typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : '') ||
    (typeof req.headers.host === 'string' ? req.headers.host : '')
  )
    .split(',')[0]
    .trim();
  const forwardedProto = (
    (typeof req.headers['x-forwarded-proto'] === 'string' ? req.headers['x-forwarded-proto'] : '') ||
    req.protocol ||
    'http'
  )
    .split(',')[0]
    .trim();

  let candidateUrl = originHeader;
  if (!candidateUrl && forwardedHost) {
    candidateUrl = `${forwardedProto}://${forwardedHost}`;
  }
  if (!candidateUrl && process.env.APP_URL) {
    candidateUrl = process.env.APP_URL;
  }
  if (!candidateUrl) {
    candidateUrl = 'http://localhost:3000';
  }

  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    throw new Error('Ungültige Origin für Passkey-Authentifizierung.');
  }

  // Verify origin host matches request host or APP_URL to prevent forged cross-origin RP IDs
  const allowedHosts = new Set<string>();
  if (forwardedHost) {
    allowedHosts.add(forwardedHost.toLowerCase());
    allowedHosts.add(forwardedHost.split(':')[0].toLowerCase());
  }
  if (process.env.APP_URL) {
    try {
      const appUrl = new URL(process.env.APP_URL);
      allowedHosts.add(appUrl.host.toLowerCase());
      allowedHosts.add(appUrl.hostname.toLowerCase());
    } catch {
      // ignore invalid APP_URL
    }
  }
  allowedHosts.add('localhost');
  allowedHosts.add('127.0.0.1');

  if (
    allowedHosts.size > 0 &&
    !allowedHosts.has(parsed.host.toLowerCase()) &&
    !allowedHosts.has(parsed.hostname.toLowerCase())
  ) {
    throw new Error('Passkey-Origin stimmt nicht mit der Server-Domain überein.');
  }

  return {
    origin: parsed.origin,
    rpID: parsed.hostname,
  };
}

function parseTransports(json: string): AuthenticatorTransport[] {
  try {
    const parsed = JSON.parse(json || '[]');
    if (Array.isArray(parsed)) {
      return parsed.filter((t): t is AuthenticatorTransport => typeof t === 'string');
    }
  } catch {
    // ignore
  }
  return [];
}

export async function createPasskeyRegistrationOptions(
  user: User,
  existingPasskeys: StoredPasskeyRow[],
  req: Request
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  pruneChallenges();
  const { origin, rpID } = resolveWebAuthnContext(req);

  const options = await generateRegistrationOptions({
    rpName: 'InkFolio',
    rpID,
    userName: user.username,
    userDisplayName: user.displayName || user.username,
    userID: Buffer.from(user.id, 'utf8'),
    attestationType: 'none',
    excludeCredentials: existingPasskeys.map((pk) => ({
      id: pk.id,
      transports: parseTransports(pk.transports_json),
    })),
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'preferred',
    },
  });

  webAuthnChallenges.set(`reg:${user.id}`, {
    challenge: options.challenge,
    rpID,
    origin,
    userId: user.id,
    purpose: 'register',
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  });

  return options;
}

export async function verifyPasskeyRegistration(
  userId: string,
  response: RegistrationResponseJSON
): Promise<{
  id: string;
  publicKeyBase64Url: string;
  counter: number;
  deviceType: string;
  backedUp: boolean;
  transports: string[];
}> {
  pruneChallenges();
  const key = `reg:${userId}`;
  const stored = webAuthnChallenges.get(key);
  webAuthnChallenges.delete(key); // Single-use challenge

  if (!stored || stored.expiresAt < Date.now() || stored.purpose !== 'register') {
    throw new Error('Passkey-Registrierung abgelaufen. Bitte Vorgang erneut starten.');
  }

  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: stored.challenge,
    expectedOrigin: stored.origin,
    expectedRPID: stored.rpID,
    requireUserVerification: false,
  });

  if (!verification.verified || !verification.registrationInfo) {
    throw new Error('Passkey-Registrierung konnte nicht verifiziert werden.');
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  return {
    id: credential.id,
    publicKeyBase64Url: Buffer.from(credential.publicKey).toString('base64url'),
    counter: credential.counter,
    deviceType: credentialDeviceType,
    backedUp: credentialBackedUp,
    transports: credential.transports ?? response.response.transports ?? [],
  };
}

export async function createPasskeyLoginOptions(
  req: Request,
  userPasskeys?: StoredPasskeyRow[]
): Promise<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON }> {
  pruneChallenges();
  const { origin, rpID } = resolveWebAuthnContext(req);

  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'preferred',
    allowCredentials:
      userPasskeys && userPasskeys.length > 0
        ? userPasskeys.map((pk) => ({
            id: pk.id,
            transports: parseTransports(pk.transports_json),
          }))
        : undefined,
  });

  const challengeId = crypto.randomBytes(24).toString('base64url');
  webAuthnChallenges.set(`login:${challengeId}`, {
    challenge: options.challenge,
    rpID,
    origin,
    purpose: 'login',
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  });

  return { challengeId, options };
}

export async function verifyPasskeyLogin(
  challengeId: string,
  response: AuthenticationResponseJSON,
  passkeyRow: StoredPasskeyRow
): Promise<{ newCounter: number; backedUp: boolean }> {
  pruneChallenges();
  const key = `login:${challengeId}`;
  const stored = webAuthnChallenges.get(key);
  webAuthnChallenges.delete(key); // Single-use challenge

  if (!stored || stored.expiresAt < Date.now() || stored.purpose !== 'login') {
    throw new Error('Passkey-Anmeldung abgelaufen. Bitte erneut versuchen.');
  }

  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: stored.challenge,
    expectedOrigin: stored.origin,
    expectedRPID: stored.rpID,
    requireUserVerification: false,
    credential: {
      id: passkeyRow.id,
      publicKey: new Uint8Array(Buffer.from(passkeyRow.public_key, 'base64url')),
      counter: Number(passkeyRow.counter ?? 0),
      transports: parseTransports(passkeyRow.transports_json),
    },
  });

  if (!verification.verified) {
    throw new Error('Passkey-Verifizierung fehlgeschlagen.');
  }

  return {
    newCounter: verification.authenticationInfo.newCounter,
    backedUp: verification.authenticationInfo.credentialBackedUp,
  };
}
