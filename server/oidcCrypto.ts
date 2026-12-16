import crypto from 'node:crypto';
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { assertSafeExternalUrl } from './auth.ts';

export const POST_QUANTUM_OIDC_ALGS = ['ML-DSA-65', 'ML-DSA-87', 'ML-DSA-44'] as const;

export const CLASSICAL_OIDC_ALGS = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
] as const;

export type SupportedOidcSigningAlg =
  | (typeof POST_QUANTUM_OIDC_ALGS)[number]
  | (typeof CLASSICAL_OIDC_ALGS)[number];

export const SUPPORTED_OIDC_SIGNING_ALGS: readonly SupportedOidcSigningAlg[] = [
  ...POST_QUANTUM_OIDC_ALGS,
  ...CLASSICAL_OIDC_ALGS,
];

const SUPPORTED_ALG_SET = new Set<string>(SUPPORTED_OIDC_SIGNING_ALGS);

export interface JsonWebKeyLike extends Record<string, unknown> {
  kty?: string;
  alg?: string;
  use?: string;
  kid?: string;
  key_ops?: string[];
  // RFC 9964 Algorithm Key Pair (AKP) public key (base64url)
  pub?: string;
  // OKP / EC fields
  crv?: string;
  x?: string;
  y?: string;
  // RSA fields
  n?: string;
  e?: string;
}

export interface JwtHeader {
  alg: string;
  kid?: string;
  typ?: string;
  [key: string]: unknown;
}

export interface OidcDiscoveryMetadata {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userInfoEndpoint: string;
  jwksUri: string;
  supportedSigningAlgs: string[];
}

interface MlDsaSpec {
  verifier: {
    verify: (signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array) => boolean;
  };
  publicKeyBytes: number;
  signatureBytes: number;
  // NIST / RFC 9881 SPKI DER OID bytes (2.16.840.1.101.3.4.3.17 / .18 / .19)
  oidDerHex: string;
}

const ML_DSA_SPECS: Record<(typeof POST_QUANTUM_OIDC_ALGS)[number], MlDsaSpec> = {
  'ML-DSA-44': {
    verifier: ml_dsa44,
    publicKeyBytes: 1312,
    signatureBytes: 2420,
    oidDerHex: '0609608648016503040311',
  },
  'ML-DSA-65': {
    verifier: ml_dsa65,
    publicKeyBytes: 1952,
    signatureBytes: 3309,
    oidDerHex: '0609608648016503040312',
  },
  'ML-DSA-87': {
    verifier: ml_dsa87,
    publicKeyBytes: 2592,
    signatureBytes: 4627,
    oidDerHex: '0609608648016503040313',
  },
};

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const CLOCK_SKEW_SECONDS = 60;

const jwksCache = new Map<string, { keys: JsonWebKeyLike[]; expiresAt: number }>();
const discoveryCache = new Map<string, { meta: OidcDiscoveryMetadata; expiresAt: number }>();

export function isPostQuantumSigningAlg(alg: string): alg is (typeof POST_QUANTUM_OIDC_ALGS)[number] {
  return alg === 'ML-DSA-65' || alg === 'ML-DSA-87' || alg === 'ML-DSA-44';
}

export function isSupportedSigningAlg(alg: string): alg is SupportedOidcSigningAlg {
  return SUPPORTED_ALG_SET.has(alg);
}

function normalizeIssuerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function fetchOidcDiscovery(
  issuerUrl: string,
  forceRefresh = false
): Promise<OidcDiscoveryMetadata> {
  const normalizedIssuer = normalizeIssuerUrl(issuerUrl);
  if (!normalizedIssuer) {
    throw new Error('Issuer-URL erforderlich.');
  }

  const cached = discoveryCache.get(normalizedIssuer);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.meta;
  }

  const discoveryUrl = assertSafeExternalUrl(`${normalizedIssuer}/.well-known/openid-configuration`);
  const resp = await fetch(discoveryUrl.toString(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) {
    throw new Error(`OIDC Discovery fehlgeschlagen (HTTP ${resp.status}).`);
  }

  const doc = (await resp.json()) as Record<string, unknown>;
  const algsRaw = Array.isArray(doc.id_token_signing_alg_values_supported)
    ? doc.id_token_signing_alg_values_supported.filter((a): a is string => typeof a === 'string')
    : [];

  const meta: OidcDiscoveryMetadata = {
    issuer: typeof doc.issuer === 'string' && doc.issuer.trim() ? doc.issuer.trim() : normalizedIssuer,
    authorizationEndpoint:
      typeof doc.authorization_endpoint === 'string' ? doc.authorization_endpoint.trim() : '',
    tokenEndpoint: typeof doc.token_endpoint === 'string' ? doc.token_endpoint.trim() : '',
    userInfoEndpoint:
      typeof doc.userinfo_endpoint === 'string' ? doc.userinfo_endpoint.trim() : '',
    jwksUri: typeof doc.jwks_uri === 'string' ? doc.jwks_uri.trim() : '',
    supportedSigningAlgs: algsRaw,
  };

  discoveryCache.set(normalizedIssuer, {
    meta,
    expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS,
  });
  return meta;
}

export async function fetchJwksKeys(
  jwksUri: string,
  forceRefresh = false
): Promise<JsonWebKeyLike[]> {
  const safeUrl = assertSafeExternalUrl(jwksUri);
  const cacheKey = safeUrl.toString();
  const cached = jwksCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.keys;
  }

  const resp = await fetch(cacheKey, {
    headers: { Accept: 'application/jwk-set+json, application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) {
    throw new Error(`JWKS-Schlüssel konnten nicht geladen werden (HTTP ${resp.status}).`);
  }

  const body = (await resp.json()) as { keys?: unknown };
  if (!body || !Array.isArray(body.keys)) {
    throw new Error('Ungültige JWKS-Antwort vom SSO-Anbieter (keys-Array fehlt).');
  }

  const keys = body.keys.filter(
    (item): item is JsonWebKeyLike => Boolean(item) && typeof item === 'object'
  );
  jwksCache.set(cacheKey, { keys, expiresAt: Date.now() + JWKS_CACHE_TTL_MS });
  return keys;
}

function decodeBase64UrlSegment(segment: string, label: string): Buffer {
  if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error(`Ungültiges Base64URL-Segment im ${label}.`);
  }
  return Buffer.from(segment, 'base64url');
}

function parseJsonObjectSegment(segment: string, label: string): Record<string, unknown> {
  const raw = decodeBase64UrlSegment(segment, label).toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Ungültiges JSON im ${label}.`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Unerwartete Struktur im ${label}.`);
  }
  return parsed as Record<string, unknown>;
}

/**
 * Extracts raw FIPS 204 public key bytes from an AKP (RFC 9964) or compatible JWK.
 * Supports raw `pub` bytes (1952 bytes for ML-DSA-65, 2592 bytes for ML-DSA-87, 1312 for ML-DSA-44)
 * and, as a compatibility fallback, SPKI DER-encoded public keys carrying the exact ML-DSA OID.
 */
function extractMlDsaPublicKey(
  jwk: JsonWebKeyLike,
  alg: (typeof POST_QUANTUM_OIDC_ALGS)[number]
): Uint8Array | null {
  const spec = ML_DSA_SPECS[alg];

  // RFC 9964 requires kty: "AKP" with `pub` and matching `alg`.
  // Also tolerate `x` if a provider encodes a raw ML-DSA key in an OKP-like structure.
  const kty = typeof jwk.kty === 'string' ? jwk.kty : '';
  if (kty !== 'AKP' && kty !== 'OKP') {
    return null;
  }
  if (typeof jwk.alg === 'string' && jwk.alg !== alg) {
    return null;
  }
  if (kty === 'OKP' && typeof jwk.crv === 'string' && jwk.crv !== alg) {
    return null;
  }

  const encodedKey =
    typeof jwk.pub === 'string' && jwk.pub.length > 0
      ? jwk.pub
      : kty === 'OKP' && typeof jwk.x === 'string' && jwk.x.length > 0
        ? jwk.x
        : null;
  if (!encodedKey) {
    return null;
  }

  let decoded: Buffer;
  try {
    decoded = decodeBase64UrlSegment(encodedKey, 'JWK-Pub');
  } catch {
    return null;
  }

  if (decoded.length === spec.publicKeyBytes) {
    return new Uint8Array(decoded);
  }

  // Optional SPKI DER wrapper check (exact ML-DSA OID followed by BIT STRING with 0 unused bits)
  if (decoded.length > spec.publicKeyBytes && decoded.length <= spec.publicKeyBytes + 48) {
    const oidBytes = Buffer.from(spec.oidDerHex, 'hex');
    const oidIdx = decoded.indexOf(oidBytes);
    if (oidIdx >= 0) {
      const tail = decoded.subarray(decoded.length - spec.publicKeyBytes);
      // Verify the byte immediately preceding the raw key is the ASN.1 BIT STRING unused-bits byte (0x00)
      if (decoded[decoded.length - spec.publicKeyBytes - 1] === 0x00 && tail.length === spec.publicKeyBytes) {
        return new Uint8Array(tail);
      }
    }
  }

  return null;
}

function verifyMlDsaSignature(
  alg: (typeof POST_QUANTUM_OIDC_ALGS)[number],
  signingInput: Uint8Array,
  signature: Uint8Array,
  jwk: JsonWebKeyLike
): boolean {
  const spec = ML_DSA_SPECS[alg];
  if (signature.length !== spec.signatureBytes) {
    return false;
  }
  const publicKey = extractMlDsaPublicKey(jwk, alg);
  if (!publicKey) {
    return false;
  }
  try {
    return spec.verifier.verify(signature, signingInput, publicKey);
  } catch {
    return false;
  }
}

function verifyClassicalJwsSignature(
  alg: (typeof CLASSICAL_OIDC_ALGS)[number],
  signingInput: Buffer,
  signature: Buffer,
  jwk: JsonWebKeyLike
): boolean {
  const kty = typeof jwk.kty === 'string' ? jwk.kty : '';
  if (typeof jwk.alg === 'string' && jwk.alg !== alg) {
    return false;
  }

  // Enforce strict key-type-to-algorithm pairing (prevents key confusion)
  if ((alg.startsWith('RS') || alg.startsWith('PS')) && kty !== 'RSA') {
    return false;
  }
  if (alg.startsWith('ES') && kty !== 'EC') {
    return false;
  }
  if (alg === 'EdDSA' && kty !== 'OKP') {
    return false;
  }

  let keyObject: crypto.KeyObject;
  try {
    keyObject = crypto.createPublicKey({
      key: jwk as unknown as crypto.JsonWebKey,
      format: 'jwk',
    });
  } catch {
    return false;
  }

  try {
    switch (alg) {
      case 'RS256':
        return crypto.verify('sha256', signingInput, keyObject, signature);
      case 'RS384':
        return crypto.verify('sha384', signingInput, keyObject, signature);
      case 'RS512':
        return crypto.verify('sha512', signingInput, keyObject, signature);
      case 'PS256':
        return crypto.verify(
          'sha256',
          signingInput,
          { key: keyObject, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
          signature
        );
      case 'PS384':
        return crypto.verify(
          'sha384',
          signingInput,
          { key: keyObject, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 },
          signature
        );
      case 'PS512':
        return crypto.verify(
          'sha512',
          signingInput,
          { key: keyObject, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 64 },
          signature
        );
      case 'ES256':
        return crypto.verify('sha256', signingInput, { key: keyObject, dsaEncoding: 'ieee-p1363' }, signature);
      case 'ES384':
        return crypto.verify('sha384', signingInput, { key: keyObject, dsaEncoding: 'ieee-p1363' }, signature);
      case 'ES512':
        return crypto.verify('sha512', signingInput, { key: keyObject, dsaEncoding: 'ieee-p1363' }, signature);
      case 'EdDSA':
        return crypto.verify(null, signingInput, keyObject, signature);
      default:
        return false;
    }
  } catch {
    return false;
  }
}

function selectCandidateKeys(
  keys: JsonWebKeyLike[],
  alg: SupportedOidcSigningAlg,
  kid?: string
): JsonWebKeyLike[] {
  const usable = keys.filter((k) => {
    if (typeof k.use === 'string' && k.use !== 'sig') return false;
    if (Array.isArray(k.key_ops) && !k.key_ops.includes('verify')) return false;
    if (typeof k.alg === 'string' && k.alg !== alg) return false;
    return true;
  });

  if (kid) {
    const exactKid = usable.filter((k) => k.kid === kid);
    if (exactKid.length > 0) return exactKid;
    // Fallback to keys without kid only if none matched the explicit kid
    return usable.filter((k) => !k.kid);
  }
  return usable;
}

export function verifyJwsWithJwksKeys(
  token: string,
  keys: JsonWebKeyLike[]
): { header: JwtHeader; claims: Record<string, unknown>; alg: SupportedOidcSigningAlg } | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Ungültiges JWT-Format (3 Segmente erwartet).');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const headerObj = parseJsonObjectSegment(headerB64, 'JWT-Header');
  const alg = typeof headerObj.alg === 'string' ? headerObj.alg : '';
  if (!alg || alg.toLowerCase() === 'none') {
    throw new Error('Unsignierte Tokens (alg=none) werden abgelehnt.');
  }
  if (!isSupportedSigningAlg(alg)) {
    throw new Error(
      `Signaturalgorithmus „${alg}“ wird nicht unterstützt (unterstützt: ${SUPPORTED_OIDC_SIGNING_ALGS.join(', ')}).`
    );
  }

  const kid = typeof headerObj.kid === 'string' && headerObj.kid.length > 0 ? headerObj.kid : undefined;
  const candidates = selectCandidateKeys(keys, alg, kid);
  if (candidates.length === 0) {
    return null; // Caller may force-refresh JWKS once to handle key rotation
  }

  const signingInputBuf = Buffer.from(`${headerB64}.${payloadB64}`, 'ascii');
  const signatureBuf = decodeBase64UrlSegment(sigB64, 'JWT-Signatur');

  let verified = false;
  if (isPostQuantumSigningAlg(alg)) {
    const signingInputBytes = new Uint8Array(signingInputBuf);
    const signatureBytes = new Uint8Array(signatureBuf);
    for (const key of candidates) {
      if (verifyMlDsaSignature(alg, signingInputBytes, signatureBytes, key)) {
        verified = true;
        break;
      }
    }
  } else {
    for (const key of candidates) {
      if (verifyClassicalJwsSignature(alg, signingInputBuf, signatureBuf, key)) {
        verified = true;
        break;
      }
    }
  }

  if (!verified) {
    return null;
  }

  const claims = parseJsonObjectSegment(payloadB64, 'JWT-Payload');
  return {
    header: headerObj as JwtHeader,
    claims,
    alg,
  };
}

export interface VerifyOidcTokenOptions {
  jwksUri?: string;
  issuerUrl?: string;
  expectedClientId?: string;
  expectedNonce?: string;
  requireExp?: boolean;
  validateAudience?: boolean;
}

export async function verifyOidcToken(
  token: string,
  options: VerifyOidcTokenOptions
): Promise<{ header: JwtHeader; claims: Record<string, unknown>; alg: SupportedOidcSigningAlg }> {
  let jwksUri = options.jwksUri?.trim() || '';
  let expectedIssuer = options.issuerUrl?.trim() || '';

  if (!jwksUri && expectedIssuer) {
    const discovery = await fetchOidcDiscovery(expectedIssuer);
    jwksUri = discovery.jwksUri;
    if (discovery.issuer) {
      expectedIssuer = discovery.issuer;
    }
  }

  if (!jwksUri) {
    throw new Error(
      'JWKS-Endpunkt fehlt zur kryptografischen Prüfung des ID-Tokens. Bitte Issuer-URL oder JWKS-URL im SSO-Anbieter konfigurieren.'
    );
  }

  // First try cached JWKS; if key not found or signature fails (e.g. key rotation), refresh once
  let keys = await fetchJwksKeys(jwksUri, false);
  let verified = verifyJwsWithJwksKeys(token, keys);
  if (!verified) {
    keys = await fetchJwksKeys(jwksUri, true);
    verified = verifyJwsWithJwksKeys(token, keys);
  }

  if (!verified) {
    throw new Error('Kryptografische Signaturprüfung des SSO-Tokens fehlgeschlagen.');
  }

  const { claims, header, alg } = verified;
  const nowSec = Math.floor(Date.now() / 1000);

  // Expiration check
  if (options.requireExp !== false) {
    if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) {
      throw new Error('SSO-Token enthält kein gültiges Ablaufdatum (exp).');
    }
    if (claims.exp + CLOCK_SKEW_SECONDS < nowSec) {
      throw new Error('SSO-Token ist abgelaufen.');
    }
  } else if (typeof claims.exp === 'number' && claims.exp + CLOCK_SKEW_SECONDS < nowSec) {
    throw new Error('SSO-Token ist abgelaufen.');
  }

  // Not-before check
  if (typeof claims.nbf === 'number' && claims.nbf - CLOCK_SKEW_SECONDS > nowSec) {
    throw new Error('SSO-Token ist noch nicht gültig (nbf).');
  }

  // Issuer check
  if (expectedIssuer) {
    const tokenIss = typeof claims.iss === 'string' ? claims.iss.trim() : '';
    if (!tokenIss || normalizeIssuerUrl(tokenIss) !== normalizeIssuerUrl(expectedIssuer)) {
      throw new Error('Aussteller (iss) des SSO-Tokens stimmt nicht mit dem konfigurierten Anbieter überein.');
    }
  }

  // Audience & Authorized Party check
  if (options.validateAudience !== false && options.expectedClientId) {
    const aud = claims.aud;
    const clientId = options.expectedClientId;
    const audMatches =
      typeof aud === 'string'
        ? aud === clientId
        : Array.isArray(aud) && aud.some((a) => a === clientId);
    if (!audMatches) {
      throw new Error('Zielgruppe (aud) des SSO-Tokens stimmt nicht mit der Client ID überein.');
    }
    if (Array.isArray(aud) && aud.length > 1 && typeof claims.azp === 'string' && claims.azp !== clientId) {
      throw new Error('Autorisierte Partei (azp) des SSO-Tokens stimmt nicht mit der Client ID überein.');
    }
  }

  // Nonce replay protection check
  if (options.expectedNonce) {
    if (typeof claims.nonce !== 'string' || claims.nonce !== options.expectedNonce) {
      throw new Error('Sicherheits-Nonce des SSO-Tokens stimmt nicht überein.');
    }
  }

  return { header, claims, alg };
}
