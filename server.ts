import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import {
  applyNotebookBackgroundColor,
  clearPageStrokes,
  configureAndMigrateStorage,
  createNotebook,
  createNotebookVersion,
  createPage,
  createPageAttachment,
  createSection,
  createShareLink,
  createUser,
  deleteNotebookVersion,
  deletePageAttachment,
  deletePageBlock,
  deleteShareLink,
  deleteSsoProvider,
  deleteStrokes,
  deleteUser,
  exportMariaDbSqlDump,
  findUserById,
  findUserBySsoSubject,
  findUserByUsername,
  generateId,
  getAdminCount,
  getAttachmentById,
  getDatabaseStatus,
  getNotebookById,
  getNotebookVersionDetail,
  getPageById,
  getSectionById,
  getShareLinkById,
  getShareLinkByToken,
  getSsoAuthPolicy,
  getSsoProviderRaw,
  getStorageStatus,
  getTrashItemMeta,
  getTrashSettings,
  getUploadSettings,
  getUserCount,
  getUserNotebookPermission,
  getUserPagePermission,
  getUserSectionPermission,
  closeDatabase,
  initializeDatabase,
  listNotebooksForUser,
  listNotebookUserPermissions,
  listNotebookVersions,
  listPageAttachmentsRaw,
  listPageBlocks,
  listPages,
  listPagesForUser,
  listPageStrokes,
  listSections,
  listSectionsForUser,
  listShareLinksForTarget,
  listSsoProvidersAdmin,
  listSsoProvidersPublic,
  listStorageTree,
  listTrashItemsForUser,
  listUserDirectory,
  listUsers,
  listUserSharesForTarget,
  mapAttachmentRow,
  maybeCreateAutoNotebookVersion,
  migrateMariaDbToSqlite,
  migrateSqliteToMariaDb,
  nowIso,
  permanentlyDeleteTrashItem,
  purgeExpiredTrash,
  readAttachmentFromStorage,
  readAttachmentRangeFromStorage,
  removeNotebookUserPermission,
  removeUserShareForTarget,
  restoreNotebookVersion,
  restoreTrashItem,
  saveAttachmentBinaryToStorage,
  saveSsoProvider,
  saveStroke,
  searchAccessiblePages,
  seedInitialNotebookForAdmin,
  setSsoOnlySetting,
  setTrashSettings,
  setUploadSettings,
  softDeleteNotebook,
  softDeletePage,
  softDeleteSection,
  syncCurrentStorage,
  testEnvMariaDbConnection,
  testStorageConfig,
  toPublicUser,
  updateNotebook,
  updatePage,
  updatePageAttachmentLayout,
  updateSection,
  createUserPasskey,
  deleteUserPasskey,
  deleteUserTotp,
  enableUserTotp,
  findPasskeyById,
  getUserTotpRow,
  listUserPasskeysPublic,
  listUserPasskeysRaw,
  updatePasskeyUsage,
  updateTotpLastUsedStep,
  updateTotpRecoveryCodes,
  updateUser,
  upsertNotebookUserPermission,
  upsertPageBlock,
  upsertPendingTotp,
  upsertUserShareForTarget,
} from './server/db.ts';
import {
  assertSafeExternalUrl,
  authenticateToken,
  createMediaToken,
  createMfaChallengeToken,
  createSessionToken,
  extractBearerToken,
  hashPassword,
  requireAdmin,
  requireAuth,
  verifyMediaToken,
  verifyMfaChallengeToken,
  verifyPassword,
  type AuthedRequest,
} from './server/auth.ts';
import {
  buildTotpUri,
  consumeRecoveryCode,
  createPasskeyLoginOptions,
  createPasskeyRegistrationOptions,
  generateQrDataUrl,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCodes,
  verifyPasskeyLogin,
  verifyPasskeyRegistration,
  verifyTotpCode,
} from './server/mfa.ts';
import { fetchOidcDiscovery, verifyOidcToken } from './server/oidcCrypto.ts';
import { RealtimeHub } from './server/realtime.ts';
import { evaluatePasswordPolicy } from './src/lib/passwordPolicy.ts';
import {
  ALL_INK_TOOL_TYPES,
  type AttachmentKind,
  type InkStroke,
  type InkToolType,
  type PaperStyle,
  type PermissionLevel,
  type SharedViewPayload,
  type ShareLink,
  type ShareTargetType,
  type StorageConfigInput,
  type TextBlock,
  type TrashEntityType,
  type UserRole,
} from './src/types.ts';

interface PendingSsoState {
  providerId: string;
  codeVerifier: string;
  redirectUri: string;
  nonce?: string;
  createdAt: number;
}

const pendingSsoStates = new Map<string, PendingSsoState>();

function pruneSsoStates(): void {
  const cutoff = Date.now() - 1000 * 60 * 10;
  for (const [k, v] of pendingSsoStates.entries()) {
    if (v.createdAt < cutoff) pendingSsoStates.delete(k);
  }
}

function getAppBaseUrl(req?: express.Request): string {
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  if (req) {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:3000';
    return `${proto}://${host}`;
  }
  return 'http://localhost:3000';
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const VALID_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeOptionalHexColor(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (VALID_HEX_COLOR_RE.test(trimmed)) return trimmed.toUpperCase();
  }
  return undefined;
}

function sanitizeOptionalOpacity(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const num = Number(value);
  if (!Number.isFinite(num)) return undefined;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function sanitizeOptionalZIndex(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const num = Number(value);
  if (!Number.isFinite(num)) return undefined;
  return Math.max(1, Math.min(10000, Math.round(num)));
}

function sanitizeOptionalRotation(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const num = Number(value);
  if (!Number.isFinite(num)) return undefined;
  let d = ((num % 360) + 360) % 360;
  if (d > 180) d -= 360;
  let rounded = Math.round(d * 10) / 10;
  if (rounded <= -180) rounded = 180;
  if (rounded === 0) rounded = 0;
  return rounded;
}

async function ensureEnvBootstrapAdmin(): Promise<void> {
  const envUser = process.env.ADMIN_BOOTSTRAP_USERNAME?.trim();
  const envPass = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!envUser || !envPass) return;

  const existing = await findUserByUsername(envUser);
  if (!existing) {
    const created = await createUser({
      username: envUser,
      displayName: envUser,
      passwordHash: hashPassword(envPass),
      role: 'admin',
      authProvider: 'local',
    });
    await seedInitialNotebookForAdmin(created.id);
  }
}

async function startServer(): Promise<void> {
  await initializeDatabase();
  await ensureEnvBootstrapAdmin();
  await purgeExpiredTrash().catch(() => {});

  // Automatically purge expired trash items every 15 minutes
  setInterval(() => {
    purgeExpiredTrash().catch(() => {});
  }, 15 * 60 * 1000).unref();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));

  // Prevent browsers and reverse proxies from caching auth status, settings, or API responses across restarts
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  const httpServer = http.createServer(app);
  const realtime = new RealtimeHub(httpServer);

  // Healthcheck endpoint for Docker / reverse proxies
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // =========================================================
  // AUTH & FIRST-RUN ADMIN SETUP
  // =========================================================

  app.get('/api/auth/status', async (req, res) => {
    try {
      const count = await getUserCount();
      const ssoProviders = await listSsoProvidersPublic();
      const ssoPolicy = await getSsoAuthPolicy();
      const callbackUrl = `${getAppBaseUrl(req)}/auth/sso/callback`;
      res.json({
        initialized: count > 0,
        ssoProviders,
        ssoOnly: count > 0 && ssoPolicy.effective,
        callbackUrl,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // One-time first-run admin setup (ONLY username & password required)
  app.post('/api/auth/setup', async (req, res) => {
    try {
      const count = await getUserCount();
      if (count > 0) {
        res.status(409).json({ error: 'Die Ersteinrichtung wurde bereits abgeschlossen.' });
        return;
      }

      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (username.length < 3 || username.length > 64 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
        res.status(400).json({
          error: 'Benutzername muss 3–64 Zeichen lang sein (Buchstaben, Zahlen, ., _, -).',
        });
        return;
      }
      const policy = evaluatePasswordPolicy(password);
      if (!policy.valid) {
        res.status(400).json({ error: policy.error });
        return;
      }

      const adminUser = await createUser({
        username,
        displayName: username,
        passwordHash: hashPassword(password),
        role: 'admin',
        authProvider: 'local',
      });

      await seedInitialNotebookForAdmin(adminUser.id);
      const token = createSessionToken(adminUser.id, adminUser.role);
      res.status(201).json({ token, user: adminUser });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const ssoPolicy = await getSsoAuthPolicy();
      if (ssoPolicy.effective) {
        res.status(403).json({
          error: 'Lokale Anmeldung ist deaktiviert. Bitte über SSO anmelden.',
        });
        return;
      }

      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!username || !password) {
        res.status(400).json({ error: 'Bitte Benutzername und Passwort eingeben.' });
        return;
      }

      const envUser = process.env.ADMIN_BOOTSTRAP_USERNAME?.trim();
      const envPass = process.env.ADMIN_BOOTSTRAP_PASSWORD;

      const row = await findUserByUsername(username);
      if (!row || !row.active || row.auth_provider !== 'local') {
        res.status(401).json({ error: 'Ungültige Anmeldedaten.' });
        return;
      }

      const envMatch =
        Boolean(envUser && envPass) &&
        username.toLowerCase() === envUser!.toLowerCase() &&
        password.length === envPass!.length &&
        crypto.timingSafeEqual(Buffer.from(password), Buffer.from(envPass!));

      const hashMatch = verifyPassword(password, row.password_hash);

      if (!envMatch && !hashMatch) {
        res.status(401).json({ error: 'Ungültige Anmeldedaten.' });
        return;
      }

      const totpRow = await getUserTotpRow(row.id);
      if (totpRow && Boolean(totpRow.enabled)) {
        const mfaToken = createMfaChallengeToken(row.id);
        res.json({
          mfaRequired: true,
          mfaToken,
          username: row.username,
        });
        return;
      }

      const user = await toPublicUser(row);
      const token = createSessionToken(user.id, user.role);
      res.json({ mfaRequired: false, token, user });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/login/2fa', async (req, res) => {
    try {
      const ssoPolicy = await getSsoAuthPolicy();
      if (ssoPolicy.effective) {
        res.status(403).json({
          error: 'Lokale Anmeldung ist deaktiviert. Bitte über SSO anmelden.',
        });
        return;
      }

      const mfaToken = typeof req.body?.mfaToken === 'string' ? req.body.mfaToken.trim() : '';
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      if (!mfaToken || !code) {
        res.status(400).json({ error: 'Bitte 2FA-Code oder Wiederherstellungscode eingeben.' });
        return;
      }

      const challenge = verifyMfaChallengeToken(mfaToken);
      if (!challenge) {
        res.status(401).json({ error: '2FA-Sitzung abgelaufen. Bitte erneut anmelden.' });
        return;
      }

      const row = await findUserById(challenge.uid);
      if (!row || !row.active || row.auth_provider !== 'local') {
        res.status(401).json({ error: 'Benutzerkonto ist nicht aktiv.' });
        return;
      }

      const totpRow = await getUserTotpRow(row.id);
      if (!totpRow || !totpRow.enabled) {
        res.status(400).json({ error: '2FA ist für dieses Konto nicht aktiviert.' });
        return;
      }

      let usedRecoveryCode = false;
      let remainingRecoveryCodes: number | undefined;

      const totpCheck = verifyTotpCode(totpRow.secret, code, totpRow.last_used_step);
      if (totpCheck.valid) {
        await updateTotpLastUsedStep(row.id, totpCheck.matchedStep);
      } else {
        let hashes: string[] = [];
        try {
          const parsed = JSON.parse(totpRow.recovery_codes_json || '[]');
          if (Array.isArray(parsed)) hashes = parsed.filter((x): x is string => typeof x === 'string');
        } catch {
          hashes = [];
        }
        const recCheck = consumeRecoveryCode(code, hashes);
        if (!recCheck.matched) {
          res.status(401).json({ error: 'Ungültiger 2FA- oder Wiederherstellungscode.' });
          return;
        }
        await updateTotpRecoveryCodes(row.id, recCheck.remainingHashes);
        usedRecoveryCode = true;
        remainingRecoveryCodes = recCheck.remainingHashes.length;
      }

      const user = await toPublicUser(row);
      const token = createSessionToken(user.id, user.role);
      res.json({ token, user, usedRecoveryCode, remainingRecoveryCodes });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const currentPassword =
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

      if (!currentPassword || !newPassword) {
        res
          .status(400)
          .json({ error: 'Bitte aktuelles Passwort und neues Passwort angeben.' });
        return;
      }

      const row = await findUserById(req.user!.id);
      if (!row || !row.active) {
        res.status(401).json({ error: 'Benutzerkonto ist nicht mehr aktiv.' });
        return;
      }
      if (row.auth_provider !== 'local') {
        res.status(400).json({
          error:
            'Das Passwort von SSO-Konten wird beim zentralen Identitätsanbieter verwaltet und kann hier nicht geändert werden.',
        });
        return;
      }

      const envUser = process.env.ADMIN_BOOTSTRAP_USERNAME?.trim();
      const envPass = process.env.ADMIN_BOOTSTRAP_PASSWORD;
      const envMatch =
        Boolean(envUser && envPass) &&
        row.username.toLowerCase() === envUser!.toLowerCase() &&
        currentPassword.length === envPass!.length &&
        crypto.timingSafeEqual(Buffer.from(currentPassword), Buffer.from(envPass!));

      const hashMatch = verifyPassword(currentPassword, row.password_hash);
      if (!hashMatch && !envMatch) {
        res.status(401).json({ error: 'Das aktuelle Passwort ist nicht korrekt.' });
        return;
      }

      if (newPassword === currentPassword) {
        res.status(400).json({
          error: 'Das neue Passwort muss sich vom aktuellen Passwort unterscheiden.',
        });
        return;
      }

      const policy = evaluatePasswordPolicy(newPassword);
      if (!policy.valid) {
        res.status(400).json({ error: policy.error });
        return;
      }

      const updatedUser = await updateUser(row.id, {
        passwordHash: hashPassword(newPassword),
      });
      if (!updatedUser) {
        res.status(404).json({ error: 'Benutzerkonto nicht gefunden.' });
        return;
      }
      const token = createSessionToken(updatedUser.id, updatedUser.role);
      res.json({ ok: true, token, user: updatedUser });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================
  // ACCOUNT SECURITY: 2FA (TOTP) & PASSKEYS (WEBAUTHN)
  // =========================================================

  app.get('/api/auth/security', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.user!.authProvider !== 'local') {
        res.json({
          totpEnabled: false,
          totpEnabledAt: null,
          recoveryCodesRemaining: 0,
          passkeys: [],
        });
        return;
      }
      const [totpRow, passkeys] = await Promise.all([
        getUserTotpRow(req.user!.id),
        listUserPasskeysPublic(req.user!.id),
      ]);
      let recoveryCodesRemaining = 0;
      if (totpRow && totpRow.enabled) {
        try {
          const parsed = JSON.parse(totpRow.recovery_codes_json || '[]');
          if (Array.isArray(parsed)) recoveryCodesRemaining = parsed.length;
        } catch {
          recoveryCodesRemaining = 0;
        }
      }
      res.json({
        totpEnabled: Boolean(totpRow?.enabled),
        totpEnabledAt: totpRow?.enabled ? totpRow.enabled_at : null,
        recoveryCodesRemaining,
        passkeys,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/2fa/setup', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.user!.authProvider !== 'local') {
        res.status(400).json({ error: 'Für SSO-Konten wird 2FA direkt über den SSO-Anbieter verwaltet.' });
        return;
      }
      const existing = await getUserTotpRow(req.user!.id);
      if (existing && Boolean(existing.enabled)) {
        res.status(409).json({ error: '2FA ist für dieses Konto bereits aktiviert.' });
        return;
      }
      const secret = generateTotpSecret();
      await upsertPendingTotp(req.user!.id, secret);
      const otpauthUrl = buildTotpUri(req.user!.username, secret, 'InkFolio');
      const qrDataUrl = await generateQrDataUrl(otpauthUrl);
      res.json({ qrDataUrl, manualSecret: secret, otpauthUrl });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/2fa/verify-setup', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.user!.authProvider !== 'local') {
        res.status(400).json({ error: 'Für SSO-Konten wird 2FA direkt über den SSO-Anbieter verwaltet.' });
        return;
      }
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      if (!code) {
        res.status(400).json({ error: 'Bitte den 6-stelligen Code aus der Authenticator-App eingeben.' });
        return;
      }
      const row = await getUserTotpRow(req.user!.id);
      if (!row) {
        res.status(400).json({ error: 'Bitte starte zuerst die 2FA-Einrichtung.' });
        return;
      }
      if (Boolean(row.enabled)) {
        res.status(409).json({ error: '2FA ist bereits aktiviert.' });
        return;
      }
      const check = verifyTotpCode(row.secret, code, null);
      if (!check.valid) {
        res.status(400).json({ error: 'Der eingegebene 2FA-Code ist ungültig.' });
        return;
      }

      const recoveryCodes = generateRecoveryCodes(8);
      const hashed = hashRecoveryCodes(recoveryCodes);
      await enableUserTotp(req.user!.id, hashed, check.matchedStep);
      res.json({ ok: true, recoveryCodes });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/2fa/disable', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const currentPassword =
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

      const userRow = await findUserById(req.user!.id);
      if (!userRow || !userRow.active) {
        res.status(401).json({ error: 'Benutzerkonto ist nicht aktiv.' });
        return;
      }
      if (userRow.auth_provider !== 'local') {
        res.status(400).json({ error: 'Für SSO-Konten wird 2FA direkt über den SSO-Anbieter verwaltet.' });
        return;
      }

      const totpRow = await getUserTotpRow(userRow.id);
      if (!totpRow || !totpRow.enabled) {
        res.status(400).json({ error: '2FA ist derzeit nicht aktiviert.' });
        return;
      }

      if (userRow.auth_provider === 'local') {
        const envUser = process.env.ADMIN_BOOTSTRAP_USERNAME?.trim();
        const envPass = process.env.ADMIN_BOOTSTRAP_PASSWORD;
        const envMatch =
          Boolean(envUser && envPass) &&
          userRow.username.toLowerCase() === envUser!.toLowerCase() &&
          currentPassword.length === envPass!.length &&
          crypto.timingSafeEqual(Buffer.from(currentPassword), Buffer.from(envPass!));
        if (!currentPassword || (!verifyPassword(currentPassword, userRow.password_hash) && !envMatch)) {
          res.status(401).json({ error: 'Aktuelles Passwort ist nicht korrekt.' });
          return;
        }
      }

      if (!code) {
        res.status(400).json({ error: 'Bitte aktuellen 2FA-Code oder Wiederherstellungscode angeben.' });
        return;
      }
      const totpCheck = verifyTotpCode(totpRow.secret, code, totpRow.last_used_step);
      let codeValid = totpCheck.valid;
      if (!codeValid) {
        let hashes: string[] = [];
        try {
          const parsed = JSON.parse(totpRow.recovery_codes_json || '[]');
          if (Array.isArray(parsed)) hashes = parsed.filter((x): x is string => typeof x === 'string');
        } catch {
          hashes = [];
        }
        codeValid = consumeRecoveryCode(code, hashes).matched;
      }
      if (!codeValid) {
        res.status(401).json({ error: 'Ungültiger 2FA- oder Wiederherstellungscode.' });
        return;
      }

      await deleteUserTotp(userRow.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/2fa/recovery-codes/regenerate', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.user!.authProvider !== 'local') {
        res.status(400).json({ error: 'Für SSO-Konten wird 2FA direkt über den SSO-Anbieter verwaltet.' });
        return;
      }
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      if (!code) {
        res.status(400).json({ error: 'Bitte aktuellen 6-stelligen 2FA-Code bestätigen.' });
        return;
      }
      const totpRow = await getUserTotpRow(req.user!.id);
      if (!totpRow || !totpRow.enabled) {
        res.status(400).json({ error: '2FA ist nicht aktiviert.' });
        return;
      }
      const check = verifyTotpCode(totpRow.secret, code, totpRow.last_used_step);
      if (!check.valid) {
        res.status(401).json({ error: 'Ungültiger 2FA-Code.' });
        return;
      }
      await updateTotpLastUsedStep(req.user!.id, check.matchedStep);
      const recoveryCodes = generateRecoveryCodes(8);
      await updateTotpRecoveryCodes(req.user!.id, hashRecoveryCodes(recoveryCodes));
      res.json({ ok: true, recoveryCodes });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Passkey registration (authenticated, local accounts only)
  app.post('/api/auth/passkeys/register/options', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.user!.authProvider !== 'local') {
        res.status(400).json({ error: 'Für SSO-Konten werden Passkeys direkt über den SSO-Anbieter verwaltet.' });
        return;
      }
      const existing = await listUserPasskeysRaw(req.user!.id);
      const options = await createPasskeyRegistrationOptions(req.user!, existing, req);
      res.json({ options });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/passkeys/register/verify', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.user!.authProvider !== 'local') {
        res.status(400).json({ error: 'Für SSO-Konten werden Passkeys direkt über den SSO-Anbieter verwaltet.' });
        return;
      }
      const response = req.body?.response;
      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
      if (!response || typeof response !== 'object') {
        res.status(400).json({ error: 'Fehlende Passkey-Antwort.' });
        return;
      }
      const verified = await verifyPasskeyRegistration(req.user!.id, response);
      const existing = await findPasskeyById(verified.id);
      if (existing) {
        res.status(409).json({ error: 'Dieser Passkey ist bereits registriert.' });
        return;
      }
      const passkey = await createUserPasskey({
        id: verified.id,
        userId: req.user!.id,
        name: rawName || 'Passkey',
        publicKeyBase64Url: verified.publicKeyBase64Url,
        counter: verified.counter,
        deviceType: verified.deviceType,
        backedUp: verified.backedUp,
        transports: verified.transports,
      });
      res.status(201).json({ ok: true, passkey });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/auth/passkeys/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.user!.authProvider !== 'local') {
        res.status(400).json({ error: 'Für SSO-Konten werden Passkeys direkt über den SSO-Anbieter verwaltet.' });
        return;
      }
      const removed = await deleteUserPasskey(req.params.id, req.user!.id);
      if (!removed) {
        res.status(404).json({ error: 'Passkey nicht gefunden.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Passkey passwordless login (public, local accounts only)
  app.post('/api/auth/passkeys/login/options', async (req, res) => {
    try {
      const ssoPolicy = await getSsoAuthPolicy();
      if (ssoPolicy.effective) {
        res.status(403).json({
          error: 'Lokale Anmeldung ist deaktiviert. Bitte über SSO anmelden.',
        });
        return;
      }

      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      let userPasskeys = undefined;
      if (username) {
        const userRow = await findUserByUsername(username);
        if (userRow && userRow.active && userRow.auth_provider === 'local') {
          const rows = await listUserPasskeysRaw(userRow.id);
          if (rows.length > 0) {
            userPasskeys = rows;
          }
        }
      }
      const { challengeId, options } = await createPasskeyLoginOptions(req, userPasskeys);
      res.json({ challengeId, options });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/passkeys/login/verify', async (req, res) => {
    try {
      const ssoPolicy = await getSsoAuthPolicy();
      if (ssoPolicy.effective) {
        res.status(403).json({
          error: 'Lokale Anmeldung ist deaktiviert. Bitte über SSO anmelden.',
        });
        return;
      }

      const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
      const response = req.body?.response;
      if (!challengeId || !response || typeof response !== 'object' || typeof response.id !== 'string') {
        res.status(400).json({ error: 'Ungültige Passkey-Anmeldedaten.' });
        return;
      }

      const passkeyRow = await findPasskeyById(response.id);
      if (!passkeyRow) {
        res.status(401).json({ error: 'Unbekannter Passkey.' });
        return;
      }

      const userRow = await findUserById(passkeyRow.user_id);
      if (!userRow || !userRow.active) {
        res.status(401).json({ error: 'Benutzerkonto ist nicht aktiv.' });
        return;
      }
      if (userRow.auth_provider !== 'local') {
        res.status(403).json({ error: 'Bitte über den SSO-Anbieter anmelden.' });
        return;
      }

      const verified = await verifyPasskeyLogin(challengeId, response, passkeyRow);
      await updatePasskeyUsage(passkeyRow.id, verified.newCounter, verified.backedUp);

      const user = await toPublicUser(userRow);
      const token = createSessionToken(user.id, user.role);
      res.json({ token, user });
    } catch (err) {
      res.status(401).json({ error: (err as Error).message });
    }
  });

  // =========================================================
  // SSO (OIDC / OAuth2) POPUP FLOW
  // =========================================================

  app.get('/api/auth/sso/:id/url', async (req, res) => {
    try {
      pruneSsoStates();
      const provider = await getSsoProviderRaw(req.params.id);
      if (!provider || !provider.enabled) {
        res.status(404).json({ error: 'SSO-Anbieter nicht gefunden oder deaktiviert.' });
        return;
      }

      const authUrlParsed = assertSafeExternalUrl(provider.authorization_url);
      const clientId = provider.client_id || process.env.SSO_CLIENT_ID || '';
      if (!clientId) {
        res.status(400).json({ error: 'Client ID für diesen SSO-Anbieter fehlt.' });
        return;
      }

      const state = crypto.randomBytes(24).toString('base64url');
      const codeVerifier = crypto.randomBytes(32).toString('base64url');
      const codeChallenge = crypto
        .createHash('sha256')
        .update(codeVerifier)
        .digest('base64url');

      const scopeStr = provider.scopes || 'openid profile email';
      const isOidcScope = /\bopenid\b/i.test(scopeStr);
      const nonce = isOidcScope ? crypto.randomBytes(24).toString('base64url') : undefined;

      const redirectUri = `${getAppBaseUrl(req)}/auth/sso/callback`;
      pendingSsoStates.set(state, {
        providerId: provider.id,
        codeVerifier,
        redirectUri,
        nonce,
        createdAt: Date.now(),
      });

      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: scopeStr,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });
      if (nonce) {
        params.set('nonce', nonce);
      }

      res.json({ url: `${authUrlParsed.toString()}?${params.toString()}` });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  const handleSsoCallback = async (req: express.Request, res: express.Response) => {
    const renderErrorHtml = (message: string) => {
      res.status(400).send(`<!doctype html>
        <html lang="de"><head><meta charset="utf-8"><title>SSO Anmeldung fehlgeschlagen</title></head>
        <body style="font-family:sans-serif;padding:24px;color:#111827">
          <h2>SSO Anmeldung fehlgeschlagen</h2>
          <p>${escapeHtml(message)}</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'SSO_AUTH_ERROR', error: ${JSON.stringify(message).replace(/</g, '\\u003c')} }, '*');
            }
          </script>
        </body></html>`);
    };

    try {
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const errParam = typeof req.query.error === 'string' ? req.query.error : '';

      if (errParam) {
        renderErrorHtml(`Anbieter meldete Fehler: ${errParam}`);
        return;
      }
      if (!code || !state) {
        renderErrorHtml('Fehlender Autorisierungscode oder Status-Parameter.');
        return;
      }

      const pending = pendingSsoStates.get(state);
      pendingSsoStates.delete(state);
      if (!pending) {
        renderErrorHtml('SSO-Sitzung abgelaufen oder ungültig. Bitte erneut versuchen.');
        return;
      }

      const provider = await getSsoProviderRaw(pending.providerId);
      if (!provider || !provider.enabled) {
        renderErrorHtml('SSO-Anbieter ist nicht mehr aktiv.');
        return;
      }

      const tokenUrl = assertSafeExternalUrl(provider.token_url);
      const clientId = provider.client_id || process.env.SSO_CLIENT_ID || '';
      const clientSecret = provider.client_secret || process.env.SSO_CLIENT_SECRET || '';

      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: pending.redirectUri,
        client_id: clientId,
        code_verifier: pending.codeVerifier,
      });
      if (clientSecret) {
        body.set('client_secret', clientSecret);
      }

      const tokenRes = await fetch(tokenUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(10_000),
      });

      if (!tokenRes.ok) {
        renderErrorHtml(`Token-Austausch fehlgeschlagen (HTTP ${tokenRes.status}).`);
        return;
      }

      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        id_token?: string;
      };

      const jwksUri = (provider.jwks_uri || '').trim();
      const issuerUrl = (provider.issuer_url || '').trim();

      let idTokenSub = '';
      let subject = '';
      let email: string | null = null;
      let displayName = '';
      let preferredUsername = '';

      // 1. Cryptographically verify OIDC id_token (supports ML-DSA-65, ML-DSA-87, ML-DSA-44, RS*, PS*, ES*, EdDSA)
      if (tokenJson.id_token && (jwksUri || issuerUrl)) {
        const verified = await verifyOidcToken(tokenJson.id_token, {
          jwksUri,
          issuerUrl,
          expectedClientId: clientId,
          expectedNonce: pending.nonce,
          requireExp: true,
          validateAudience: true,
        });
        const claims = verified.claims;
        idTokenSub = typeof claims.sub === 'string' ? claims.sub : '';
        subject = idTokenSub;
        email = typeof claims.email === 'string' ? claims.email : null;
        displayName = String(claims.name || claims.preferred_username || email || '');
        preferredUsername = String(claims.preferred_username || email?.split('@')[0] || '');
      }

      // 2. Fetch UserInfo endpoint (supports both JSON and signed JWT responses, e.g. ML-DSA-65/87)
      if (provider.user_info_url && tokenJson.access_token) {
        const uiUrl = assertSafeExternalUrl(provider.user_info_url);
        const uiRes = await fetch(uiUrl.toString(), {
          headers: {
            Authorization: `Bearer ${tokenJson.access_token}`,
            Accept: 'application/json, application/jwt',
          },
          signal: AbortSignal.timeout(10_000),
        });
        if (uiRes.ok) {
          const contentType = (uiRes.headers.get('content-type') || '').toLowerCase();
          let ui: Record<string, unknown>;
          if (contentType.includes('application/jwt')) {
            const rawJwt = (await uiRes.text()).trim();
            const verifiedUi = await verifyOidcToken(rawJwt, {
              jwksUri,
              issuerUrl,
              expectedClientId: clientId,
              requireExp: false,
              validateAudience: false,
            });
            ui = verifiedUi.claims;
          } else {
            ui = (await uiRes.json()) as Record<string, unknown>;
          }

          const uiSub = String(ui.sub || ui.id || '');
          if (idTokenSub && uiSub && uiSub !== idTokenSub) {
            renderErrorHtml(
              'Benutzerkennung (sub) zwischen ID-Token und UserInfo-Antwort stimmt nicht überein.'
            );
            return;
          }
          if (!subject && uiSub) {
            subject = uiSub;
          }
          if (typeof ui.email === 'string' && ui.email) {
            email = ui.email;
          }
          const uiDisplayName = String(ui.name || ui.preferred_username || ui.login || email || '');
          if (uiDisplayName) {
            displayName = uiDisplayName;
          }
          const uiPreferred = String(
            ui.preferred_username || ui.login || email?.split('@')[0] || ''
          );
          if (uiPreferred) {
            preferredUsername = uiPreferred;
          }
        }
      } else if (tokenJson.id_token && !jwksUri && !issuerUrl) {
        renderErrorHtml(
          'Für die kryptografische Prüfung des ID-Tokens muss eine Issuer-URL oder JWKS-URL im SSO-Anbieter hinterlegt sein.'
        );
        return;
      }

      if (!subject) {
        renderErrorHtml('Benutzerkennung (sub) konnte vom SSO-Anbieter nicht gelesen werden.');
        return;
      }

      const ssoSubjectKey = `${provider.id}:${subject}`;
      let userRow = await findUserBySsoSubject(ssoSubjectKey);

      if (!userRow) {
        if (!provider.auto_provision) {
          renderErrorHtml('Automatische Benutzeranlage (Auto-Provisioning) ist für diesen SSO-Anbieter deaktiviert.');
          return;
        }
        let baseUsername = (preferredUsername || `sso_${subject.slice(0, 8)}`)
          .replace(/[^a-zA-Z0-9._-]/g, '_')
          .slice(0, 48);
        if (baseUsername.length < 3) baseUsername = `user_${baseUsername}`;
        if (await findUserByUsername(baseUsername)) {
          baseUsername = `${baseUsername}_${crypto.randomBytes(2).toString('hex')}`;
        }

        const created = await createUser({
          username: baseUsername,
          displayName: displayName || baseUsername,
          email,
          passwordHash: null,
          role: 'member',
          authProvider: 'sso',
          ssoSubject: ssoSubjectKey,
        });
        userRow = await findUserById(created.id);
      }

      if (!userRow || !userRow.active) {
        renderErrorHtml('Dieses Benutzerkonto ist deaktiviert.');
        return;
      }

      const publicUser = await toPublicUser(userRow);
      const token = createSessionToken(publicUser.id, publicUser.role);

      res.send(`<!doctype html>
        <html lang="de"><head><meta charset="utf-8"><title>Anmeldung erfolgreich</title></head>
        <body style="font-family:sans-serif;padding:24px;color:#111827">
          <p>Anmeldung erfolgreich. Dieses Fenster wird automatisch geschlossen.</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'SSO_AUTH_SUCCESS', token: ${JSON.stringify(token)} }, '*');
              window.close();
            } else {
              window.location.href = '/';
            }
          </script>
        </body></html>`);
    } catch (err) {
      renderErrorHtml((err as Error).message);
    }
  };

  app.get(['/auth/sso/callback', '/auth/sso/callback/'], handleSsoCallback);

  // =========================================================
  // NOTEBOOKS, SECTIONS, PAGES, BLOCKS & STROKES
  // =========================================================

  app.get('/api/notebooks', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const notebooks = await listNotebooksForUser(req.user!);
      res.json({ notebooks });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/notebooks', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const color = typeof req.body?.color === 'string' ? req.body.color : '#6B21A8';
      if (!name) {
        res.status(400).json({ error: 'Name des Notizbuchs ist erforderlich.' });
        return;
      }
      const notebook = await createNotebook(req.user!.id, name, color);
      realtime.broadcastStructureChanged(notebook.id);
      res.status(201).json({ notebook });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/notebooks/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, req.params.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung für dieses Notizbuch.' });
        return;
      }
      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 160) : '';
      const rawColor = sanitizeOptionalHexColor(req.body?.color);
      const color = rawColor ?? nb.color;
      if (!name) {
        res.status(400).json({ error: 'Name darf nicht leer sein.' });
        return;
      }
      await updateNotebook(req.params.id, name, color);
      realtime.broadcastStructureChanged(req.params.id);
      triggerAutoVersion(req.params.id, req.user);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/notebooks/:id/background', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, req.params.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      const backgroundColor = sanitizeOptionalHexColor(req.body?.backgroundColor);
      if (backgroundColor === undefined) {
        res.status(400).json({ error: 'Ungültige Hintergrundfarbe.' });
        return;
      }
      const updatedPageIds = await applyNotebookBackgroundColor(req.params.id, backgroundColor);
      for (const pid of updatedPageIds) {
        realtime.notifyPageUpdated(pid, { backgroundColor });
      }
      realtime.broadcastStructureChanged(req.params.id);
      triggerAutoVersion(req.params.id, req.user);
      res.json({ ok: true, updatedPageIds });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/notebooks/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, req.params.id);
      if (perm !== 'admin') {
        res.status(403).json({ error: 'Nur Eigentümer oder Administratoren können ein Notizbuch löschen.' });
        return;
      }
      await softDeleteNotebook(req.params.id, req.user!.id);
      realtime.broadcastStructureChanged(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================
  // NOTEBOOK VERSION HISTORY (VERSIONSVERWALTUNG)
  // =========================================================

  const triggerAutoVersion = (notebookId: string, user: AuthedRequest['user']) => {
    if (!user || !notebookId) return;
    void maybeCreateAutoNotebookVersion(notebookId, user).catch(() => {});
  };

  app.get('/api/notebooks/:id/versions', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, nb.id);
      if (!perm) {
        res.status(403).json({ error: 'Versionsverlauf ist nur mit Zugriff auf das gesamte Notizbuch verfügbar.' });
        return;
      }
      const versions = await listNotebookVersions(nb.id);
      res.json({ versions, permission: perm });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/notebooks/:id/versions/:versionId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, nb.id);
      if (!perm) {
        res.status(403).json({ error: 'Versionsverlauf ist nur mit Zugriff auf das gesamte Notizbuch verfügbar.' });
        return;
      }
      const version = await getNotebookVersionDetail(nb.id, req.params.versionId);
      if (!version) {
        res.status(404).json({ error: 'Version nicht gefunden.' });
        return;
      }
      res.json({ version });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/notebooks/:id/versions', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, nb.id);
      if (perm !== 'write' && perm !== 'admin') {
        res.status(403).json({ error: 'Keine Schreibberechtigung für dieses Notizbuch.' });
        return;
      }
      const label = typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 160) : '';
      const version = await createNotebookVersion(nb.id, req.user!, {
        label,
        triggerType: 'manual',
      });
      if (!version) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      res.status(201).json({ version });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/notebooks/:id/versions/:versionId/restore', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, nb.id);
      if (perm !== 'write' && perm !== 'admin') {
        res.status(403).json({ error: 'Keine Schreibberechtigung zum Wiederherstellen.' });
        return;
      }
      const pageId = typeof req.body?.pageId === 'string' && req.body.pageId.trim()
        ? req.body.pageId.trim()
        : undefined;
      const result = await restoreNotebookVersion(nb.id, req.params.versionId, req.user!, { pageId });
      if (!result) {
        res.status(404).json({ error: pageId ? 'Seite in dieser Version nicht gefunden.' : 'Version nicht gefunden.' });
        return;
      }
      realtime.broadcastStructureChanged(nb.id);
      for (const pid of result.restoredPageIds) {
        realtime.notifyPageUpdated(pid, {});
      }
      res.json({
        ok: true,
        restoredSectionIds: result.restoredSectionIds,
        restoredPageIds: result.restoredPageIds,
        backupVersion: result.backupVersion,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/notebooks/:id/versions/:versionId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, nb.id);
      if (perm !== 'admin') {
        res.status(403).json({ error: 'Nur Eigentümer oder Administratoren können Versionen löschen.' });
        return;
      }
      const deleted = await deleteNotebookVersion(nb.id, req.params.versionId);
      if (!deleted) {
        res.status(404).json({ error: 'Version nicht gefunden.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/notebooks/:id/sections', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const result = await listSectionsForUser(req.user!, req.params.id);
      if (!result) {
        res.status(403).json({ error: 'Kein Zugriff auf dieses Notizbuch.' });
        return;
      }
      res.json({
        sections: result.sections,
        permission: result.notebookPermission ?? 'read',
        notebookPermission: result.notebookPermission,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/notebooks/:id/sections', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, req.params.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const color = typeof req.body?.color === 'string' ? req.body.color : '#1D4ED8';
      if (!name) {
        res.status(400).json({ error: 'Abschnittsname erforderlich.' });
        return;
      }
      const section = await createSection(req.params.id, name, color);
      await createPage(section.id, 'Unbenannte Seite', 'ruled');
      realtime.broadcastStructureChanged(req.params.id);
      triggerAutoVersion(req.params.id, req.user);
      res.status(201).json({ section });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/sections/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sec = await getSectionById(req.params.id);
      if (!sec) {
        res.status(404).json({ error: 'Abschnitt nicht gefunden.' });
        return;
      }
      const perm = await getUserSectionPermission(req.user!, sec.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      const name =
        typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 160) : sec.name;
      if (!name) {
        res.status(400).json({ error: 'Abschnittsname darf nicht leer sein.' });
        return;
      }
      const rawColor = sanitizeOptionalHexColor(req.body?.color);
      const color = rawColor ?? sec.color;
      await updateSection(sec.id, name, color);
      realtime.broadcastStructureChanged(sec.notebookId);
      triggerAutoVersion(sec.notebookId, req.user);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/sections/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sec = await getSectionById(req.params.id);
      if (!sec) {
        res.status(404).json({ error: 'Abschnitt nicht gefunden.' });
        return;
      }
      const [nbPerm, secPerm] = await Promise.all([
        getUserNotebookPermission(req.user!, sec.notebookId),
        getUserSectionPermission(req.user!, sec.id),
      ]);
      if (nbPerm !== 'admin' && nbPerm !== 'write' && secPerm !== 'admin') {
        res.status(403).json({ error: 'Keine Berechtigung zum Löschen dieses Abschnitts.' });
        return;
      }
      await softDeleteSection(sec.id, req.user!.id);
      realtime.broadcastStructureChanged(sec.notebookId);
      triggerAutoVersion(sec.notebookId, req.user);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/sections/:id/pages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sec = await getSectionById(req.params.id);
      if (!sec) {
        res.status(404).json({ error: 'Abschnitt nicht gefunden.' });
        return;
      }
      const result = await listPagesForUser(req.user!, sec.id);
      if (!result) {
        res.status(403).json({ error: 'Kein Zugriff.' });
        return;
      }
      res.json({
        pages: result.pages,
        sectionPermission: result.sectionPermission,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/sections/:id/pages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sec = await getSectionById(req.params.id);
      if (!sec) {
        res.status(404).json({ error: 'Abschnitt nicht gefunden.' });
        return;
      }
      const perm = await getUserSectionPermission(req.user!, sec.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      const title = typeof req.body?.title === 'string' ? req.body.title : 'Unbenannte Seite';
      const paperStyle: PaperStyle = ['blank', 'ruled', 'grid', 'dotted'].includes(req.body?.paperStyle)
        ? req.body.paperStyle
        : 'ruled';
      const page = await createPage(sec.id, title, paperStyle);
      realtime.broadcastStructureChanged(sec.notebookId);
      triggerAutoVersion(sec.notebookId, req.user);
      res.status(201).json({ page });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/pages/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const perm = await getUserPagePermission(req.user!, page.id);
      if (!perm) {
        res.status(403).json({ error: 'Kein Zugriff.' });
        return;
      }
      const [blocks, strokes, rawAttachments, uploadSettings] = await Promise.all([
        listPageBlocks(page.id),
        listPageStrokes(page.id),
        listPageAttachmentsRaw(page.id),
        getUploadSettings(),
      ]);
      const attachments = rawAttachments.map((row) =>
        mapAttachmentRow(row, createMediaToken(row.id))
      );
      res.json({
        page,
        blocks,
        strokes,
        attachments,
        permission: perm,
        maxUploadSizeMb: uploadSettings.maxUploadSizeMb,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/pages/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const perm = await getUserPagePermission(req.user!, page.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      const patch: {
        title?: string;
        paperStyle?: PaperStyle;
        backgroundColor?: string | null;
        inkLayerZIndex?: number | null;
        inkLayerHidden?: boolean;
      } = {};
      if (typeof req.body?.title === 'string') {
        patch.title = req.body.title.trim().slice(0, 200) || 'Unbenannte Seite';
      }
      if (['blank', 'ruled', 'grid', 'dotted'].includes(req.body?.paperStyle)) {
        patch.paperStyle = req.body.paperStyle;
      }
      const bgColor = sanitizeOptionalHexColor(req.body?.backgroundColor);
      if (bgColor !== undefined) {
        patch.backgroundColor = bgColor;
      }
      if (req.body?.inkLayerZIndex === null) {
        patch.inkLayerZIndex = null;
      } else if (req.body?.inkLayerZIndex !== undefined) {
        const parsedInkZ = sanitizeOptionalZIndex(req.body.inkLayerZIndex);
        if (parsedInkZ !== undefined) {
          patch.inkLayerZIndex = parsedInkZ;
        }
      }
      if (typeof req.body?.inkLayerHidden === 'boolean') {
        patch.inkLayerHidden = req.body.inkLayerHidden;
      }
      const updated = await updatePage(page.id, patch);
      realtime.notifyPageUpdated(page.id, patch);
      if (patch.title !== undefined) {
        realtime.broadcastStructureChanged(page.notebookId);
      }
      triggerAutoVersion(page.notebookId, req.user);
      res.json({ page: updated });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/pages/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const [secPerm, pagePerm] = await Promise.all([
        getUserSectionPermission(req.user!, page.sectionId),
        getUserPagePermission(req.user!, page.id),
      ]);
      if (secPerm !== 'admin' && secPerm !== 'write' && pagePerm !== 'admin') {
        res.status(403).json({ error: 'Keine Berechtigung zum Löschen dieser Seite.' });
        return;
      }
      await softDeletePage(page.id, req.user!.id);
      realtime.broadcastStructureChanged(page.notebookId);
      triggerAutoVersion(page.notebookId, req.user);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================
  // TRASH BIN & RETENTION SETTINGS
  // =========================================================

  const isTrashEntityType = (value: string): value is TrashEntityType =>
    value === 'notebook' || value === 'section' || value === 'page';

  app.get('/api/trash', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const [items, settings] = await Promise.all([
        listTrashItemsForUser(req.user!),
        getTrashSettings(),
      ]);
      res.json({ items, retentionDays: settings.retentionDays });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/trash/:entityType/:id/restore', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const entityType = req.params.entityType;
      if (!isTrashEntityType(entityType)) {
        res.status(400).json({ error: 'Ungültiger Elementtyp.' });
        return;
      }
      const meta = await getTrashItemMeta(entityType, req.params.id);
      if (!meta) {
        res.status(404).json({ error: 'Element im Papierkorb nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, meta.notebookId);
      const allowed = entityType === 'notebook' ? perm === 'admin' : perm === 'admin' || perm === 'write';
      if (!allowed) {
        res.status(403).json({ error: 'Keine Berechtigung zum Wiederherstellen.' });
        return;
      }
      const restored = await restoreTrashItem(entityType, req.params.id);
      if (!restored) {
        res.status(404).json({ error: 'Element konnte nicht wiederhergestellt werden.' });
        return;
      }
      realtime.broadcastStructureChanged(restored.notebookId);
      res.json({ ok: true, restored });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/trash/:entityType/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const entityType = req.params.entityType;
      if (!isTrashEntityType(entityType)) {
        res.status(400).json({ error: 'Ungültiger Elementtyp.' });
        return;
      }
      const meta = await getTrashItemMeta(entityType, req.params.id);
      if (!meta) {
        res.status(404).json({ error: 'Element im Papierkorb nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, meta.notebookId);
      const allowed = entityType === 'notebook' ? perm === 'admin' : perm === 'admin' || perm === 'write';
      if (!allowed) {
        res.status(403).json({ error: 'Keine Berechtigung zum endgültigen Löschen.' });
        return;
      }
      const deleted = await permanentlyDeleteTrashItem(entityType, req.params.id);
      if (deleted) {
        realtime.broadcastStructureChanged(deleted.notebookId);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/trash/empty', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const items = await listTrashItemsForUser(req.user!);
      const ordered = [
        ...items.filter((i) => i.entityType === 'page'),
        ...items.filter((i) => i.entityType === 'section'),
        ...items.filter((i) => i.entityType === 'notebook'),
      ];
      let deletedCount = 0;
      const affectedNotebooks = new Set<string>();
      for (const item of ordered) {
        if (!item.canPermanentlyDelete) continue;
        const result = await permanentlyDeleteTrashItem(item.entityType, item.id);
        if (result) {
          deletedCount += 1;
          affectedNotebooks.add(result.notebookId);
        }
      }
      for (const nbId of affectedNotebooks) {
        realtime.broadcastStructureChanged(nbId);
      }
      res.json({ ok: true, deletedCount });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/settings/trash', requireAuth, async (_req, res) => {
    try {
      const settings = await getTrashSettings();
      res.json(settings);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/admin/settings/trash', requireAuth, requireAdmin, async (req, res) => {
    try {
      const raw = Number(req.body?.retentionDays);
      if (!Number.isFinite(raw) || raw < 1 || raw > 3650) {
        res.status(400).json({
          error: 'Bitte eine gültige Aufbewahrungsdauer zwischen 1 und 3650 Tagen wählen.',
        });
        return;
      }
      const settings = await setTrashSettings(raw);
      res.json(settings);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/pages/:id/blocks/:blockId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const perm = await getUserPagePermission(req.user!, page.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }

      const blockType: TextBlock['blockType'] = [
        'note',
        'checklist',
        'code',
        'markdown',
        'map',
      ].includes(req.body?.blockType)
        ? req.body.blockType
        : 'note';
      const parsedBgColor = sanitizeOptionalHexColor(req.body?.bgColor);
      const parsedBgOpacity = sanitizeOptionalOpacity(req.body?.bgOpacity);
      const parsedZIndex = sanitizeOptionalZIndex(req.body?.zIndex);
      const parsedRotation = sanitizeOptionalRotation(req.body?.rotation);
      const block: TextBlock = {
        id: req.params.blockId || generateId('blk'),
        pageId: page.id,
        x: Number(req.body?.x ?? 48),
        y: Number(req.body?.y ?? 48),
        width: Math.max(180, Math.min(1200, Number(req.body?.width ?? 420))),
        content: typeof req.body?.content === 'string' ? req.body.content : '',
        blockType,
        bgColor: parsedBgColor === undefined ? null : parsedBgColor,
        bgOpacity: parsedBgOpacity ?? (blockType === 'code' ? 100 : 90),
        locked: Boolean(req.body?.locked),
        zIndex: parsedZIndex,
        rotation: parsedRotation ?? 0,
        hidden: Boolean(req.body?.hidden),
        updatedAt: nowIso(),
      };
      const saved = await upsertPageBlock(block);
      realtime.notifyBlockUpserted(page.id, saved);
      triggerAutoVersion(page.notebookId, req.user);
      res.json({ block: saved });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/pages/:id/blocks/:blockId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const perm = await getUserPagePermission(req.user!, page.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      await deletePageBlock(page.id, req.params.blockId);
      realtime.notifyBlockDeleted(page.id, req.params.blockId);
      triggerAutoVersion(page.notebookId, req.user);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // OpenStreetMap Nominatim place search proxy (authenticated, rate-limited)
  const osmSearchTimestamps = new Map<string, number>();
  app.get('/api/osm/search', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (q.length < 2 || q.length > 160) {
        res.status(400).json({
          error: 'Bitte einen Suchbegriff zwischen 2 und 160 Zeichen eingeben.',
        });
        return;
      }

      const now = Date.now();
      const userKey = req.user?.id ?? 'anon';
      const lastTs = osmSearchTimestamps.get(userKey) ?? 0;
      if (now - lastTs < 650) {
        res.status(429).json({
          error: 'Bitte einen kurzen Moment vor der nächsten Kartensuche warten.',
        });
        return;
      }
      osmSearchTimestamps.set(userKey, now);
      if (osmSearchTimestamps.size > 500) {
        for (const [key, ts] of osmSearchTimestamps.entries()) {
          if (now - ts > 60_000) osmSearchTimestamps.delete(key);
        }
      }

      const searchUrl = new URL('https://nominatim.openstreetmap.org/search');
      searchUrl.searchParams.set('format', 'jsonv2');
      searchUrl.searchParams.set('limit', '6');
      searchUrl.searchParams.set('addressdetails', '0');
      searchUrl.searchParams.set('q', q);

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      let upstreamRes: globalThis.Response;
      try {
        upstreamRes = await fetch(searchUrl.toString(), {
          method: 'GET',
          redirect: 'error',
          signal: controller.signal,
          headers: {
            'User-Agent': 'InkFolio/1.0 (OpenStreetMap Notebook Block)',
            Accept: 'application/json',
            'Accept-Language': 'de,en;q=0.8',
          },
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!upstreamRes.ok) {
        res.status(502).json({
          error: 'OpenStreetMap-Ortssuche ist derzeit nicht erreichbar.',
        });
        return;
      }

      const raw = (await upstreamRes.json()) as unknown;
      const items = Array.isArray(raw) ? raw : [];
      const results: { displayName: string; lat: number; lon: number }[] = [];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const lat = Number(rec.lat);
        const lon = Number(rec.lon);
        const displayName =
          typeof rec.display_name === 'string' ? rec.display_name.trim().slice(0, 220) : '';
        if (
          !displayName ||
          !Number.isFinite(lat) ||
          !Number.isFinite(lon) ||
          Math.abs(lat) > 85 ||
          Math.abs(lon) > 180
        ) {
          continue;
        }
        results.push({
          displayName,
          lat: Math.round(lat * 1_000_000) / 1_000_000,
          lon: Math.round(lon * 1_000_000) / 1_000_000,
        });
      }

      res.json({ results });
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        res.status(504).json({ error: 'Zeitüberschreitung bei der OpenStreetMap-Suche.' });
        return;
      }
      res.status(502).json({ error: 'OpenStreetMap-Suche fehlgeschlagen.' });
    }
  });

  // OpenStreetMap Nominatim reverse-geocoding proxy for GPS coordinates (authenticated, rate-limited)
  const osmReverseTimestamps = new Map<string, number>();
  app.get('/api/osm/reverse', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const lat = Number(req.query.lat);
      const lon = Number(req.query.lon);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        Math.abs(lat) > 85 ||
        Math.abs(lon) > 180
      ) {
        res.status(400).json({ error: 'Ungültige Koordinaten.' });
        return;
      }

      const now = Date.now();
      const userKey = req.user?.id ?? 'anon';
      const lastTs = osmReverseTimestamps.get(userKey) ?? 0;
      if (now - lastTs < 650) {
        res.status(429).json({
          error: 'Bitte einen kurzen Moment vor der nächsten Standort-Abfrage warten.',
        });
        return;
      }
      osmReverseTimestamps.set(userKey, now);
      if (osmReverseTimestamps.size > 500) {
        for (const [key, ts] of osmReverseTimestamps.entries()) {
          if (now - ts > 60_000) osmReverseTimestamps.delete(key);
        }
      }

      const reverseUrl = new URL('https://nominatim.openstreetmap.org/reverse');
      reverseUrl.searchParams.set('format', 'jsonv2');
      reverseUrl.searchParams.set('lat', String(Math.round(lat * 1_000_000) / 1_000_000));
      reverseUrl.searchParams.set('lon', String(Math.round(lon * 1_000_000) / 1_000_000));
      reverseUrl.searchParams.set('zoom', '16');
      reverseUrl.searchParams.set('addressdetails', '1');

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      let upstreamRes: globalThis.Response;
      try {
        upstreamRes = await fetch(reverseUrl.toString(), {
          method: 'GET',
          redirect: 'error',
          signal: controller.signal,
          headers: {
            'User-Agent': 'InkFolio/1.0 (OpenStreetMap Notebook Block)',
            Accept: 'application/json',
            'Accept-Language': 'de,en;q=0.8',
          },
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!upstreamRes.ok) {
        res.status(502).json({
          error: 'OpenStreetMap-Standortauflösung derzeit nicht erreichbar.',
        });
        return;
      }

      const raw = (await upstreamRes.json()) as Record<string, unknown>;
      const addr =
        raw.address && typeof raw.address === 'object'
          ? (raw.address as Record<string, unknown>)
          : null;
      const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
      const road = str(addr?.road) || str(addr?.pedestrian) || str(addr?.footway) || str(addr?.path);
      const houseNumber = str(addr?.house_number);
      const place =
        str(addr?.city) ||
        str(addr?.town) ||
        str(addr?.village) ||
        str(addr?.municipality) ||
        str(addr?.suburb) ||
        str(addr?.county);
      const name = str(raw.name);

      let label = '';
      if (road && place) {
        label = `${road}${houseNumber ? ` ${houseNumber}` : ''}, ${place}`;
      } else if (name && place && name !== place) {
        label = `${name}, ${place}`;
      } else if (place) {
        label = place;
      } else if (typeof raw.display_name === 'string' && raw.display_name.trim()) {
        label = raw.display_name
          .split(',')
          .slice(0, 2)
          .map((p) => p.trim())
          .filter(Boolean)
          .join(', ');
      }

      res.json({
        label: label.slice(0, 140),
        displayName:
          typeof raw.display_name === 'string' ? raw.display_name.trim().slice(0, 220) : label,
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        res.status(504).json({ error: 'Zeitüberschreitung bei der Standortauflösung.' });
        return;
      }
      res.status(502).json({ error: 'Standortauflösung fehlgeschlagen.' });
    }
  });

  app.post('/api/pages/:id/strokes', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const perm = await getUserPagePermission(req.user!, page.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      const rawPoints = Array.isArray(req.body?.points) ? req.body.points : [];
      if (rawPoints.length === 0) {
        res.status(400).json({ error: 'Strich enthält keine Punkte.' });
        return;
      }

      const stroke: InkStroke = {
        id: typeof req.body?.id === 'string' && req.body.id ? req.body.id : generateId('str'),
        pageId: page.id,
        tool: (ALL_INK_TOOL_TYPES as readonly string[]).includes(req.body?.tool)
          ? (req.body.tool as InkToolType)
          : 'pen',
        color: typeof req.body?.color === 'string' ? req.body.color.slice(0, 32) : '#111827',
        size: Math.max(0.5, Math.min(64, Number(req.body?.size ?? 3))),
        opacity: Math.max(0.05, Math.min(1, Number(req.body?.opacity ?? 1))),
        points: rawPoints.slice(0, 8000).map((pt: Record<string, unknown>) => ({
          x: Number(pt.x ?? 0),
          y: Number(pt.y ?? 0),
          p: Math.max(0.05, Math.min(1, Number(pt.p ?? 0.5))),
          t: Number(pt.t ?? 0),
        })),
        createdBy: req.user!.id,
        createdAt: nowIso(),
      };

      const saved = await saveStroke(stroke);
      realtime.notifyStrokeAdded(page.id, saved);
      triggerAutoVersion(page.notebookId, req.user);
      res.status(201).json({ stroke: saved });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/pages/:id/strokes/delete', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const perm = await getUserPagePermission(req.user!, page.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      const strokeIds = Array.isArray(req.body?.strokeIds)
        ? req.body.strokeIds.filter((s: unknown): s is string => typeof s === 'string')
        : [];
      await deleteStrokes(page.id, strokeIds);
      realtime.notifyStrokesDeleted(page.id, strokeIds);
      triggerAutoVersion(page.notebookId, req.user);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/pages/:id/strokes', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const perm = await getUserPagePermission(req.user!, page.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      await clearPageStrokes(page.id);
      realtime.notifyStrokesCleared(page.id);
      triggerAutoVersion(page.notebookId, req.user);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/search', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      if (!q.trim()) {
        res.json({ results: [] });
        return;
      }
      const results = await searchAccessiblePages(req.user!, q);
      res.json({ results });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================
  // FILE ATTACHMENTS (IMAGES, VIDEOS, PDF, FILES) + LIMITS
  // =========================================================

  const detectAttachmentKind = (mime: string, filename: string): AttachmentKind => {
    const m = mime.toLowerCase();
    const ext = path.extname(filename).toLowerCase();
    if (
      (m.startsWith('image/') && m !== 'image/svg+xml') ||
      ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp'].includes(ext)
    ) {
      return 'image';
    }
    if (m.startsWith('video/') || ['.mp4', '.webm', '.mov', '.m4v', '.ogv'].includes(ext)) {
      return 'video';
    }
    if (m === 'application/pdf' || ext === '.pdf') {
      return 'pdf';
    }
    return 'file';
  };

  app.get('/api/settings/upload', requireAuth, async (_req, res) => {
    try {
      const settings = await getUploadSettings();
      res.json(settings);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/admin/settings/upload', requireAuth, requireAdmin, async (req, res) => {
    try {
      const raw = Number(req.body?.maxUploadSizeMb);
      if (!Number.isFinite(raw) || raw < 1 || raw > 500) {
        res.status(400).json({ error: 'Bitte ein gültiges Limit zwischen 1 MB und 500 MB wählen.' });
        return;
      }
      const settings = await setUploadSettings(raw);
      res.json(settings);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Streaming raw binary upload: enforces exact admin maxUploadSizeMb mid-stream without RAM bloat
  app.post('/api/pages/:id/attachments', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const perm = await getUserPagePermission(req.user!, page.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }

      const { maxUploadSizeMb } = await getUploadSettings();
      const maxBytes = maxUploadSizeMb * 1024 * 1024;
      const contentLen = Number(req.headers['content-length'] || 0);
      if (contentLen > maxBytes) {
        res.status(413).json({
          error: `Datei überschreitet das vom Administrator festgelegte Limit von ${maxUploadSizeMb} MB.`,
        });
        return;
      }

      const rawHeaderName = String(req.headers['x-file-name'] || 'datei');
      let decodedName = rawHeaderName;
      try {
        decodedName = decodeURIComponent(rawHeaderName);
      } catch {
        decodedName = rawHeaderName;
      }
      const safeDisplayName = path.basename(decodedName).replace(/[\r\n\0]/g, '').slice(0, 200) || 'datei';
      const mimeType = String(req.headers['x-file-mime'] || 'application/octet-stream')
        .replace(/[\r\n;].*$/, '')
        .slice(0, 128);
      const x = Number.isFinite(Number(req.headers['x-pos-x'])) ? Number(req.headers['x-pos-x']) : 64;
      const y = Number.isFinite(Number(req.headers['x-pos-y'])) ? Number(req.headers['x-pos-y']) : 120;

      const kind = detectAttachmentKind(mimeType, safeDisplayName);
      const safeExt = path
        .extname(safeDisplayName)
        .toLowerCase()
        .replace(/[^a-z0-9.]/g, '')
        .slice(0, 10);

      const attId = generateId('att');
      const storedName = `${attId}${safeExt || '.bin'}`;

      let totalBytes = 0;
      let aborted = false;
      const chunks: Buffer[] = [];

      await new Promise<void>((resolve, reject) => {
        const fail = (err: Error) => {
          if (aborted) return;
          aborted = true;
          chunks.length = 0;
          reject(err);
        };

        req.on('data', (chunk: Buffer) => {
          if (aborted) return;
          totalBytes += chunk.length;
          if (totalBytes > maxBytes) {
            const err = new Error(
              `Datei überschreitet das vom Administrator festgelegte Limit von ${maxUploadSizeMb} MB.`
            );
            (err as Error & { statusCode?: number }).statusCode = 413;
            fail(err);
            return;
          }
          chunks.push(chunk);
        });

        req.on('end', () => {
          if (!aborted) resolve();
        });

        req.on('error', (err) => fail(err));
      });

      if (totalBytes === 0) {
        res.status(400).json({ error: 'Leere Datei kann nicht hochgeladen werden.' });
        return;
      }

      const fileBuffer = Buffer.concat(chunks, totalBytes);
      await saveAttachmentBinaryToStorage(
        page.notebookId,
        page.sectionId,
        page.id,
        storedName,
        fileBuffer,
        mimeType
      );

      const defaultWidth = kind === 'pdf' ? 540 : kind === 'video' ? 460 : kind === 'image' ? 380 : 320;
      const defaultHeight = kind === 'pdf' ? 480 : kind === 'video' ? 280 : kind === 'image' ? 280 : 92;

      const savedRow = await createPageAttachment({
        id: attId,
        pageId: page.id,
        filename: safeDisplayName,
        storedName,
        mimeType,
        sizeBytes: totalBytes,
        kind,
        x: Math.max(-100000, Math.min(100000, Math.round(Number.isFinite(x) ? x : 64))),
        y: Math.max(-100000, Math.min(100000, Math.round(Number.isFinite(y) ? y : 80))),
        width: defaultWidth,
        height: defaultHeight,
        createdBy: req.user!.id,
      });

      const attachment = mapAttachmentRow(savedRow, createMediaToken(savedRow.id));
      realtime.notifyAttachmentAdded(page.id, attachment);
      triggerAutoVersion(page.notebookId, req.user);
      res.status(201).json({ attachment });
    } catch (err) {
      const code = (err as Error & { statusCode?: number }).statusCode || 500;
      res.status(code).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/pages/:id/attachments/:attId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const perm = await getUserPagePermission(req.user!, page.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      const attPatch: {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
        bgColor?: string | null;
        bgOpacity?: number;
        locked?: boolean;
        zIndex?: number;
        rotation?: number;
        hidden?: boolean;
      } = {};
      if (req.body?.x !== undefined && Number.isFinite(Number(req.body.x))) {
        attPatch.x = Math.max(-100000, Math.min(100000, Math.round(Number(req.body.x))));
      }
      if (req.body?.y !== undefined && Number.isFinite(Number(req.body.y))) {
        attPatch.y = Math.max(-100000, Math.min(100000, Math.round(Number(req.body.y))));
      }
      if (req.body?.width !== undefined) {
        attPatch.width = Math.max(200, Math.min(1200, Math.round(Number(req.body.width))));
      }
      if (req.body?.height !== undefined) {
        attPatch.height = Math.max(80, Math.min(1200, Math.round(Number(req.body.height))));
      }
      const parsedAttBgColor = sanitizeOptionalHexColor(req.body?.bgColor);
      if (parsedAttBgColor !== undefined) attPatch.bgColor = parsedAttBgColor;
      const parsedAttBgOpacity = sanitizeOptionalOpacity(req.body?.bgOpacity);
      if (parsedAttBgOpacity !== undefined) attPatch.bgOpacity = parsedAttBgOpacity;
      if (typeof req.body?.locked === 'boolean') attPatch.locked = req.body.locked;
      const parsedAttZIndex = sanitizeOptionalZIndex(req.body?.zIndex);
      if (parsedAttZIndex !== undefined) attPatch.zIndex = parsedAttZIndex;
      const parsedAttRotation = sanitizeOptionalRotation(req.body?.rotation);
      if (parsedAttRotation !== undefined) attPatch.rotation = parsedAttRotation;
      if (typeof req.body?.hidden === 'boolean') attPatch.hidden = req.body.hidden;

      const updated = await updatePageAttachmentLayout(page.id, req.params.attId, attPatch);
      if (!updated) {
        res.status(404).json({ error: 'Anhang nicht gefunden.' });
        return;
      }
      const attachment = mapAttachmentRow(updated, createMediaToken(updated.id));
      realtime.notifyAttachmentUpdated(page.id, attachment);
      res.json({ attachment });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/pages/:id/attachments/:attId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const page = await getPageById(req.params.id);
      if (!page) {
        res.status(404).json({ error: 'Seite nicht gefunden.' });
        return;
      }
      const perm = await getUserPagePermission(req.user!, page.id);
      if (perm !== 'admin' && perm !== 'write') {
        res.status(403).json({ error: 'Keine Schreibberechtigung.' });
        return;
      }
      await deletePageAttachment(page.id, req.params.attId);
      realtime.notifyAttachmentDeleted(page.id, req.params.attId);
      triggerAutoVersion(page.notebookId, req.user);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Authorized file/media streaming with HTTP Range support for videos & strict XSS headers
  app.get('/api/attachments/:attId/file', async (req, res) => {
    try {
      const att = await getAttachmentById(req.params.attId);
      if (!att || !att.notebook_id) {
        res.status(404).json({ error: 'Datei nicht gefunden.' });
        return;
      }

      const mt = typeof req.query.mt === 'string' ? req.query.mt : '';
      let authorized = mt ? verifyMediaToken(mt, att.id) : false;

      if (!authorized) {
        const bearer = extractBearerToken(req);
        const user = await authenticateToken(bearer);
        if (user) {
          const perm = await getUserPagePermission(user, att.page_id);
          if (perm) authorized = true;
        }
      }

      if (!authorized) {
        res.status(403).json({ error: 'Kein Zugriff auf diese Datei.' });
        return;
      }

      const forceDownload = req.query.download === '1';
      const safeInlineMime =
        (att.kind === 'image' && att.mime_type !== 'image/svg+xml') ||
        att.kind === 'video' ||
        att.kind === 'pdf';

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Accept-Ranges', 'bytes');

      const encodedFilename = encodeURIComponent(att.filename);
      if (forceDownload || !safeInlineMime) {
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodedFilename}`
        );
      } else {
        res.setHeader('Content-Type', att.mime_type || 'application/octet-stream');
        res.setHeader(
          'Content-Disposition',
          `inline; filename*=UTF-8''${encodedFilename}`
        );
        res.setHeader(
          'Content-Security-Policy',
          att.kind === 'pdf'
            ? "default-src 'none'; object-src 'self'; frame-ancestors 'self'"
            : "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox"
        );
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [startStr, endStr] = rangeHeader.replace(/bytes=/, '').split('-');
        const start = parseInt(startStr, 10);
        const end = endStr ? parseInt(endStr, 10) : undefined;
        if (!Number.isFinite(start) || start < 0 || (end !== undefined && (!Number.isFinite(end) || start > end))) {
          res.status(416).end();
          return;
        }
        const rangeData = await readAttachmentRangeFromStorage(att, start, end);
        if (!rangeData) {
          res.status(404).json({ error: 'Dateiinhalte nicht gefunden.' });
          return;
        }
        if (rangeData.totalSize > 0 && start >= rangeData.totalSize) {
          res.status(416).setHeader('Content-Range', `bytes */${rangeData.totalSize}`).end();
          return;
        }
        res.status(206);
        res.setHeader(
          'Content-Range',
          `bytes ${rangeData.start}-${rangeData.end}/${rangeData.totalSize}`
        );
        res.setHeader('Content-Length', String(rangeData.buffer.length));
        res.end(rangeData.buffer);
      } else {
        const fullData = await readAttachmentFromStorage(att);
        if (!fullData) {
          res.status(404).json({ error: 'Dateiinhalte nicht gefunden.' });
          return;
        }
        res.setHeader('Content-Length', String(fullData.totalSize));
        res.end(fullData.buffer);
      }
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================
  // USER SHARING & PUBLIC/PASSWORD SHARE LINKS
  // =========================================================

  app.get('/api/users/directory', requireAuth, async (_req, res) => {
    try {
      const users = await listUserDirectory();
      res.json({ users });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  const parseShareTargetType = (value: unknown): ShareTargetType | null =>
    value === 'notebook' || value === 'section' || value === 'page' ? value : null;

  const resolveShareTargetContext = async (
    user: NonNullable<AuthedRequest['user']>,
    targetType: ShareTargetType,
    targetId: string
  ): Promise<{ notebookId: string; ownerId: string; permission: PermissionLevel | null } | null> => {
    if (targetType === 'notebook') {
      const nb = await getNotebookById(targetId);
      if (!nb) return null;
      const permission = await getUserNotebookPermission(user, nb.id);
      return { notebookId: nb.id, ownerId: nb.ownerId, permission };
    }
    if (targetType === 'section') {
      const sec = await getSectionById(targetId);
      if (!sec) return null;
      const nb = await getNotebookById(sec.notebookId);
      if (!nb) return null;
      const permission = await getUserSectionPermission(user, sec.id);
      return { notebookId: nb.id, ownerId: nb.ownerId, permission };
    }
    const page = await getPageById(targetId);
    if (!page) return null;
    const nb = await getNotebookById(page.notebookId);
    if (!nb) return null;
    const permission = await getUserPagePermission(user, page.id);
    return { notebookId: nb.id, ownerId: nb.ownerId, permission };
  };

  app.get('/api/shares/users', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const targetType = parseShareTargetType(req.query.targetType);
      const targetId = typeof req.query.targetId === 'string' ? req.query.targetId : '';
      if (!targetType || !targetId) {
        res.status(400).json({ error: 'targetType und targetId sind erforderlich.' });
        return;
      }
      const ctx = await resolveShareTargetContext(req.user!, targetType, targetId);
      if (!ctx) {
        res.status(404).json({ error: 'Freigabeziel nicht gefunden.' });
        return;
      }
      if (!ctx.permission) {
        res.status(403).json({ error: 'Kein Zugriff.' });
        return;
      }
      const userPermissions = await listUserSharesForTarget(targetType, targetId);
      res.json({
        userPermissions,
        canManage: ctx.permission === 'admin',
        ownerId: ctx.ownerId,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/shares/users', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const targetType = parseShareTargetType(req.body?.targetType);
      const targetId = typeof req.body?.targetId === 'string' ? req.body.targetId : '';
      const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId : '';
      const level: PermissionLevel = ['read', 'write', 'admin'].includes(req.body?.permission)
        ? req.body.permission
        : 'read';
      if (!targetType || !targetId || !targetUserId) {
        res.status(400).json({ error: 'targetType, targetId und userId sind erforderlich.' });
        return;
      }
      const ctx = await resolveShareTargetContext(req.user!, targetType, targetId);
      if (!ctx) {
        res.status(404).json({ error: 'Freigabeziel nicht gefunden.' });
        return;
      }
      if (ctx.permission !== 'admin') {
        res.status(403).json({ error: 'Nur Eigentümer oder Administratoren können Freigaben verwalten.' });
        return;
      }
      if (targetUserId === ctx.ownerId) {
        res.status(400).json({ error: 'Der Eigentümer hat bereits Vollzugriff.' });
        return;
      }
      const targetUser = await findUserById(targetUserId);
      if (!targetUser || !targetUser.active) {
        res.status(404).json({ error: 'Benutzer nicht gefunden.' });
        return;
      }
      await upsertUserShareForTarget(targetType, targetId, targetUserId, level);
      realtime.broadcastStructureChanged(ctx.notebookId);
      const userPermissions = await listUserSharesForTarget(targetType, targetId);
      res.json({ userPermissions });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/shares/users/:targetType/:targetId/:userId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const targetType = parseShareTargetType(req.params.targetType);
      const targetId = req.params.targetId;
      const targetUserId = req.params.userId;
      if (!targetType || !targetId || !targetUserId) {
        res.status(400).json({ error: 'Ungültige Freigabeparameter.' });
        return;
      }
      const ctx = await resolveShareTargetContext(req.user!, targetType, targetId);
      if (!ctx) {
        res.status(404).json({ error: 'Freigabeziel nicht gefunden.' });
        return;
      }
      if (ctx.permission !== 'admin') {
        res.status(403).json({ error: 'Nur Eigentümer oder Administratoren können Freigaben entfernen.' });
        return;
      }
      await removeUserShareForTarget(targetType, targetId, targetUserId);
      realtime.broadcastStructureChanged(ctx.notebookId);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/notebooks/:id/user-permissions', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, req.params.id);
      if (!perm) {
        res.status(403).json({ error: 'Kein Zugriff.' });
        return;
      }
      const userPermissions = await listNotebookUserPermissions(req.params.id);
      res.json({ userPermissions, canManage: perm === 'admin' });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/notebooks/:id/user-permissions', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, req.params.id);
      if (perm !== 'admin') {
        res.status(403).json({ error: 'Nur Eigentümer oder Administratoren können Freigaben verwalten.' });
        return;
      }
      const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId : '';
      const level: PermissionLevel = ['read', 'write', 'admin'].includes(req.body?.permission)
        ? req.body.permission
        : 'read';
      if (!targetUserId) {
        res.status(400).json({ error: 'Benutzer erforderlich.' });
        return;
      }
      const targetUser = await findUserById(targetUserId);
      if (!targetUser) {
        res.status(404).json({ error: 'Benutzer nicht gefunden.' });
        return;
      }
      await upsertNotebookUserPermission(req.params.id, targetUserId, level);
      realtime.broadcastStructureChanged(req.params.id);
      const userPermissions = await listNotebookUserPermissions(req.params.id);
      res.json({ userPermissions });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/notebooks/:id/user-permissions/:userId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const nb = await getNotebookById(req.params.id);
      if (!nb) {
        res.status(404).json({ error: 'Notizbuch nicht gefunden.' });
        return;
      }
      const perm = await getUserNotebookPermission(req.user!, req.params.id);
      if (perm !== 'admin') {
        res.status(403).json({ error: 'Nur Eigentümer oder Administratoren können Freigaben entfernen.' });
        return;
      }
      await removeNotebookUserPermission(req.params.id, req.params.userId);
      realtime.broadcastStructureChanged(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  const mapShareLink = (
    row: Awaited<ReturnType<typeof createShareLink>>,
    req: express.Request
  ): ShareLink => ({
    id: row.id,
    token: row.token,
    targetType: row.target_type,
    targetId: row.target_id,
    permission: row.permission,
    hasPassword: Boolean(row.password_hash),
    expiresAt: row.expires_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    url: `${getAppBaseUrl(req)}/share/${row.token}`,
  });

  app.get('/api/share-links', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const targetType = parseShareTargetType(req.query.targetType);
      const targetId = typeof req.query.targetId === 'string' ? req.query.targetId : '';
      if (!targetType || !targetId) {
        res.status(400).json({ error: 'targetType und targetId erforderlich.' });
        return;
      }
      const ctx = await resolveShareTargetContext(req.user!, targetType, targetId);
      if (!ctx) {
        res.status(404).json({ error: 'Ziel nicht gefunden.' });
        return;
      }
      if (!ctx.permission) {
        res.status(403).json({ error: 'Kein Zugriff.' });
        return;
      }
      const rows = await listShareLinksForTarget(targetType, targetId);
      res.json({ links: rows.map((r) => mapShareLink(r, req)) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/share-links', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const targetType = parseShareTargetType(req.body?.targetType);
      const targetId = typeof req.body?.targetId === 'string' ? req.body.targetId : '';
      if (!targetType || !targetId) {
        res.status(400).json({ error: 'targetType und targetId erforderlich.' });
        return;
      }
      const ctx = await resolveShareTargetContext(req.user!, targetType, targetId);
      if (!ctx) {
        res.status(404).json({ error: 'Ziel nicht gefunden.' });
        return;
      }
      if (ctx.permission !== 'admin' && ctx.permission !== 'write') {
        res.status(403).json({ error: 'Keine Berechtigung zum Erstellen von Freigabelinks.' });
        return;
      }

      const rawPwd = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      const passwordHash = rawPwd.length > 0 ? hashPassword(rawPwd) : null;
      const expiresInHours = Number(req.body?.expiresInHours || 0);
      const expiresAt =
        Number.isFinite(expiresInHours) && expiresInHours > 0
          ? new Date(Date.now() + expiresInHours * 3600 * 1000).toISOString()
          : null;

      const created = await createShareLink({
        targetType,
        targetId,
        passwordHash,
        expiresAt,
        createdBy: req.user!.id,
      });
      res.status(201).json({ link: mapShareLink(created, req) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/share-links/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const existing = await getShareLinkById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Link nicht gefunden.' });
        return;
      }
      const ctx = await resolveShareTargetContext(
        req.user!,
        existing.target_type,
        existing.target_id
      );
      if (ctx) {
        if (ctx.permission !== 'admin' && ctx.permission !== 'write') {
          res.status(403).json({ error: 'Keine Berechtigung zum Widerrufen.' });
          return;
        }
      } else if (existing.created_by !== req.user!.id) {
        res.status(403).json({ error: 'Keine Berechtigung zum Widerrufen.' });
        return;
      }
      await deleteShareLink(existing.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  const buildSharedPayload = async (
    link: NonNullable<Awaited<ReturnType<typeof getShareLinkByToken>>>
  ): Promise<SharedViewPayload | null> => {
    const loadFullPage = async (pageId: string) => {
      const p = await getPageById(pageId);
      if (!p) return null;
      const [blocks, strokes, rawAtts] = await Promise.all([
        listPageBlocks(p.id),
        listPageStrokes(p.id),
        listPageAttachmentsRaw(p.id),
      ]);
      const attachments = rawAtts.map((row) => mapAttachmentRow(row, createMediaToken(row.id)));
      return { page: p, blocks, strokes, attachments };
    };

    if (link.target_type === 'page') {
      const full = await loadFullPage(link.target_id);
      if (!full) return null;
      const sec = await getSectionById(full.page.sectionId);
      const nb = await getNotebookById(full.page.notebookId);
      return {
        targetType: 'page',
        notebookName: nb?.name || 'Geteilte Notiz',
        notebookColor: nb?.color || '#6B21A8',
        sectionName: sec?.name,
        sections: [
          {
            id: sec?.id || 'sec',
            name: sec?.name || 'Seite',
            color: sec?.color || '#6B21A8',
            pages: [full],
          },
        ],
        expiresAt: link.expires_at,
      };
    }

    if (link.target_type === 'section') {
      const sec = await getSectionById(link.target_id);
      if (!sec) return null;
      const nb = await getNotebookById(sec.notebookId);
      const pgs = await listPages(sec.id);
      const fullPages = (await Promise.all(pgs.map((pg) => loadFullPage(pg.id)))).filter(
        (x): x is NonNullable<typeof x> => x !== null
      );
      return {
        targetType: 'section',
        notebookName: nb?.name || 'Geteilter Abschnitt',
        notebookColor: nb?.color || sec.color,
        sectionName: sec.name,
        sections: [
          {
            id: sec.id,
            name: sec.name,
            color: sec.color,
            pages: fullPages,
          },
        ],
        expiresAt: link.expires_at,
      };
    }

    const nb = await getNotebookById(link.target_id);
    if (!nb) return null;
    const secs = await listSections(nb.id);
    const sections = await Promise.all(
      secs.map(async (s) => {
        const pgs = await listPages(s.id);
        const fullPages = (await Promise.all(pgs.map((pg) => loadFullPage(pg.id)))).filter(
          (x): x is NonNullable<typeof x> => x !== null
        );
        return { id: s.id, name: s.name, color: s.color, pages: fullPages };
      })
    );
    return {
      targetType: 'notebook',
      notebookName: nb.name,
      notebookColor: nb.color,
      sections,
      expiresAt: link.expires_at,
    };
  };

  app.get('/api/public/share/:token', async (req, res) => {
    try {
      const link = await getShareLinkByToken(req.params.token);
      if (!link) {
        res.status(404).json({ error: 'Dieser Freigabelink existiert nicht oder wurde widerrufen.' });
        return;
      }
      if (link.expires_at && Date.parse(link.expires_at) < Date.now()) {
        res.status(410).json({ error: 'Dieser Freigabelink ist abgelaufen.' });
        return;
      }
      if (link.password_hash) {
        res.json({ requiresPassword: true, targetType: link.target_type });
        return;
      }
      const data = await buildSharedPayload(link);
      if (!data) {
        res.status(404).json({ error: 'Der geteilte Inhalt wurde nicht gefunden.' });
        return;
      }
      res.json({ requiresPassword: false, data });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/public/share/:token/unlock', async (req, res) => {
    try {
      const link = await getShareLinkByToken(req.params.token);
      if (!link) {
        res.status(404).json({ error: 'Dieser Freigabelink existiert nicht oder wurde widerrufen.' });
        return;
      }
      if (link.expires_at && Date.parse(link.expires_at) < Date.now()) {
        res.status(410).json({ error: 'Dieser Freigabelink ist abgelaufen.' });
        return;
      }
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (link.password_hash && !verifyPassword(password, link.password_hash)) {
        res.status(401).json({ error: 'Falsches Passwort.' });
        return;
      }
      const data = await buildSharedPayload(link);
      if (!data) {
        res.status(404).json({ error: 'Der geteilte Inhalt wurde nicht gefunden.' });
        return;
      }
      res.json({ requiresPassword: false, data });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================
  // ADMIN: USERS, GROUPS, PERMISSIONS, SSO, DATABASE/MARIADB
  // =========================================================

  app.get('/api/admin/users', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const users = await listUsers();
      res.json({ users });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/users', requireAuth, requireAdmin, async (req, res) => {
    try {
      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : username;
      const email = typeof req.body?.email === 'string' && req.body.email.trim() ? req.body.email.trim() : null;
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const role: UserRole = req.body?.role === 'admin' ? 'admin' : 'member';

      if (username.length < 3 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
        res.status(400).json({ error: 'Ungültiger Benutzername (mind. 3 Zeichen, Buchstaben/Zahlen/._-).' });
        return;
      }
      const policy = evaluatePasswordPolicy(password);
      if (!policy.valid) {
        res.status(400).json({ error: policy.error });
        return;
      }
      if (await findUserByUsername(username)) {
        res.status(409).json({ error: 'Benutzername existiert bereits.' });
        return;
      }

      const user = await createUser({
        username,
        displayName,
        email,
        passwordHash: hashPassword(password),
        role,
        authProvider: 'local',
      });
      res.status(201).json({ user });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const target = await findUserById(req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Benutzer nicht gefunden.' });
        return;
      }

      const nextRole: UserRole =
        req.body?.role === 'admin' || req.body?.role === 'member' ? req.body.role : target.role;
      const nextActive = typeof req.body?.active === 'boolean' ? req.body.active : Boolean(target.active);

      if (target.role === 'admin' && (nextRole !== 'admin' || !nextActive)) {
        const adminCount = await getAdminCount();
        if (adminCount <= 1) {
          res.status(400).json({ error: 'Der letzte aktive Administrator kann nicht deaktiviert oder herabgestuft werden.' });
          return;
        }
      }

      const patch: Parameters<typeof updateUser>[1] = {
        displayName: typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
        email: req.body?.email !== undefined ? (req.body.email || null) : undefined,
        role: nextRole,
        active: nextActive,
      };
      if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
        if (target.auth_provider !== 'local') {
          res.status(400).json({ error: 'Für SSO-Konten kann kein lokales Passwort gesetzt werden.' });
          return;
        }
        const policy = evaluatePasswordPolicy(req.body.password);
        if (!policy.valid) {
          res.status(400).json({ error: policy.error });
          return;
        }
        patch.passwordHash = hashPassword(req.body.password);
      }

      const user = await updateUser(target.id, patch);
      res.json({ user });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/users/:id/reset-2fa', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const target = await findUserById(req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Benutzer nicht gefunden.' });
        return;
      }
      if (target.auth_provider !== 'local') {
        res.status(400).json({ error: 'Für SSO-Konten wird 2FA direkt über den SSO-Anbieter verwaltet.' });
        return;
      }
      await deleteUserTotp(target.id);
      const user = await toPublicUser(target);
      res.json({ ok: true, user });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/admin/users/:id', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      if (req.params.id === req.user!.id) {
        res.status(400).json({ error: 'Das eigene Administratorkonto kann nicht gelöscht werden.' });
        return;
      }
      const target = await findUserById(req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Benutzer nicht gefunden.' });
        return;
      }
      if (target.role === 'admin') {
        const adminCount = await getAdminCount();
        if (adminCount <= 1) {
          res.status(400).json({ error: 'Der letzte Administrator kann nicht gelöscht werden.' });
          return;
        }
      }
      await deleteUser(target.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // SSO Admin Routes
  app.get('/api/admin/sso', requireAuth, requireAdmin, async (req, res) => {
    try {
      const providers = await listSsoProvidersAdmin();
      const ssoOnlyPolicy = await getSsoAuthPolicy();
      const callbackUrl = `${getAppBaseUrl(req)}/auth/sso/callback`;
      res.json({ providers, callbackUrl, ssoOnlyPolicy });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/admin/sso/settings', requireAuth, requireAdmin, async (req, res) => {
    try {
      const currentPolicy = await getSsoAuthPolicy();
      if (currentPolicy.envControlled) {
        res.status(409).json({
          error:
            'Diese Einstellung wird über die Umgebungsvariable SSO_ONLY vorgegeben und kann im Webinterface nicht geändert werden.',
        });
        return;
      }

      if (typeof req.body?.ssoOnly !== 'boolean') {
        res.status(400).json({ error: 'Ungültiger Wert für ssoOnly (boolean erwartet).' });
        return;
      }

      if (req.body.ssoOnly) {
        const activeProviders = await listSsoProvidersPublic();
        if (activeProviders.length === 0) {
          res.status(400).json({
            error:
              'Bitte zuerst mindestens einen aktiven SSO-Anbieter konfigurieren, bevor „Nur SSO-Anmeldung“ aktiviert wird.',
          });
          return;
        }
      }

      const ssoOnlyPolicy = await setSsoOnlySetting(req.body.ssoOnly);
      res.json({ ssoOnlyPolicy });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/sso/discover', requireAuth, requireAdmin, async (req, res) => {
    try {
      const issuer = typeof req.body?.issuerUrl === 'string' ? req.body.issuerUrl.trim().replace(/\/+$/, '') : '';
      if (!issuer) {
        res.status(400).json({ error: 'Issuer-URL erforderlich.' });
        return;
      }
      const meta = await fetchOidcDiscovery(issuer, true);
      res.json({
        issuerUrl: meta.issuer || issuer,
        jwksUri: meta.jwksUri,
        authorizationUrl: meta.authorizationEndpoint,
        tokenUrl: meta.tokenEndpoint,
        userInfoUrl: meta.userInfoEndpoint,
        supportedSigningAlgs: meta.supportedSigningAlgs,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/sso', requireAuth, requireAdmin, async (req, res) => {
    try {
      const b = req.body ?? {};
      if (!b.name || !b.authorizationUrl || !b.tokenUrl || !b.clientId) {
        res.status(400).json({ error: 'Name, Authorization-URL, Token-URL und Client-ID sind Pflichtfelder.' });
        return;
      }
      assertSafeExternalUrl(String(b.authorizationUrl));
      assertSafeExternalUrl(String(b.tokenUrl));
      if (b.issuerUrl) assertSafeExternalUrl(String(b.issuerUrl));
      if (b.jwksUri) assertSafeExternalUrl(String(b.jwksUri));
      if (b.userInfoUrl) assertSafeExternalUrl(String(b.userInfoUrl));

      const enabled = Boolean(b.enabled ?? true);
      if (!enabled && typeof b.id === 'string' && b.id) {
        const ssoPolicy = await getSsoAuthPolicy();
        if (ssoPolicy.effective) {
          const activeProviders = await listSsoProvidersPublic();
          const remaining = activeProviders.filter((p) => p.id !== b.id);
          if (remaining.length === 0) {
            res.status(400).json({
              error:
                'Der letzte aktive SSO-Anbieter kann nicht deaktiviert werden, solange „Nur SSO-Anmeldung“ aktiv ist.',
            });
            return;
          }
        }
      }

      const provider = await saveSsoProvider({
        id: typeof b.id === 'string' ? b.id : undefined,
        name: String(b.name),
        providerType: [
          'oidc',
          'pocketid',
          'entra',
          'keycloak',
          'authentik',
          'google',
          'github',
        ].includes(b.providerType)
          ? b.providerType
          : 'oidc',
        issuerUrl: String(b.issuerUrl || ''),
        jwksUri: String(b.jwksUri || ''),
        authorizationUrl: String(b.authorizationUrl),
        tokenUrl: String(b.tokenUrl),
        userInfoUrl: String(b.userInfoUrl || ''),
        clientId: String(b.clientId),
        clientSecret: typeof b.clientSecret === 'string' ? b.clientSecret : undefined,
        scopes: String(b.scopes || 'openid profile email'),
        autoProvision: Boolean(b.autoProvision ?? true),
        enabled,
      });
      res.json({ provider });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/admin/sso/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const ssoPolicy = await getSsoAuthPolicy();
      if (ssoPolicy.effective) {
        const activeProviders = await listSsoProvidersPublic();
        const remaining = activeProviders.filter((p) => p.id !== req.params.id);
        if (remaining.length === 0) {
          res.status(400).json({
            error:
              'Der letzte aktive SSO-Anbieter kann nicht gelöscht werden, solange „Nur SSO-Anmeldung“ aktiv ist.',
          });
          return;
        }
      }
      await deleteSsoProvider(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Database Status, MariaDB Test, Live Migration & Export
  app.get('/api/admin/database', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const status = await getDatabaseStatus();
      res.json({ status });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/database/test-mariadb', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const result = await testEnvMariaDbConnection();
      res.json({ ok: true, version: result.version });
    } catch (err) {
      res.status(400).json({ error: `Verbindung fehlgeschlagen: ${(err as Error).message}` });
    }
  });

  app.post('/api/admin/database/migrate-mariadb', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const result = await migrateSqliteToMariaDb();
      const status = await getDatabaseStatus();
      res.json({ ok: true, ...result, status });
    } catch (err) {
      res.status(400).json({ error: `Migration fehlgeschlagen: ${(err as Error).message}` });
    }
  });

  app.post('/api/admin/database/migrate-sqlite', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const result = await migrateMariaDbToSqlite();
      const status = await getDatabaseStatus();
      res.json({ ok: true, ...result, status });
    } catch (err) {
      res.status(400).json({ error: `Migration fehlgeschlagen: ${(err as Error).message}` });
    }
  });

  app.get('/api/admin/database/export-mariadb-sql', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const sql = await exportMariaDbSqlDump();
      res.setHeader('Content-Type', 'application/sql; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="inkfolio-mariadb-migration.sql"');
      res.send(sql);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================
  // ADMIN: PLUGGABLE FOLDER STORAGE (LOCAL / S3 / WEBDAV)
  // =========================================================

  const parseStorageInput = (body: Record<string, unknown> | undefined): StorageConfigInput => {
    const rawDriver = typeof body?.driver === 'string' ? body.driver : 'local';
    const driver = rawDriver === 's3' || rawDriver === 'webdav' ? rawDriver : 'local';
    const input: StorageConfigInput = {
      driver,
      migrateExisting: body?.migrateExisting !== false,
    };
    if (typeof body?.localSubdir === 'string') {
      input.localSubdir = body.localSubdir;
    }
    if (body?.s3 && typeof body.s3 === 'object') {
      const s3 = body.s3 as Record<string, unknown>;
      input.s3 = {
        endpoint: typeof s3.endpoint === 'string' ? s3.endpoint : '',
        region: typeof s3.region === 'string' ? s3.region : 'eu-central-1',
        bucket: typeof s3.bucket === 'string' ? s3.bucket : '',
        prefix: typeof s3.prefix === 'string' ? s3.prefix : '',
        accessKeyId: typeof s3.accessKeyId === 'string' ? s3.accessKeyId : '',
        secretAccessKey: typeof s3.secretAccessKey === 'string' ? s3.secretAccessKey : undefined,
        forcePathStyle: s3.forcePathStyle !== false,
      };
    }
    if (body?.webdav && typeof body.webdav === 'object') {
      const wd = body.webdav as Record<string, unknown>;
      input.webdav = {
        url: typeof wd.url === 'string' ? wd.url : '',
        basePath: typeof wd.basePath === 'string' ? wd.basePath : '',
        username: typeof wd.username === 'string' ? wd.username : '',
        password: typeof wd.password === 'string' ? wd.password : undefined,
      };
    }
    return input;
  };

  app.get('/api/admin/storage', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const status = await getStorageStatus();
      res.json({ status });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/admin/storage/tree', requireAuth, requireAdmin, async (req, res) => {
    try {
      const prefix = typeof req.query.prefix === 'string' ? req.query.prefix : 'notebooks';
      const entries = await listStorageTree(prefix);
      res.json({ entries });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/storage/test', requireAuth, requireAdmin, async (req, res) => {
    try {
      const input = parseStorageInput(req.body as Record<string, unknown> | undefined);
      const result = await testStorageConfig(input);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/storage/configure', requireAuth, requireAdmin, async (req, res) => {
    try {
      const input = parseStorageInput(req.body as Record<string, unknown> | undefined);
      const result = await configureAndMigrateStorage(input);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/storage/sync', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const result = await syncCurrentStorage();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================
  // VITE / STATIC FRONTEND SERVING
  // =========================================================

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    // Serve a clean no-HMR /@vite/client shim so Vite CSS injection works without opening
    // a failing HMR WebSocket behind the reverse proxy (HMR is disabled in this environment).
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: false, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (/\.(png|ico|svg|jpg|jpeg|webp|webmanifest|js|css|map|woff2?)$/i.test(req.path)) {
        return res.status(404).end();
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`InkFolio server listening on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down InkFolio gracefully...`);
    httpServer.close(() => {
      closeDatabase()
        .catch(() => {})
        .finally(() => process.exit(0));
    });
    setTimeout(() => {
      closeDatabase()
        .catch(() => {})
        .finally(() => process.exit(1));
    }, 10_000).unref();
  };
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start InkFolio server:', err);
  process.exit(1);
});
