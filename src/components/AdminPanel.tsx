import React, { useEffect, useState, useCallback } from 'react';
import {
  ArrowLeft,
  Check,
  Cloud,
  Copy,
  Database,
  Download,
  FolderTree,
  Globe,
  HardDrive,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Users,
  Wand2,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { evaluatePasswordPolicy, PASSWORD_POLICY_SUMMARY } from '../lib/passwordPolicy.ts';
import { PasswordPolicyChecklist } from './PasswordPolicyChecklist.tsx';
import type {
  DatabaseStatus,
  SsoAuthPolicy,
  SsoProviderAdmin,
  StorageConfigInput,
  StorageDriverType,
  StorageEntryInfo,
  StorageStatus,
  User,
  UserRole,
} from '../types.ts';

interface AdminPanelProps {
  currentUser: User;
  initialTab?: AdminTab;
  onUploadSettingsChanged?: (maxUploadSizeMb: number) => void;
  onTrashSettingsChanged?: (retentionDays: number) => void;
  onAuthConfigChanged?: () => void;
  onClose: () => void;
}

type AdminTab = 'users' | 'database' | 'sso';

const SSO_PRESETS: Record<
  SsoProviderAdmin['providerType'],
  { label: string; auth: string; token: string; userInfo: string; scopes: string }
> = {
  oidc: {
    label: 'Generisches OIDC',
    auth: '',
    token: '',
    userInfo: '',
    scopes: 'openid profile email',
  },
  entra: {
    label: 'Microsoft Entra ID',
    auth: 'https://login.microsoftonline.com/<TENANT_ID>/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/<TENANT_ID>/oauth2/v2.0/token',
    userInfo: 'https://graph.microsoft.com/oidc/userinfo',
    scopes: 'openid profile email',
  },
  keycloak: {
    label: 'Keycloak',
    auth: 'https://sso.example.com/realms/<REALM>/protocol/openid-connect/auth',
    token: 'https://sso.example.com/realms/<REALM>/protocol/openid-connect/token',
    userInfo: 'https://sso.example.com/realms/<REALM>/protocol/openid-connect/userinfo',
    scopes: 'openid profile email',
  },
  authentik: {
    label: 'Authentik',
    auth: 'https://auth.example.com/application/o/authorize/',
    token: 'https://auth.example.com/application/o/token/',
    userInfo: 'https://auth.example.com/application/o/userinfo/',
    scopes: 'openid profile email',
  },
  google: {
    label: 'Google OIDC',
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    userInfo: 'https://openidconnect.googleapis.com/v1/userinfo',
    scopes: 'openid profile email',
  },
  github: {
    label: 'GitHub OAuth',
    auth: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    userInfo: 'https://api.github.com/user',
    scopes: 'read:user user:email',
  },
};

export function AdminPanel({
  currentUser,
  initialTab = 'users',
  onUploadSettingsChanged,
  onTrashSettingsChanged,
  onAuthConfigChanged,
  onClose,
}: AdminPanelProps) {
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [users, setUsers] = useState<User[]>([]);
  const [dbStatus, setDbStatus] = useState<DatabaseStatus | null>(null);
  const [ssoProviders, setSsoProviders] = useState<SsoProviderAdmin[]>([]);
  const [ssoOnlyPolicy, setSsoOnlyPolicy] = useState<SsoAuthPolicy | null>(null);
  const [savingSsoOnly, setSavingSsoOnly] = useState(false);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [maxUploadSizeMb, setMaxUploadSizeMb] = useState<number>(25);
  const [savingUploadLimit, setSavingUploadLimit] = useState(false);
  const [trashRetentionDays, setTrashRetentionDays] = useState<number>(30);
  const [savingTrashRetention, setSavingTrashRetention] = useState(false);

  // New user form
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('member');
  const [resetPwdUserId, setResetPwdUserId] = useState<string | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState('');

  // MariaDB form
  const [mariaHost, setMariaHost] = useState('');
  const [mariaPort, setMariaPort] = useState(3306);
  const [mariaDb, setMariaDb] = useState('inkfolio');
  const [mariaUser, setMariaUser] = useState('');
  const [mariaPassword, setMariaPassword] = useState('');
  const [mariaSsl, setMariaSsl] = useState(false);
  const [dbBusy, setDbBusy] = useState(false);
  const [migrationReport, setMigrationReport] = useState<Record<string, number> | null>(null);

  // Pluggable Folder Storage (Local / S3 / WebDAV)
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [storageDriver, setStorageDriver] = useState<StorageDriverType>('local');
  const [localSubdir, setLocalSubdir] = useState('storage');
  const [s3Endpoint, setS3Endpoint] = useState('');
  const [s3Region, setS3Region] = useState('eu-central-1');
  const [s3Bucket, setS3Bucket] = useState('');
  const [s3Prefix, setS3Prefix] = useState('inkfolio');
  const [s3AccessKeyId, setS3AccessKeyId] = useState('');
  const [s3SecretAccessKey, setS3SecretAccessKey] = useState('');
  const [s3ForcePathStyle, setS3ForcePathStyle] = useState(true);
  const [webdavUrl, setWebdavUrl] = useState('');
  const [webdavBasePath, setWebdavBasePath] = useState('inkfolio');
  const [webdavUsername, setWebdavUsername] = useState('');
  const [webdavPassword, setWebdavPassword] = useState('');
  const [migrateOnSwitch, setMigrateOnSwitch] = useState(true);
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageTreeOpen, setStorageTreeOpen] = useState(false);
  const [storageEntries, setStorageEntries] = useState<StorageEntryInfo[]>([]);
  const [loadingTree, setLoadingTree] = useState(false);

  // SSO form
  const [ssoEditingId, setSsoEditingId] = useState<string | undefined>(undefined);
  const [ssoName, setSsoName] = useState('');
  const [ssoType, setSsoType] = useState<SsoProviderAdmin['providerType']>('oidc');
  const [ssoIssuer, setSsoIssuer] = useState('');
  const [ssoAuthUrl, setSsoAuthUrl] = useState('');
  const [ssoTokenUrl, setSsoTokenUrl] = useState('');
  const [ssoUserInfoUrl, setSsoUserInfoUrl] = useState('');
  const [ssoClientId, setSsoClientId] = useState('');
  const [ssoClientSecret, setSsoClientSecret] = useState('');
  const [ssoScopes, setSsoScopes] = useState('openid profile email');
  const [ssoAutoProv, setSsoAutoProv] = useState(true);
  const [ssoEnabled, setSsoEnabled] = useState(true);
  const [copiedCb, setCopiedCb] = useState(false);

  const applyStorageStatusToForm = (st: StorageStatus) => {
    setStorageStatus(st);
    setStorageDriver(st.config.driver);
    setLocalSubdir(st.config.localSubdir || 'storage');
    setS3Endpoint(st.config.s3.endpoint || '');
    setS3Region(st.config.s3.region || 'eu-central-1');
    setS3Bucket(st.config.s3.bucket || '');
    setS3Prefix(st.config.s3.prefix || '');
    setS3AccessKeyId(st.config.s3.accessKeyId || '');
    setS3SecretAccessKey('');
    setS3ForcePathStyle(st.config.s3.forcePathStyle !== false);
    setWebdavUrl(st.config.webdav.url || '');
    setWebdavBasePath(st.config.webdav.basePath || '');
    setWebdavUsername(st.config.webdav.username || '');
    setWebdavPassword('');
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, dRes, sRes, upRes, trRes, stRes] = await Promise.all([
        api.adminListUsers(),
        api.adminGetDatabaseStatus(),
        api.adminListSso(),
        api.getUploadSettings(),
        api.getTrashSettings(),
        api.adminGetStorageStatus(),
      ]);
      setUsers(uRes.users);
      setDbStatus(dRes.status);
      setSsoProviders(sRes.providers);
      setSsoOnlyPolicy(sRes.ssoOnlyPolicy);
      setCallbackUrl(sRes.callbackUrl);
      setMaxUploadSizeMb(upRes.maxUploadSizeMb);
      setTrashRetentionDays(trRes.retentionDays);
      applyStorageStatusToForm(stRes.status);

      if (dRes.status.mariadbConfig.host) setMariaHost(dRes.status.mariadbConfig.host);
      if (dRes.status.mariadbConfig.port) setMariaPort(dRes.status.mariadbConfig.port);
      if (dRes.status.mariadbConfig.database) setMariaDb(dRes.status.mariadbConfig.database);
      if (dRes.status.mariadbConfig.user) setMariaUser(dRes.status.mariadbConfig.user);
      setMariaSsl(dRes.status.mariadbConfig.ssl);
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const showOk = (text: string) => setNotice({ kind: 'ok', text });
  const showErr = (text: string) => setNotice({ kind: 'err', text });

  // --- User handlers ---
  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const policy = evaluatePasswordPolicy(newPassword);
    if (!policy.valid) {
      showErr(policy.error || PASSWORD_POLICY_SUMMARY);
      return;
    }
    try {
      await api.adminCreateUser({
        username: newUsername,
        displayName: newDisplayName || newUsername,
        email: newEmail || undefined,
        password: newPassword,
        role: newRole,
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewEmail('');
      setNewPassword('');
      setNewRole('member');
      showOk('Benutzer wurde angelegt.');
      await loadAll();
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  const handleToggleRole = async (u: User) => {
    try {
      await api.adminUpdateUser(u.id, { role: u.role === 'admin' ? 'member' : 'admin' });
      showOk(`Rolle für ${u.username} aktualisiert.`);
      await loadAll();
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  const handleToggleActive = async (u: User) => {
    try {
      await api.adminUpdateUser(u.id, { active: !u.active });
      showOk(`Status für ${u.username} aktualisiert.`);
      await loadAll();
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  const handleResetPassword = async (userId: string) => {
    const policy = evaluatePasswordPolicy(resetPwdValue);
    if (!policy.valid) {
      showErr(policy.error || PASSWORD_POLICY_SUMMARY);
      return;
    }
    try {
      await api.adminUpdateUser(userId, { password: resetPwdValue });
      setResetPwdUserId(null);
      setResetPwdValue('');
      showOk('Passwort erfolgreich zurückgesetzt.');
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  const handleDeleteUser = async (u: User) => {
    try {
      await api.adminDeleteUser(u.id);
      showOk(`Benutzer ${u.username} gelöscht.`);
      await loadAll();
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  const handleResetUser2fa = async (u: User) => {
    try {
      await api.adminResetUser2fa(u.id);
      showOk(`2FA für ${u.username} wurde zurückgesetzt.`);
      await loadAll();
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  // --- Database & MariaDB handlers ---
  const handleTestMariaDb = async () => {
    setDbBusy(true);
    setNotice(null);
    try {
      const res = await api.adminTestMariaDb({
        host: mariaHost,
        port: mariaPort,
        database: mariaDb,
        user: mariaUser,
        password: mariaPassword,
        ssl: mariaSsl,
      });
      showOk(`Verbindung erfolgreich! Server-Version: ${res.version}`);
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setDbBusy(false);
    }
  };

  const handleMigrateMariaDb = async () => {
    setDbBusy(true);
    setNotice(null);
    try {
      const res = await api.adminMigrateToMariaDb({
        host: mariaHost,
        port: mariaPort,
        database: mariaDb,
        user: mariaUser,
        password: mariaPassword,
        ssl: mariaSsl,
      });
      setDbStatus(res.status);
      setMigrationReport(res.migratedRows);
      setMariaPassword('');
      showOk(`Migration zu MariaDB (${res.serverVersion}) abgeschlossen und aktiviert.`);
      await loadAll();
      onAuthConfigChanged?.();
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setDbBusy(false);
    }
  };

  const handleConnectMariaDb = async () => {
    setDbBusy(true);
    setNotice(null);
    try {
      const res = await api.adminConnectMariaDb({
        host: mariaHost,
        port: mariaPort,
        database: mariaDb,
        user: mariaUser,
        password: mariaPassword,
        ssl: mariaSsl,
      });
      setDbStatus(res.status);
      setMariaPassword('');
      showOk(
        `Mit bestehender MariaDB (${res.serverVersion}) verbunden. Alle gespeicherten Einstellungen und Daten in MariaDB bleiben unverändert.`
      );
      await loadAll();
      onAuthConfigChanged?.();
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setDbBusy(false);
    }
  };

  const handleSwitchSqlite = async () => {
    setDbBusy(true);
    try {
      const res = await api.adminSwitchToSqlite();
      setDbStatus(res.status);
      showOk('Aktive Datenbank wurde zurück auf SQLite umgestellt.');
      await loadAll();
      onAuthConfigChanged?.();
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setDbBusy(false);
    }
  };

  const handleDownloadSqlDump = async () => {
    try {
      const sql = await api.adminExportMariaDbSql();
      const blob = new Blob([sql], { type: 'application/sql;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'inkfolio-mariadb-migration.sql';
      a.click();
      URL.revokeObjectURL(url);
      showOk('MariaDB SQL-Export wurde heruntergeladen.');
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  const handleSaveUploadLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUploadLimit(true);
    setNotice(null);
    try {
      const res = await api.adminSetUploadSettings(maxUploadSizeMb);
      setMaxUploadSizeMb(res.maxUploadSizeMb);
      onUploadSettingsChanged?.(res.maxUploadSizeMb);
      showOk(`Maximale Dateigröße auf ${res.maxUploadSizeMb} MB gespeichert.`);
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setSavingUploadLimit(false);
    }
  };

  const handleSaveTrashRetention = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTrashRetention(true);
    setNotice(null);
    try {
      const res = await api.adminSetTrashSettings(trashRetentionDays);
      setTrashRetentionDays(res.retentionDays);
      onTrashSettingsChanged?.(res.retentionDays);
      showOk(
        `Papierkorb-Aufbewahrungsdauer auf ${res.retentionDays} ${res.retentionDays === 1 ? 'Tag' : 'Tage'} gespeichert.`
      );
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setSavingTrashRetention(false);
    }
  };

  // --- Pluggable Folder Storage handlers ---
  const buildStoragePayload = (): StorageConfigInput => ({
    driver: storageDriver,
    localSubdir,
    s3: {
      endpoint: s3Endpoint,
      region: s3Region,
      bucket: s3Bucket,
      prefix: s3Prefix,
      accessKeyId: s3AccessKeyId,
      secretAccessKey: s3SecretAccessKey || undefined,
      forcePathStyle: s3ForcePathStyle,
    },
    webdav: {
      url: webdavUrl,
      basePath: webdavBasePath,
      username: webdavUsername,
      password: webdavPassword || undefined,
    },
    migrateExisting: migrateOnSwitch,
  });

  const handleTestStorage = async () => {
    setStorageBusy(true);
    try {
      const res = await api.adminTestStorage(buildStoragePayload());
      showOk(res.details);
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setStorageBusy(false);
    }
  };

  const handleConfigureStorage = async (e: React.FormEvent) => {
    e.preventDefault();
    setStorageBusy(true);
    try {
      const res = await api.adminConfigureStorage(buildStoragePayload());
      applyStorageStatusToForm(res.status);
      const m = res.migrated;
      showOk(
        `${res.details} · Übertragen: ${m.notebooks} Notizbücher, ${m.pages} Seiten, ${m.versions} Versionen, ${m.attachments} Anhänge.`
      );
      if (storageTreeOpen) {
        const treeRes = await api.adminListStorageTree();
        setStorageEntries(treeRes.entries);
      }
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setStorageBusy(false);
    }
  };

  const handleSyncStorage = async () => {
    setStorageBusy(true);
    try {
      const res = await api.adminSyncStorage();
      applyStorageStatusToForm(res.status);
      const s = res.synced;
      showOk(
        `Speicher synchronisiert: ${s.notebooks} Notizbücher, ${s.pages} Seiten, ${s.versions} Versionen, ${s.attachments} Anhänge.`
      );
      if (storageTreeOpen) {
        const treeRes = await api.adminListStorageTree();
        setStorageEntries(treeRes.entries);
      }
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setStorageBusy(false);
    }
  };

  const handleToggleStorageTree = async () => {
    const next = !storageTreeOpen;
    setStorageTreeOpen(next);
    if (next) {
      setLoadingTree(true);
      try {
        const res = await api.adminListStorageTree();
        setStorageEntries(res.entries);
      } catch (err) {
        showErr((err as Error).message);
      } finally {
        setLoadingTree(false);
      }
    }
  };

  // --- SSO handlers ---
  const handleToggleSsoOnly = async (nextEnabled: boolean) => {
    setSavingSsoOnly(true);
    try {
      const res = await api.adminUpdateSsoSettings(nextEnabled);
      setSsoOnlyPolicy(res.ssoOnlyPolicy);
      showOk(
        res.ssoOnlyPolicy.effective
          ? 'Nur SSO-Anmeldung ist jetzt aktiviert. Lokale Passwort- und Passkey-Logins sind gesperrt.'
          : 'Nur SSO-Anmeldung wurde deaktiviert. Lokale Anmeldung ist wieder möglich.'
      );
      onAuthConfigChanged?.();
    } catch (err) {
      showErr((err as Error).message);
    } finally {
      setSavingSsoOnly(false);
    }
  };

  const applySsoPreset = (type: SsoProviderAdmin['providerType']) => {
    setSsoType(type);
    const p = SSO_PRESETS[type];
    if (!ssoName) setSsoName(p.label);
    if (p.auth) setSsoAuthUrl(p.auth);
    if (p.token) setSsoTokenUrl(p.token);
    if (p.userInfo) setSsoUserInfoUrl(p.userInfo);
    setSsoScopes(p.scopes);
  };

  const handleDiscoverOidc = async () => {
    if (!ssoIssuer.trim()) {
      showErr('Bitte zuerst die Issuer-URL eingeben.');
      return;
    }
    try {
      const doc = await api.adminDiscoverOidc(ssoIssuer);
      setSsoIssuer(doc.issuerUrl);
      setSsoAuthUrl(doc.authorizationUrl);
      setSsoTokenUrl(doc.tokenUrl);
      setSsoUserInfoUrl(doc.userInfoUrl);
      showOk('OIDC-Endpunkte wurden automatisch ermittelt.');
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  const handleSaveSso = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.adminSaveSso({
        id: ssoEditingId,
        name: ssoName,
        providerType: ssoType,
        issuerUrl: ssoIssuer,
        authorizationUrl: ssoAuthUrl,
        tokenUrl: ssoTokenUrl,
        userInfoUrl: ssoUserInfoUrl,
        clientId: ssoClientId,
        clientSecret: ssoClientSecret || undefined,
        scopes: ssoScopes,
        autoProvision: ssoAutoProv,
        enabled: ssoEnabled,
      });
      resetSsoForm();
      showOk('SSO-Anbieter wurde gespeichert.');
      await loadAll();
      onAuthConfigChanged?.();
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  const handleToggleSsoProviderEnabled = async (p: SsoProviderAdmin) => {
    try {
      const nextEnabled = !p.enabled;
      await api.adminSaveSso({
        id: p.id,
        name: p.name,
        providerType: p.providerType,
        issuerUrl: p.issuerUrl,
        authorizationUrl: p.authorizationUrl,
        tokenUrl: p.tokenUrl,
        userInfoUrl: p.userInfoUrl,
        clientId: p.clientId,
        scopes: p.scopes,
        autoProvision: p.autoProvision,
        enabled: nextEnabled,
      });
      showOk(
        nextEnabled
          ? `SSO-Anbieter „${p.name}“ aktiviert (Login-Button auf der Anmeldeseite sichtbar).`
          : `SSO-Anbieter „${p.name}“ deaktiviert (Login-Button ausgeblendet).`
      );
      await loadAll();
      onAuthConfigChanged?.();
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  const resetSsoForm = () => {
    setSsoEditingId(undefined);
    setSsoName('');
    setSsoType('oidc');
    setSsoIssuer('');
    setSsoAuthUrl('');
    setSsoTokenUrl('');
    setSsoUserInfoUrl('');
    setSsoClientId('');
    setSsoClientSecret('');
    setSsoScopes('openid profile email');
    setSsoAutoProv(true);
    setSsoEnabled(true);
  };

  const editSsoProvider = (p: SsoProviderAdmin) => {
    setSsoEditingId(p.id);
    setSsoName(p.name);
    setSsoType(p.providerType);
    setSsoIssuer(p.issuerUrl);
    setSsoAuthUrl(p.authorizationUrl);
    setSsoTokenUrl(p.tokenUrl);
    setSsoUserInfoUrl(p.userInfoUrl);
    setSsoClientId(p.clientId);
    setSsoClientSecret('');
    setSsoScopes(p.scopes);
    setSsoAutoProv(p.autoProvision);
    setSsoEnabled(p.enabled);
  };

  const handleDeleteSso = async (id: string) => {
    try {
      await api.adminDeleteSso(id);
      showOk('SSO-Anbieter entfernt.');
      await loadAll();
      onAuthConfigChanged?.();
    } catch (err) {
      showErr((err as Error).message);
    }
  };

  const copyCallback = async () => {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopiedCb(true);
      setTimeout(() => setCopiedCb(false), 1800);
    } catch {
      showErr('Kopieren in die Zwischenablage nicht möglich.');
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#F8F9FB] dark:bg-[#0E1015] pane-scroll">
      <div className="max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-8">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161922] text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Zurück zu Notizen</span>
            </button>
            <div>
              <h1 className="font-display text-xl sm:text-2xl font-semibold text-slate-900 dark:text-white">
                Administration
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Benutzer (Admin &amp; Benutzer) · Datenbank, Speicher &amp; MariaDB · Single Sign-On
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadAll}
            className="h-9 px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Aktualisieren</span>
          </button>
        </div>

        {/* Interactive Tab Bar */}
        <div className="flex items-center gap-1 mt-6 p-1 bg-slate-200/70 dark:bg-[#161922] rounded-xl w-fit max-w-full overflow-x-auto">
          {(
            [
              { id: 'users', label: 'Benutzer', icon: Users },
              { id: 'database', label: 'Datenbank & Speicher', icon: Database },
              { id: 'sso', label: 'SSO / OIDC', icon: KeyRound },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setNotice(null);
                }}
                className={`h-9 px-3.5 rounded-lg text-xs sm:text-sm font-medium flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-[#232735] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {notice && (
          <div
            role="status"
            className={`mt-5 px-4 py-3 rounded-xl border text-sm ${
              notice.kind === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* ==================== USERS TAB ==================== */}
        {tab === 'users' && (
          <div className="mt-6 space-y-6">
            <form
              onSubmit={handleCreateUser}
              className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5"
            >
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-4">
                Neuen Benutzer anlegen
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Benutzername *"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className="h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  placeholder="Anzeigename"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  className="h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                />
                <input
                  type="email"
                  placeholder="E-Mail (optional)"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  placeholder="Passwort (min. 8 Zeichen) *"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                />
                <div className="flex gap-2">
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                    className="h-10 px-2.5 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="member">Benutzer</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button
                    type="submit"
                    className="flex-1 h-10 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-sm font-medium flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Anlegen</span>
                  </button>
                </div>
              </div>
              <div className="mt-3">
                {newPassword.length > 0 ? (
                  <PasswordPolicyChecklist password={newPassword} compact />
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Passwortrichtlinie: {PASSWORD_POLICY_SUMMARY}
                  </p>
                )}
              </div>
            </form>

            {/* Compact role overview */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex items-center gap-4">
                <span>
                  <strong className="text-slate-800 dark:text-slate-200 tabular-nums">
                    {users.filter((u) => u.role === 'admin').length}
                  </strong>{' '}
                  Admin{users.filter((u) => u.role === 'admin').length === 1 ? '' : 's'}
                </span>
                <span>
                  <strong className="text-slate-800 dark:text-slate-200 tabular-nums">
                    {users.filter((u) => u.role !== 'admin').length}
                  </strong>{' '}
                  normale Benutzer
                </span>
              </div>
              <span>
                Notizbücher, Abschnitte und Seiten werden direkt pro Benutzer oder per Freigabe-Link geteilt.
              </span>
            </div>

            <div className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Benutzer</th>
                      <th className="py-3 px-4">Rolle</th>
                      <th className="py-3 px-4">Quelle</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Aktionen</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                    {users.map((u) => (
                      <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900 dark:text-white">
                            {u.displayName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                            @{u.username}
                            {u.email ? ` · ${u.email}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                          {u.role === 'admin' ? 'Admin' : 'Benutzer'}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                          <div>{u.authProvider === 'sso' ? 'SSO' : 'Lokal'}</div>
                          {(u.totpEnabled || (u.passkeyCount ?? 0) > 0) && (
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                              {[
                                u.totpEnabled ? '2FA aktiv' : null,
                                (u.passkeyCount ?? 0) > 0
                                  ? `${u.passkeyCount} ${u.passkeyCount === 1 ? 'Passkey' : 'Passkeys'}`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium">
                          <span
                            className={
                              u.active
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }
                          >
                            {u.active ? 'Aktiv' : 'Deaktiviert'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {resetPwdUserId === u.id ? (
                              <div className="flex flex-col items-end gap-1.5">
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="password"
                                    placeholder="Neues Passwort"
                                    value={resetPwdValue}
                                    onChange={(e) => setResetPwdValue(e.target.value)}
                                    className="h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111318] text-xs w-44"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleResetPassword(u.id)}
                                    className="h-8 px-2.5 rounded bg-[#6B21A8] text-white text-xs cursor-pointer"
                                  >
                                    Speichern
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setResetPwdUserId(null)}
                                    className="h-8 px-2 text-xs text-slate-500 cursor-pointer"
                                  >
                                    Abbr.
                                  </button>
                                </div>
                                <div className="w-72 text-left">
                                  <PasswordPolicyChecklist password={resetPwdValue} compact />
                                </div>
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleRole(u)}
                                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                                >
                                  {u.role === 'admin' ? 'Als Benutzer' : 'Zum Admin'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleActive(u)}
                                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                                >
                                  {u.active ? 'Sperren' : 'Aktivieren'}
                                </button>
                                {u.authProvider === 'local' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setResetPwdUserId(u.id);
                                      setResetPwdValue('');
                                    }}
                                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                                  >
                                    Passwort
                                  </button>
                                )}
                                {u.totpEnabled && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetUser2fa(u)}
                                    className="h-8 px-2.5 rounded-lg border border-amber-200 dark:border-amber-800/70 text-xs text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 whitespace-nowrap cursor-pointer"
                                  >
                                    2FA zurücksetzen
                                  </button>
                                )}
                                {u.id !== currentUser.id && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteUser(u)}
                                    title="Benutzer löschen"
                                    className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center justify-center cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ==================== DATABASE & STORAGE TAB ==================== */}
        {tab === 'database' && dbStatus && (
          <div className="mt-6 space-y-6">
            {dbStatus.fallbackWarning && (
              <div
                role="alert"
                className="px-4 py-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-sm text-amber-900 dark:text-amber-200"
              >
                <p className="font-semibold">Hinweis zur Datenbank-Wiederherstellung</p>
                <p className="text-xs mt-1 leading-relaxed">{dbStatus.fallbackWarning}</p>
              </div>
            )}

            {storageStatus?.initWarning && (
              <div
                role="alert"
                className="px-4 py-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-sm text-amber-900 dark:text-amber-200"
              >
                <p className="font-semibold">Hinweis zum Speicher-Backend</p>
                <p className="text-xs mt-1 leading-relaxed">{storageStatus.initWarning}</p>
              </div>
            )}

            {/* Pluggable Folder Storage (Local / S3 / WebDAV) */}
            {storageStatus && (
              <div className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Ordner- & Objektspeicher (Notizen, Skizzen, Versionen & Anhänge)
                    </p>
                    <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white mt-0.5 flex items-center gap-2">
                      {storageStatus.activeDriver === 'local' && (
                        <>
                          <HardDrive className="w-5 h-5 text-[#6B21A8]" />
                          <span>Lokaler Ordnerspeicher</span>
                        </>
                      )}
                      {storageStatus.activeDriver === 's3' && (
                        <>
                          <Cloud className="w-5 h-5 text-[#6B21A8]" />
                          <span>S3-kompatibler Objektspeicher</span>
                        </>
                      )}
                      {storageStatus.activeDriver === 'webdav' && (
                        <>
                          <Globe className="w-5 h-5 text-[#6B21A8]" />
                          <span>WebDAV-Ordnerspeicher</span>
                        </>
                      )}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-1 break-all">
                      {storageStatus.activeDriver === 'local' && storageStatus.resolvedLocalPath}
                      {storageStatus.activeDriver === 's3' &&
                        `s3://${storageStatus.config.s3.bucket}${storageStatus.config.s3.prefix ? `/${storageStatus.config.s3.prefix}` : ''} (${storageStatus.config.s3.region})`}
                      {storageStatus.activeDriver === 'webdav' &&
                        `${storageStatus.config.webdav.url}${storageStatus.config.webdav.basePath ? `/${storageStatus.config.webdav.basePath}` : ''}`}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={storageBusy}
                      onClick={handleSyncStorage}
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${storageBusy ? 'animate-spin' : ''}`} />
                      <span>Jetzt synchronisieren</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleStorageTree}
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderTree className="w-3.5 h-3.5" />
                      <span>{storageTreeOpen ? 'Ordnerstruktur ausblenden' : 'Ordnerstruktur anzeigen'}</span>
                    </button>
                  </div>
                </div>

                {/* Live Storage Stats */}
                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <div className="font-mono text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
                      {storageStatus.stats.notebookFolderCount}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Notizbuch-Ordner</div>
                  </div>
                  <div>
                    <div className="font-mono text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
                      {storageStatus.stats.objectCount}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Gespeicherte Dateien</div>
                  </div>
                  <div>
                    <div className="font-mono text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
                      {formatBytes(storageStatus.stats.totalBytes)}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Belegter Speicher</div>
                  </div>
                </div>

                {/* AES-256-GCM Encryption Status (S3 & WebDAV via ENV) */}
                {storageStatus.encryption && (
                  <div
                    className={`rounded-xl border px-4 py-3 flex items-start gap-3 text-xs ${
                      storageStatus.encryption.keyFormat === 'invalid'
                        ? 'border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-red-800 dark:text-red-200'
                        : storageStatus.encryption.configured
                          ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 text-emerald-900 dark:text-emerald-200'
                          : 'border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#111318] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Shield
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        storageStatus.encryption.keyFormat === 'invalid'
                          ? 'text-red-600 dark:text-red-400'
                          : storageStatus.encryption.configured
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400'
                      }`}
                    />
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>
                          AES-256-GCM + Stealth-Tarnung (S3 & WebDAV):{' '}
                          {storageStatus.encryption.keyFormat === 'invalid'
                            ? 'Ungültiger Schlüssel'
                            : storageStatus.encryption.active
                              ? 'Aktiv'
                              : storageStatus.encryption.configured
                                ? 'Schlüssel bereit (wird bei S3/WebDAV automatisch aktiv)'
                                : 'Nicht konfiguriert'}
                        </span>
                        {storageStatus.encryption.configured && (
                          <span className="font-mono text-[11px] font-normal opacity-80">
                            {storageStatus.encryption.keyFormat === 'hex-256'
                              ? '256-Bit Hex'
                              : storageStatus.encryption.keyFormat === 'base64-256'
                                ? '256-Bit Base64'
                                : 'Passphrase (scrypt)'}
                          </span>
                        )}
                      </div>
                      {storageStatus.encryption.keyFormat === 'invalid' ? (
                        <p className="text-[11px] opacity-90">{storageStatus.encryption.error}</p>
                      ) : storageStatus.encryption.configured ? (
                        <p className="text-[11px] opacity-85 leading-relaxed">
                          Alle Objekte auf S3 und WebDAV werden mit{' '}
                          <span className="font-mono">AES-256-GCM</span> verschlüsselt und zusätzlich
                          vollständig getarnt: Ordnerstruktur, Dateinamen, Dateiendungen, Dateiköpfe
                          und exakte Dateigrößen (Padding) sind extern nicht mehr erkennbar (nur
                          neutrale Hex-Blobs wie <span className="font-mono">a7/3f91…</span> mit{' '}
                          <span className="font-mono">application/octet-stream</span>). Wähle auch
                          einen neutralen Präfix/Basisordner (z. B.{' '}
                          <span className="font-mono">vault</span>). Mit „Jetzt synchronisieren“
                          werden ältere Klartext-Pfade automatisch umgestellt und bereinigt.
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Setze die Server-Umgebungsvariable{' '}
                          <span className="font-mono text-slate-700 dark:text-slate-200">
                            STORAGE_ENCRYPTION_KEY
                          </span>{' '}
                          (z. B. via <span className="font-mono">openssl rand -hex 32</span>), um
                          alle S3- und WebDAV-Dateien automatisch mit AES-256-GCM zu verschlüsseln
                          und Pfade, Dateinamen, Dateitypen sowie Größen vollständig zu tarnen.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Live Folder Browser */}
                {storageTreeOpen && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#111318] p-3">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Aktuelle Dateien im Ordnerspeicher ({storageEntries.length})
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          setLoadingTree(true);
                          try {
                            const res = await api.adminListStorageTree();
                            setStorageEntries(res.entries);
                          } finally {
                            setLoadingTree(false);
                          }
                        }}
                        className="text-[11px] text-purple-700 dark:text-purple-400 hover:underline cursor-pointer"
                      >
                        Aktualisieren
                      </button>
                    </div>
                    {loadingTree ? (
                      <p className="text-xs text-slate-500 py-4 text-center">Lade Ordnerstruktur…</p>
                    ) : storageEntries.length === 0 ? (
                      <p className="text-xs text-slate-500 py-4 text-center">
                        Noch keine Dateien im Speicher vorhanden.
                      </p>
                    ) : (
                      <div className="max-h-56 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800 font-mono text-[11px]">
                        {storageEntries.map((entry) => (
                          <div
                            key={entry.key}
                            className="py-1.5 px-2 flex items-center justify-between gap-3 text-slate-700 dark:text-slate-300"
                          >
                            <span className="truncate">{entry.key}</span>
                            <span className="text-slate-400 shrink-0 tabular-nums">
                              {formatBytes(entry.size)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Storage Backend Configuration Form */}
                <form onSubmit={handleConfigureStorage} className="space-y-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div>
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                      Speicher-Backend auswählen (wie bei Nextcloud bleiben Rechte & Suche in der Datenbank, Inhalte liegen in Ordnern)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {(
                        [
                          {
                            id: 'local',
                            title: 'Lokaler Speicher',
                            desc: 'Ordnerstruktur direkt auf dem Server (data/storage)',
                            icon: HardDrive,
                          },
                          {
                            id: 's3',
                            title: 'S3 Object Storage',
                            desc: 'AWS S3, MinIO, Hetzner, R2, Wasabi, Ceph',
                            icon: Cloud,
                          },
                          {
                            id: 'webdav',
                            title: 'WebDAV',
                            desc: 'Nextcloud, ownCloud, Hetzner Storage Box, NAS',
                            icon: Globe,
                          },
                        ] as const
                      ).map((opt) => {
                        const Icon = opt.icon;
                        const active = storageDriver === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={storageStatus.envControlled}
                            onClick={() => setStorageDriver(opt.id)}
                            className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer disabled:opacity-60 ${
                              active
                                ? 'border-[#6B21A8] bg-purple-50/70 dark:bg-purple-950/30 ring-1 ring-[#6B21A8]/30'
                                : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                            }`}
                          >
                            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                              <Icon className={`w-4 h-4 ${active ? 'text-[#6B21A8] dark:text-purple-400' : 'text-slate-500'}`} />
                              <span>{opt.title}</span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{opt.desc}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {storageDriver === 'local' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Unterordner in data/ *
                        </label>
                        <input
                          type="text"
                          value={localSubdir}
                          disabled={storageStatus.envControlled}
                          onChange={(e) => setLocalSubdir(e.target.value)}
                          placeholder="storage"
                          className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100"
                        />
                        <p className="text-[11px] text-slate-400 mt-1">
                          Ordnerstruktur: <span className="font-mono">data/{localSubdir || 'storage'}/notebooks/&lt;id&gt;/…</span>
                        </p>
                      </div>
                    </div>
                  )}

                  {storageDriver === 's3' && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            S3 Endpoint URL
                          </label>
                          <input
                            type="url"
                            value={s3Endpoint}
                            disabled={storageStatus.envControlled}
                            onChange={(e) => setS3Endpoint(e.target.value)}
                            placeholder="https://fsn1.your-objectstorage.com"
                            className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Region *
                          </label>
                          <input
                            type="text"
                            value={s3Region}
                            disabled={storageStatus.envControlled}
                            onChange={(e) => setS3Region(e.target.value)}
                            placeholder="eu-central-1"
                            className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Bucket-Name *
                          </label>
                          <input
                            type="text"
                            value={s3Bucket}
                            disabled={storageStatus.envControlled}
                            onChange={(e) => setS3Bucket(e.target.value)}
                            placeholder="mein-inkfolio-bucket"
                            className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Präfix / Basisordner
                          </label>
                          <input
                            type="text"
                            value={s3Prefix}
                            disabled={storageStatus.envControlled}
                            onChange={(e) => setS3Prefix(e.target.value)}
                            placeholder="vault"
                            className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Access Key ID *
                          </label>
                          <input
                            type="text"
                            value={s3AccessKeyId}
                            disabled={storageStatus.envControlled}
                            onChange={(e) => setS3AccessKeyId(e.target.value)}
                            placeholder="AKIA..."
                            className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                            Secret Access Key *
                          </label>
                          <input
                            type="password"
                            value={s3SecretAccessKey}
                            disabled={storageStatus.envControlled}
                            onChange={(e) => setS3SecretAccessKey(e.target.value)}
                            placeholder={
                              storageStatus.config.s3.hasSecretAccessKey
                                ? 'Gespeichert (leer lassen zum Beibehalten)'
                                : 'Secret Key eingeben'
                            }
                            className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={s3ForcePathStyle}
                          disabled={storageStatus.envControlled}
                          onChange={(e) => setS3ForcePathStyle(e.target.checked)}
                          className="rounded accent-[#6B21A8]"
                        />
                        <span>Path-Style-URLs erzwingen (empfohlen für MinIO, Hetzner, R2, Ceph)</span>
                      </label>
                    </div>
                  )}

                  {storageDriver === 'webdav' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          WebDAV Server-URL *
                        </label>
                        <input
                          type="url"
                          value={webdavUrl}
                          disabled={storageStatus.envControlled}
                          onChange={(e) => setWebdavUrl(e.target.value)}
                          placeholder="https://cloud.example.com/remote.php/dav/files/benutzer"
                          className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Basis-Ordner auf dem Server
                        </label>
                        <input
                          type="text"
                          value={webdavBasePath}
                          disabled={storageStatus.envControlled}
                          onChange={(e) => setWebdavBasePath(e.target.value)}
                          placeholder="vault"
                          className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Benutzername
                        </label>
                        <input
                          type="text"
                          value={webdavUsername}
                          disabled={storageStatus.envControlled}
                          onChange={(e) => setWebdavUsername(e.target.value)}
                          placeholder="webdav-user"
                          className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Passwort / App-Passwort
                        </label>
                        <input
                          type="password"
                          value={webdavPassword}
                          disabled={storageStatus.envControlled}
                          onChange={(e) => setWebdavPassword(e.target.value)}
                          placeholder={
                            storageStatus.config.webdav.hasPassword
                              ? 'Gespeichert (leer lassen zum Beibehalten)'
                              : 'Passwort oder Nextcloud App-Passwort'
                          }
                          className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  )}

                  {storageStatus.envControlled ? (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      Hinweis: Das Speicher-Backend wird aktuell über Server-Umgebungsvariablen gesteuert.
                    </p>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={migrateOnSwitch}
                          onChange={(e) => setMigrateOnSwitch(e.target.checked)}
                          className="rounded accent-[#6B21A8]"
                        />
                        <span>Bestehende Notizbücher, Versionen & Anhänge automatisch migrieren</span>
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={storageBusy}
                          onClick={handleTestStorage}
                          className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                        >
                          Verbindung testen
                        </button>
                        <button
                          type="submit"
                          disabled={storageBusy}
                          className="h-9 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {storageBusy ? 'Wird eingerichtet…' : 'Speicher aktivieren & migrieren'}
                        </button>
                      </div>
                    </div>
                  )}
                </form>
              </div>
            )}

            <div className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Aktive Datenbank-Engine</p>
                  <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white mt-0.5">
                    {dbStatus.activeEngine === 'sqlite' ? 'SQLite (Standard)' : 'MariaDB (Aktiv)'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-1 tabular-nums">
                    {dbStatus.activeEngine === 'sqlite'
                      ? `${dbStatus.sqlitePath} · ${formatBytes(dbStatus.sqliteSizeBytes)}`
                      : `${dbStatus.mariadbConfig.user}@${dbStatus.mariadbConfig.host}:${dbStatus.mariadbConfig.port}/${dbStatus.mariadbConfig.database}`}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadSqlDump}
                    className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>MariaDB SQL-Dump exportieren</span>
                  </button>
                  {dbStatus.activeEngine === 'mariadb' && (
                    <button
                      type="button"
                      disabled={dbBusy}
                      onClick={handleSwitchSqlite}
                      className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                    >
                      Zurück zu SQLite
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4 pt-5">
                {[
                  { label: 'Benutzer', val: dbStatus.counts.users },
                  { label: 'Notizbücher', val: dbStatus.counts.notebooks },
                  { label: 'Abschnitte', val: dbStatus.counts.sections },
                  { label: 'Seiten', val: dbStatus.counts.pages },
                  { label: 'Textblöcke', val: dbStatus.counts.blocks },
                  { label: 'Ink-Striche', val: dbStatus.counts.strokes },
                  { label: 'Dateien', val: dbStatus.counts.attachments },
                ].map((stat) => (
                  <div key={stat.label}>
                    <div className="font-mono text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
                      {stat.val}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* File Upload Size Limit Settings */}
            <form
              onSubmit={handleSaveUploadLimit}
              className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Datei-Uploads & Größenlimit
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                    Maximale Größe pro hochgeladener Datei (Bilder, Videos, PDFs und sonstige
                    Anhänge). Wird serverseitig direkt beim Upload durchgesetzt.
                  </p>
                </div>
                <div className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
                  {maxUploadSizeMb} MB
                </div>
              </div>

              <div className="mt-5 flex flex-col sm:flex-row sm:items-center gap-4">
                <input
                  type="range"
                  min={1}
                  max={500}
                  step={1}
                  aria-label="Maximale Upload-Größe in MB"
                  value={maxUploadSizeMb}
                  onChange={(e) => setMaxUploadSizeMb(Number(e.target.value))}
                  className="flex-1 accent-[#6B21A8] cursor-pointer"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={maxUploadSizeMb}
                    onChange={(e) =>
                      setMaxUploadSizeMb(Math.max(1, Math.min(500, Number(e.target.value) || 1)))
                    }
                    className="w-24 h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                  <span className="text-xs text-slate-500 dark:text-slate-400">MB</span>
                  <button
                    type="submit"
                    disabled={savingUploadLimit}
                    className="h-10 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] disabled:opacity-50 text-white text-sm font-medium whitespace-nowrap cursor-pointer"
                  >
                    {savingUploadLimit ? 'Speichere…' : 'Limit speichern'}
                  </button>
                </div>
              </div>
              <p className="text-xs text-slate-400 mt-2">
                Erlaubter Bereich: 1 MB bis 500 MB pro Datei.
              </p>
            </form>

            {/* Trash Bin Auto-Purge Retention Settings */}
            <form
              onSubmit={handleSaveTrashRetention}
              className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Papierkorb & automatische Löschung
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                    Gelöschte Notizbücher, Abschnitte und Seiten bleiben so lange im Papierkorb
                    wiederherstellbar, bevor sie automatisch endgültig gelöscht werden (Standard: 30
                    Tage).
                  </p>
                </div>
                <div className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
                  {trashRetentionDays} {trashRetentionDays === 1 ? 'Tag' : 'Tage'}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                {[7, 14, 30, 60, 90, 365].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTrashRetentionDays(preset)}
                    className={`h-8 px-2.5 rounded-lg border text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                      trashRetentionDays === preset
                        ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {preset} Tage
                  </button>
                ))}
              </div>

              <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-4">
                <input
                  type="range"
                  min={1}
                  max={365}
                  step={1}
                  aria-label="Papierkorb-Aufbewahrungsdauer in Tagen"
                  value={Math.min(365, trashRetentionDays)}
                  onChange={(e) => setTrashRetentionDays(Number(e.target.value))}
                  className="flex-1 accent-[#6B21A8] cursor-pointer"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={trashRetentionDays}
                    onChange={(e) =>
                      setTrashRetentionDays(
                        Math.max(1, Math.min(3650, Number(e.target.value) || 1))
                      )
                    }
                    className="w-24 h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                  <span className="text-xs text-slate-500 dark:text-slate-400">Tage</span>
                  <button
                    type="submit"
                    disabled={savingTrashRetention}
                    className="h-10 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] disabled:opacity-50 text-white text-sm font-medium whitespace-nowrap cursor-pointer"
                  >
                    {savingTrashRetention ? 'Speichere…' : 'Speichern'}
                  </button>
                </div>
              </div>
              <p className="text-xs text-slate-400 mt-2">
                Erlaubter Bereich: 1 bis 3650 Tage. Abgelaufene Papierkorb-Einträge werden beim
                Speichern sowie automatisch im Hintergrund bereinigt.
              </p>
            </form>

            <div className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Migration von SQLite zu MariaDB
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 mb-5">
                Verbinde einen MariaDB-Server, teste den Zugriff und übertrage anschließend das
                vollständige Schema sowie alle bestehenden Benutzer, Notizbücher und
                Handschrift-Striche direkt im laufenden Betrieb.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    MariaDB Host *
                  </label>
                  <input
                    type="text"
                    placeholder="z. B. db.meinserver.de"
                    value={mariaHost}
                    onChange={(e) => setMariaHost(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Port
                  </label>
                  <input
                    type="number"
                    value={mariaPort}
                    onChange={(e) => setMariaPort(Number(e.target.value || 3306))}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Datenbankname *
                  </label>
                  <input
                    type="text"
                    placeholder="inkfolio"
                    value={mariaDb}
                    onChange={(e) => setMariaDb(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Benutzer *
                  </label>
                  <input
                    type="text"
                    placeholder="inkfolio_user"
                    value={mariaUser}
                    onChange={(e) => setMariaUser(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Passwort {dbStatus.mariadbConfig.hasPassword ? '(gespeichert)' : '*'}
                  </label>
                  <input
                    type="password"
                    placeholder="••••••••"
                    value={mariaPassword}
                    onChange={(e) => setMariaPassword(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mariaSsl}
                      onChange={(e) => setMariaSsl(e.target.checked)}
                      className="w-4 h-4 accent-[#6B21A8]"
                    />
                    <span>TLS / SSL-Verschlüsselung erzwingen</span>
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 mt-5 pt-5 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={dbBusy || !mariaHost || !mariaDb || !mariaUser}
                  onClick={handleTestMariaDb}
                  className="h-10 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  Verbindung testen
                </button>
                <button
                  type="button"
                  disabled={dbBusy || !mariaHost || !mariaDb || !mariaUser}
                  onClick={handleConnectMariaDb}
                  className="h-10 px-4 rounded-lg border border-[#6B21A8]/40 dark:border-purple-700 text-sm font-medium text-[#6B21A8] dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950/40 disabled:opacity-40 cursor-pointer"
                >
                  {dbBusy ? 'Verbinde…' : 'Mit bestehender MariaDB verbinden'}
                </button>
                <button
                  type="button"
                  disabled={dbBusy || !mariaHost || !mariaDb || !mariaUser}
                  onClick={handleMigrateMariaDb}
                  className="h-10 px-5 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-sm font-medium disabled:opacity-40 cursor-pointer"
                >
                  {dbBusy ? 'Migration läuft…' : 'Schema & Daten zu MariaDB migrieren'}
                </button>
              </div>

              {migrationReport && (
                <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                    Übertragene Datensätze pro Tabelle:
                  </p>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {Object.entries(migrationReport).map(([tbl, cnt]) => (
                      <span key={tbl}>
                        {tbl}: <strong>{cnt}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== SSO / OIDC TAB ==================== */}
        {tab === 'sso' && (
          <div className="mt-6 space-y-6">
            {/* SSO-Only Login Policy Card */}
            {(() => {
              const activeSsoCount = ssoProviders.filter((p) => p.enabled).length;
              const effective = Boolean(ssoOnlyPolicy?.effective);
              const envControlled = Boolean(ssoOnlyPolicy?.envControlled);
              const toggleDisabled =
                savingSsoOnly || envControlled || (!effective && activeSsoCount === 0);

              return (
                <div className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Lock className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                          Nur SSO-Anmeldung (SSO-Only)
                        </h2>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${
                            effective
                              ? 'bg-purple-100 text-[#6B21A8] dark:bg-purple-950/60 dark:text-purple-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {effective ? 'Aktiv' : 'Deaktiviert'}
                        </span>
                        {envControlled && (
                          <span className="text-[11px] font-mono font-medium px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            ENV: SSO_ONLY={ssoOnlyPolicy?.envValue ? 'true' : 'false'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        Wenn aktiviert, werden lokale Passwort-, 2FA- und Passkey-Anmeldungen
                        serverseitig blockiert und auf der Login-Seite ausgeblendet. Benutzer
                        melden sich ausschließlich über konfigurierte SSO-Anbieter an.
                      </p>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={effective}
                      aria-label="Nur SSO-Anmeldung umschalten"
                      disabled={toggleDisabled}
                      onClick={() => handleToggleSsoOnly(!effective)}
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#6B21A8]/40 ${
                        effective
                          ? 'bg-[#6B21A8]'
                          : 'bg-slate-300 dark:bg-slate-700'
                      } ${toggleDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                          effective ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  {envControlled ? (
                    <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                      Diese Einstellung wird aktuell durch die Umgebungsvariable{' '}
                      <span className="font-mono font-semibold">
                        SSO_ONLY={ssoOnlyPolicy?.envValue ? 'true' : 'false'}
                      </span>{' '}
                      vorgegeben und überschreibt die WebUI-Einstellung
                      {ssoOnlyPolicy && ssoOnlyPolicy.dbValue !== ssoOnlyPolicy.envValue
                        ? ` (gespeicherter WebUI-Wert: ${ssoOnlyPolicy.dbValue ? 'Aktiv' : 'Deaktiviert'})`
                        : ''}
                      . Zum Umschalten über die Weboberfläche die Variable{' '}
                      <span className="font-mono">SSO_ONLY</span> entfernen oder leer lassen.
                    </div>
                  ) : !effective && activeSsoCount === 0 ? (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      Lege zuerst mindestens einen aktiven SSO-Anbieter an, um „Nur SSO-Anmeldung“
                      einzuschalten.
                    </p>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Tipp: Über die Umgebungsvariable{' '}
                      <span className="font-mono">SSO_ONLY=true</span> oder{' '}
                      <span className="font-mono">SSO_ONLY=false</span> (z. B. für
                      Notfall-Wiederherstellung) überschreibt der Server die WebUI-Einstellung
                      jederzeit.
                    </p>
                  )}
                </div>
              );
            })()}

            <div className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Redirect / Callback-URI für deinen Identity Provider
                </p>
                <p className="font-mono text-sm text-slate-900 dark:text-slate-100 break-all mt-1">
                  {callbackUrl}
                </p>
              </div>
              <button
                type="button"
                onClick={copyCallback}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                {copiedCb ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                <span>{copiedCb ? 'Kopiert' : 'URL kopieren'}</span>
              </button>
            </div>

            <form
              onSubmit={handleSaveSso}
              className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  {ssoEditingId ? 'SSO-Anbieter bearbeiten' : 'Neuen SSO-Anbieter (OIDC / OAuth 2.0) hinzufügen'}
                </h2>
                {ssoEditingId && (
                  <button
                    type="button"
                    onClick={resetSsoForm}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Abbrechen
                  </button>
                )}
              </div>

              {/* Provider Presets */}
              <div className="flex flex-wrap gap-2">
                {(Object.keys(SSO_PRESETS) as SsoProviderAdmin['providerType'][]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => applySsoPreset(k)}
                    className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      ssoType === k
                        ? 'bg-[#6B21A8] text-white border-[#6B21A8]'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {SSO_PRESETS[k].label}
                  </button>
                ))}
              </div>

              {/* OIDC Discovery helper */}
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  placeholder="OIDC Issuer-URL für Auto-Discovery (z. B. https://sso.example.com/realms/main)"
                  value={ssoIssuer}
                  onChange={(e) => setSsoIssuer(e.target.value)}
                  className="flex-1 h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleDiscoverOidc}
                  className="h-10 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Wand2 className="w-4 h-4" />
                  <span>Auto-Discovery</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Anzeigename *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="z. B. Firmen-SSO (Entra ID)"
                    value={ssoName}
                    onChange={(e) => setSsoName(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Scopes
                  </label>
                  <input
                    type="text"
                    value={ssoScopes}
                    onChange={(e) => setSsoScopes(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Authorization Endpoint URL *
                  </label>
                  <input
                    type="url"
                    required
                    value={ssoAuthUrl}
                    onChange={(e) => setSsoAuthUrl(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Token Endpoint URL *
                  </label>
                  <input
                    type="url"
                    required
                    value={ssoTokenUrl}
                    onChange={(e) => setSsoTokenUrl(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    UserInfo Endpoint URL
                  </label>
                  <input
                    type="url"
                    value={ssoUserInfoUrl}
                    onChange={(e) => setSsoUserInfoUrl(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Client ID *
                  </label>
                  <input
                    type="text"
                    required
                    value={ssoClientId}
                    onChange={(e) => setSsoClientId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Client Secret {ssoEditingId ? '(leer lassen zum Beibehalten)' : ''}
                  </label>
                  <input
                    type="password"
                    value={ssoClientSecret}
                    onChange={(e) => setSsoClientSecret(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-5">
                  <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ssoAutoProv}
                      onChange={(e) => setSsoAutoProv(e.target.checked)}
                      className="w-4 h-4 accent-[#6B21A8]"
                    />
                    <span>Neue Benutzer automatisch anlegen (JIT)</span>
                  </label>
                  <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ssoEnabled}
                      onChange={(e) => setSsoEnabled(e.target.checked)}
                      className="w-4 h-4 accent-[#6B21A8]"
                    />
                    <span>Auf Login-Seite aktiv</span>
                  </label>
                </div>

                <button
                  type="submit"
                  className="h-10 px-5 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-sm font-medium cursor-pointer"
                >
                  SSO-Anbieter speichern
                </button>
              </div>
            </form>

            {ssoProviders.length > 0 && (
              <div className="bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
                {ssoProviders.map((p) => (
                  <div
                    key={p.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-900 dark:text-white">{p.name}</span>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${
                            p.enabled
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {p.enabled ? 'Auf Login-Seite aktiv' : 'Auf Login-Seite ausgeblendet'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-1">
                        {p.providerType.toUpperCase()} · Client {p.clientId} ·{' '}
                        {p.autoProvision ? 'Auto-Provisioning' : 'Manuelle Konten'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleSsoProviderEnabled(p)}
                        className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {p.enabled ? 'Deaktivieren' : 'Aktivieren'}
                      </button>
                      <button
                        type="button"
                        onClick={() => editSsoProvider(p)}
                        className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Bearbeiten
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSso(p.id)}
                        className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-600 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
