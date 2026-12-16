import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import mysql from 'mysql2/promise';
import type {
  AttachmentKind,
  DatabaseStatus,
  DirectoryUser,
  InkStroke,
  Notebook,
  NotebookUserPermission,
  NotebookVersionDetail,
  NotebookVersionMeta,
  NotebookVersionPagePreview,
  NotebookVersionSectionPreview,
  NotebookVersionSummary,
  NotebookVersionTrigger,
  NotePage,
  PageAttachment,
  PaperStyle,
  PasskeyPublic,
  PermissionLevel,
  Section,
  ShareTargetType,
  SsoAuthPolicy,
  SsoProviderAdmin,
  SsoProviderPublic,
  StorageConfigInput,
  StorageEntryInfo,
  StorageStatus,
  TextBlock,
  TrashEntityType,
  TrashItem,
  TrashSettings,
  UploadSettings,
  User,
  UserRole,
  UserSharePermission,
} from '../src/types.ts';
import {
  createDefaultStorageConfig,
  createStorageProvider,
  getActiveStorageConfig,
  getActiveStorageProvider,
  getStorageEncryptionStatus,
  isStorageEnvControlled,
  mergeStorageConfigInput,
  notebookMetaKey,
  notebookPrefix,
  notebookVersionKey,
  pageAttachmentKey,
  pageBlocksKey,
  pageMarkdownKey,
  pageMetaKey,
  pageStrokesKey,
  renderPageMarkdown,
  resolveLocalStorageRoot,
  sectionMetaKey,
  setActiveStorage,
  StorageUnavailableProvider,
  toPublicStorageConfig,
  type StorageProvider,
  type StoredStorageConfig,
} from './storage.ts';

export interface MariaDbCredentials {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
}

interface StoredUserRow {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  password_hash: string | null;
  role: UserRole;
  auth_provider: 'local' | 'sso';
  sso_subject: string | null;
  active: number;
  created_at: string;
}

interface StoredSsoRow {
  id: string;
  name: string;
  provider_type: SsoProviderAdmin['providerType'];
  issuer_url: string;
  jwks_uri: string;
  authorization_url: string;
  token_url: string;
  user_info_url: string;
  client_id: string;
  client_secret: string;
  scopes: string;
  auto_provision: number;
  default_group_id: string | null;
  enabled: number;
  created_at: string;
}

export interface DatabaseAdapter {
  readonly engine: 'sqlite' | 'mariadb';
  queryAll<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  execute(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  close(): Promise<void>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const LEGACY_SQLITE_PATH = path.join(DATA_DIR, 'onenode.db');
const SQLITE_PATH = path.join(DATA_DIR, 'inkfolio.db');
const CONFIG_KEY_PATH = path.join(DATA_DIR, '.config-key');
const CONFIG_SECRET_PREFIX_V1 = 'enc:v1:';
const CONFIG_SECRET_PREFIX_V2 = 'enc:v2:';

function getEnvDerivedConfigKey(): Buffer | null {
  const seed = (process.env.STORAGE_ENCRYPTION_KEY || process.env.SESSION_SECRET || '').trim();
  if (!seed) return null;
  return crypto.createHash('sha256').update(`inkfolio:config-secret:v2:${seed}`, 'utf8').digest();
}

function readExistingLocalConfigKey(): Buffer | null {
  try {
    if (fs.existsSync(CONFIG_KEY_PATH)) {
      const raw = fs.readFileSync(CONFIG_KEY_PATH, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(raw)) {
        return Buffer.from(raw, 'hex');
      }
    }
  } catch {
    // Ignore read errors
  }
  return null;
}

function getOrCreateLocalConfigKey(): Buffer {
  const existing = readExistingLocalConfigKey();
  if (existing) return existing;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(CONFIG_KEY_PATH, `${key.toString('hex')}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(CONFIG_KEY_PATH, 0o600);
  } catch {
    // Best-effort permission hardening on platforms/filesystems that support POSIX modes
  }
  return key;
}

export function encryptConfigSecret(plain: string): string {
  if (!plain) return '';
  const envKey = getEnvDerivedConfigKey();
  const key = envKey ?? getOrCreateLocalConfigKey();
  const prefix = envKey ? CONFIG_SECRET_PREFIX_V2 : CONFIG_SECRET_PREFIX_V1;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${prefix}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptConfigSecret(encoded: string | undefined): string {
  if (!encoded) return '';
  let prefix = '';
  let key: Buffer | null = null;
  if (encoded.startsWith(CONFIG_SECRET_PREFIX_V2)) {
    prefix = CONFIG_SECRET_PREFIX_V2;
    key = getEnvDerivedConfigKey();
  } else if (encoded.startsWith(CONFIG_SECRET_PREFIX_V1)) {
    prefix = CONFIG_SECRET_PREFIX_V1;
    key = readExistingLocalConfigKey();
  } else {
    return '';
  }
  if (!key) return '';
  const parts = encoded.slice(prefix.length).split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const ciphertext = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

const SQLITE_SCHEMA = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  email TEXT,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  auth_provider TEXT NOT NULL DEFAULT 'local',
  sso_subject TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id),
  FOREIGN KEY (group_id) REFERENCES user_groups(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notebooks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#6B21A8',
  background_color TEXT,
  owner_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notebook_permissions (
  notebook_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  permission TEXT NOT NULL DEFAULT 'write',
  PRIMARY KEY (notebook_id, group_id),
  FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE,
  FOREIGN KEY (group_id) REFERENCES user_groups(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sections (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#1D4ED8',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT,
  FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY,
  section_id TEXT NOT NULL,
  title TEXT NOT NULL,
  paper_style TEXT NOT NULL DEFAULT 'ruled',
  background_color TEXT,
  ink_layer_z_index INTEGER,
  ink_layer_hidden INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_by TEXT,
  FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS page_blocks (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  x REAL NOT NULL DEFAULT 48,
  y REAL NOT NULL DEFAULT 120,
  width REAL NOT NULL DEFAULT 540,
  content TEXT NOT NULL DEFAULT '',
  block_type TEXT NOT NULL DEFAULT 'note',
  bg_color TEXT,
  bg_opacity REAL NOT NULL DEFAULT 90,
  locked INTEGER NOT NULL DEFAULT 0,
  z_index INTEGER NOT NULL DEFAULT 1,
  rotation REAL NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ink_strokes (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  tool TEXT NOT NULL DEFAULT 'pen',
  color TEXT NOT NULL DEFAULT '#111827',
  size REAL NOT NULL DEFAULT 3,
  opacity REAL NOT NULL DEFAULT 1,
  points_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sso_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider_type TEXT NOT NULL DEFAULT 'oidc',
  issuer_url TEXT NOT NULL DEFAULT '',
  jwks_uri TEXT NOT NULL DEFAULT '',
  authorization_url TEXT NOT NULL,
  token_url TEXT NOT NULL,
  user_info_url TEXT NOT NULL DEFAULT '',
  client_id TEXT NOT NULL,
  client_secret TEXT NOT NULL DEFAULT '',
  scopes TEXT NOT NULL DEFAULT 'openid profile email',
  auto_provision INTEGER NOT NULL DEFAULT 1,
  default_group_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notebook_user_permissions (
  notebook_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  permission TEXT NOT NULL DEFAULT 'read',
  PRIMARY KEY (notebook_id, user_id),
  FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS section_user_permissions (
  section_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  permission TEXT NOT NULL DEFAULT 'read',
  PRIMARY KEY (section_id, user_id),
  FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS page_user_permissions (
  page_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  permission TEXT NOT NULL DEFAULT 'read',
  PRIMARY KEY (page_id, user_id),
  FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS page_attachments (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'file',
  x REAL NOT NULL DEFAULT 64,
  y REAL NOT NULL DEFAULT 140,
  width REAL NOT NULL DEFAULT 360,
  height REAL NOT NULL DEFAULT 260,
  bg_color TEXT,
  bg_opacity REAL NOT NULL DEFAULT 95,
  locked INTEGER NOT NULL DEFAULT 0,
  z_index INTEGER NOT NULL DEFAULT 1,
  rotation REAL NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS share_links (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  permission TEXT NOT NULL DEFAULT 'read',
  password_hash TEXT,
  expires_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notebook_versions (
  id TEXT PRIMARY KEY,
  notebook_id TEXT NOT NULL,
  version_number INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  created_by TEXT,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  summary_json TEXT NOT NULL DEFAULT '{}',
  snapshot_json TEXT NOT NULL,
  FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_totp (
  user_id TEXT PRIMARY KEY,
  secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  last_used_step INTEGER,
  recovery_codes_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  enabled_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Passkey',
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  device_type TEXT NOT NULL DEFAULT 'singleDevice',
  backed_up INTEGER NOT NULL DEFAULT 0,
  transports_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sections_notebook ON sections(notebook_id);
CREATE INDEX IF NOT EXISTS idx_pages_section ON pages(section_id);
CREATE INDEX IF NOT EXISTS idx_blocks_page ON page_blocks(page_id);
CREATE INDEX IF NOT EXISTS idx_strokes_page ON ink_strokes(page_id);
CREATE INDEX IF NOT EXISTS idx_attachments_page ON page_attachments(page_id);
CREATE INDEX IF NOT EXISTS idx_share_links_target ON share_links(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_section_user_perms_user ON section_user_permissions(user_id);
CREATE INDEX IF NOT EXISTS idx_page_user_perms_user ON page_user_permissions(user_id);
CREATE INDEX IF NOT EXISTS idx_notebook_versions_nb ON notebook_versions(notebook_id, version_number);
CREATE INDEX IF NOT EXISTS idx_user_passkeys_user ON user_passkeys(user_id);
`;

const MARIADB_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(64) PRIMARY KEY,
    username VARCHAR(128) NOT NULL UNIQUE,
    display_name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NULL,
    password_hash TEXT NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'member',
    auth_provider VARCHAR(32) NOT NULL DEFAULT 'local',
    sso_subject VARCHAR(255) NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_at VARCHAR(64) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS user_groups (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(128) NOT NULL UNIQUE,
    description TEXT NOT NULL,
    created_at VARCHAR(64) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS group_members (
    group_id VARCHAR(64) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    PRIMARY KEY (group_id, user_id),
    CONSTRAINT fk_gm_group FOREIGN KEY (group_id) REFERENCES user_groups(id) ON DELETE CASCADE,
    CONSTRAINT fk_gm_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS notebooks (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    color VARCHAR(32) NOT NULL DEFAULT '#6B21A8',
    background_color VARCHAR(32) NULL,
    owner_id VARCHAR(64) NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    updated_at VARCHAR(64) NOT NULL,
    deleted_at VARCHAR(64) NULL,
    deleted_by VARCHAR(64) NULL,
    CONSTRAINT fk_nb_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS notebook_permissions (
    notebook_id VARCHAR(64) NOT NULL,
    group_id VARCHAR(64) NOT NULL,
    permission VARCHAR(32) NOT NULL DEFAULT 'write',
    PRIMARY KEY (notebook_id, group_id),
    CONSTRAINT fk_np_nb FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE,
    CONSTRAINT fk_np_grp FOREIGN KEY (group_id) REFERENCES user_groups(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS sections (
    id VARCHAR(64) PRIMARY KEY,
    notebook_id VARCHAR(64) NOT NULL,
    name VARCHAR(255) NOT NULL,
    color VARCHAR(32) NOT NULL DEFAULT '#1D4ED8',
    sort_order INT NOT NULL DEFAULT 0,
    created_at VARCHAR(64) NOT NULL,
    updated_at VARCHAR(64) NOT NULL,
    deleted_at VARCHAR(64) NULL,
    deleted_by VARCHAR(64) NULL,
    INDEX idx_sections_notebook (notebook_id),
    CONSTRAINT fk_sec_nb FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS pages (
    id VARCHAR(64) PRIMARY KEY,
    section_id VARCHAR(64) NOT NULL,
    title VARCHAR(255) NOT NULL,
    paper_style VARCHAR(32) NOT NULL DEFAULT 'ruled',
    background_color VARCHAR(32) NULL,
    ink_layer_z_index INT NULL,
    ink_layer_hidden TINYINT(1) NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    created_at VARCHAR(64) NOT NULL,
    updated_at VARCHAR(64) NOT NULL,
    deleted_at VARCHAR(64) NULL,
    deleted_by VARCHAR(64) NULL,
    INDEX idx_pages_section (section_id),
    CONSTRAINT fk_page_sec FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS page_blocks (
    id VARCHAR(64) PRIMARY KEY,
    page_id VARCHAR(64) NOT NULL,
    x DOUBLE NOT NULL DEFAULT 48,
    y DOUBLE NOT NULL DEFAULT 120,
    width DOUBLE NOT NULL DEFAULT 540,
    content LONGTEXT NOT NULL,
    block_type VARCHAR(32) NOT NULL DEFAULT 'note',
    bg_color VARCHAR(32) NULL,
    bg_opacity DOUBLE NOT NULL DEFAULT 90,
    locked TINYINT(1) NOT NULL DEFAULT 0,
    z_index INT NOT NULL DEFAULT 1,
    rotation DOUBLE NOT NULL DEFAULT 0,
    hidden TINYINT(1) NOT NULL DEFAULT 0,
    updated_at VARCHAR(64) NOT NULL,
    INDEX idx_blocks_page (page_id),
    CONSTRAINT fk_block_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS ink_strokes (
    id VARCHAR(64) PRIMARY KEY,
    page_id VARCHAR(64) NOT NULL,
    tool VARCHAR(32) NOT NULL DEFAULT 'pen',
    color VARCHAR(32) NOT NULL DEFAULT '#111827',
    size DOUBLE NOT NULL DEFAULT 3,
    opacity DOUBLE NOT NULL DEFAULT 1,
    points_json LONGTEXT NOT NULL,
    created_by VARCHAR(64) NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    INDEX idx_strokes_page (page_id),
    CONSTRAINT fk_stroke_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS sso_providers (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    provider_type VARCHAR(32) NOT NULL DEFAULT 'oidc',
    issuer_url VARCHAR(512) NOT NULL DEFAULT '',
    jwks_uri VARCHAR(512) NOT NULL DEFAULT '',
    authorization_url VARCHAR(512) NOT NULL,
    token_url VARCHAR(512) NOT NULL,
    user_info_url VARCHAR(512) NOT NULL DEFAULT '',
    client_id VARCHAR(255) NOT NULL,
    client_secret TEXT NOT NULL,
    scopes VARCHAR(255) NOT NULL DEFAULT 'openid profile email',
    auto_provision TINYINT(1) NOT NULL DEFAULT 1,
    default_group_id VARCHAR(64) NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    created_at VARCHAR(64) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS app_settings (
    setting_key VARCHAR(128) PRIMARY KEY,
    setting_value LONGTEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS notebook_user_permissions (
    notebook_id VARCHAR(64) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    permission VARCHAR(32) NOT NULL DEFAULT 'read',
    PRIMARY KEY (notebook_id, user_id),
    CONSTRAINT fk_nup_nb FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE,
    CONSTRAINT fk_nup_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS section_user_permissions (
    section_id VARCHAR(64) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    permission VARCHAR(32) NOT NULL DEFAULT 'read',
    PRIMARY KEY (section_id, user_id),
    INDEX idx_sup_user (user_id),
    CONSTRAINT fk_sup_sec FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_sup_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS page_user_permissions (
    page_id VARCHAR(64) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    permission VARCHAR(32) NOT NULL DEFAULT 'read',
    PRIMARY KEY (page_id, user_id),
    INDEX idx_pup_user (user_id),
    CONSTRAINT fk_pup_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
    CONSTRAINT fk_pup_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS page_attachments (
    id VARCHAR(64) PRIMARY KEY,
    page_id VARCHAR(64) NOT NULL,
    filename VARCHAR(512) NOT NULL,
    stored_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(255) NOT NULL,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    kind VARCHAR(32) NOT NULL DEFAULT 'file',
    x DOUBLE NOT NULL DEFAULT 64,
    y DOUBLE NOT NULL DEFAULT 140,
    width DOUBLE NOT NULL DEFAULT 360,
    height DOUBLE NOT NULL DEFAULT 260,
    bg_color VARCHAR(32) NULL,
    bg_opacity DOUBLE NOT NULL DEFAULT 95,
    locked TINYINT(1) NOT NULL DEFAULT 0,
    z_index INT NOT NULL DEFAULT 1,
    rotation DOUBLE NOT NULL DEFAULT 0,
    hidden TINYINT(1) NOT NULL DEFAULT 0,
    created_by VARCHAR(64) NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    INDEX idx_attachments_page (page_id),
    CONSTRAINT fk_att_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS share_links (
    id VARCHAR(64) PRIMARY KEY,
    token VARCHAR(128) NOT NULL UNIQUE,
    target_type VARCHAR(32) NOT NULL,
    target_id VARCHAR(64) NOT NULL,
    permission VARCHAR(32) NOT NULL DEFAULT 'read',
    password_hash TEXT NULL,
    expires_at VARCHAR(64) NULL,
    created_by VARCHAR(64) NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    INDEX idx_share_links_target (target_type, target_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS notebook_versions (
    id VARCHAR(64) PRIMARY KEY,
    notebook_id VARCHAR(64) NOT NULL,
    version_number INT NOT NULL,
    label VARCHAR(255) NOT NULL DEFAULT '',
    trigger_type VARCHAR(32) NOT NULL DEFAULT 'manual',
    created_by VARCHAR(64) NULL,
    created_by_name VARCHAR(255) NOT NULL DEFAULT '',
    created_at VARCHAR(64) NOT NULL,
    summary_json TEXT NOT NULL,
    snapshot_json LONGTEXT NOT NULL,
    INDEX idx_notebook_versions_nb (notebook_id, version_number),
    CONSTRAINT fk_nv_nb FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS user_totp (
    user_id VARCHAR(64) PRIMARY KEY,
    secret VARCHAR(255) NOT NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 0,
    last_used_step BIGINT NULL,
    recovery_codes_json TEXT NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    enabled_at VARCHAR(64) NULL,
    CONSTRAINT fk_ut_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS user_passkeys (
    id VARCHAR(255) PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL,
    name VARCHAR(128) NOT NULL DEFAULT 'Passkey',
    public_key TEXT NOT NULL,
    counter BIGINT NOT NULL DEFAULT 0,
    device_type VARCHAR(32) NOT NULL DEFAULT 'singleDevice',
    backed_up TINYINT(1) NOT NULL DEFAULT 0,
    transports_json TEXT NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    last_used_at VARCHAR(64) NULL,
    INDEX idx_user_passkeys_user (user_id),
    CONSTRAINT fk_up_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

class SqliteAdapter implements DatabaseAdapter {
  readonly engine = 'sqlite' as const;
  private db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    // Seamlessly preserve data from earlier installations if legacy SQLite file exists
    if (dbPath === SQLITE_PATH && !fs.existsSync(SQLITE_PATH) && fs.existsSync(LEGACY_SQLITE_PATH)) {
      fs.renameSync(LEGACY_SQLITE_PATH, SQLITE_PATH);
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(`${LEGACY_SQLITE_PATH}${suffix}`) && !fs.existsSync(`${SQLITE_PATH}${suffix}`)) {
          fs.renameSync(`${LEGACY_SQLITE_PATH}${suffix}`, `${SQLITE_PATH}${suffix}`);
        }
      }
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SQLITE_SCHEMA);
    this.ensureColumn('notebooks', 'background_color', 'TEXT');
    this.ensureColumn('notebooks', 'deleted_at', 'TEXT');
    this.ensureColumn('notebooks', 'deleted_by', 'TEXT');
    this.ensureColumn('sections', 'deleted_at', 'TEXT');
    this.ensureColumn('sections', 'deleted_by', 'TEXT');
    this.ensureColumn('pages', 'background_color', 'TEXT');
    this.ensureColumn('pages', 'ink_layer_z_index', 'INTEGER');
    this.ensureColumn('pages', 'ink_layer_hidden', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('pages', 'deleted_at', 'TEXT');
    this.ensureColumn('pages', 'deleted_by', 'TEXT');
    this.ensureColumn('page_blocks', 'bg_color', 'TEXT');
    this.ensureColumn('page_blocks', 'bg_opacity', 'REAL NOT NULL DEFAULT 90');
    this.ensureColumn('page_blocks', 'locked', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('page_blocks', 'z_index', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('page_blocks', 'rotation', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('page_blocks', 'hidden', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('page_attachments', 'bg_color', 'TEXT');
    this.ensureColumn('page_attachments', 'bg_opacity', 'REAL NOT NULL DEFAULT 95');
    this.ensureColumn('page_attachments', 'locked', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('page_attachments', 'z_index', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('page_attachments', 'rotation', 'REAL NOT NULL DEFAULT 0');
    this.ensureColumn('page_attachments', 'hidden', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('sso_providers', 'jwks_uri', "TEXT NOT NULL DEFAULT ''");
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const rows = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!rows.some((r) => r.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    const normalized = params.map((p) => (p === undefined ? null : p)) as (
      | string
      | number
      | bigint
      | Uint8Array
      | null
    )[];
    return stmt.all(...normalized) as T[];
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const stmt = this.db.prepare(sql);
    const normalized = params.map((p) => (p === undefined ? null : p)) as (
      | string
      | number
      | bigint
      | Uint8Array
      | null
    )[];
    const row = stmt.get(...normalized);
    return (row as T | undefined) ?? undefined;
  }

  async execute(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const stmt = this.db.prepare(sql);
    const normalized = params.map((p) => (p === undefined ? null : p)) as (
      | string
      | number
      | bigint
      | Uint8Array
      | null
    )[];
    const result = stmt.run(...normalized);
    return { changes: Number(result.changes ?? 0) };
  }

  async close(): Promise<void> {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Ignore checkpoint errors if database is already closing
    }
    this.db.close();
  }
}

class MariaDbAdapter implements DatabaseAdapter {
  readonly engine = 'mariadb' as const;
  private pool: mysql.Pool;

  constructor(creds: MariaDbCredentials) {
    this.pool = mysql.createPool({
      host: creds.host,
      port: creds.port,
      database: creds.database,
      user: creds.user,
      password: creds.password,
      ssl: creds.ssl ? { rejectUnauthorized: true } : undefined,
      waitForConnections: true,
      connectionLimit: 10,
      connectTimeout: 8000,
    });
  }

  async initSchema(): Promise<void> {
    const conn = await this.pool.getConnection();
    try {
      for (const stmt of MARIADB_SCHEMA_STATEMENTS) {
        await conn.execute(stmt);
      }
      const alterStatements = [
        'ALTER TABLE notebooks ADD COLUMN background_color VARCHAR(32) NULL',
        'ALTER TABLE notebooks ADD COLUMN deleted_at VARCHAR(64) NULL',
        'ALTER TABLE notebooks ADD COLUMN deleted_by VARCHAR(64) NULL',
        'ALTER TABLE sections ADD COLUMN deleted_at VARCHAR(64) NULL',
        'ALTER TABLE sections ADD COLUMN deleted_by VARCHAR(64) NULL',
        'ALTER TABLE pages ADD COLUMN background_color VARCHAR(32) NULL',
        'ALTER TABLE pages ADD COLUMN ink_layer_z_index INT NULL',
        'ALTER TABLE pages ADD COLUMN ink_layer_hidden TINYINT(1) NOT NULL DEFAULT 0',
        'ALTER TABLE pages ADD COLUMN deleted_at VARCHAR(64) NULL',
        'ALTER TABLE pages ADD COLUMN deleted_by VARCHAR(64) NULL',
        'ALTER TABLE page_blocks ADD COLUMN bg_color VARCHAR(32) NULL',
        'ALTER TABLE page_blocks ADD COLUMN bg_opacity DOUBLE NOT NULL DEFAULT 90',
        'ALTER TABLE page_blocks ADD COLUMN locked TINYINT(1) NOT NULL DEFAULT 0',
        'ALTER TABLE page_blocks ADD COLUMN z_index INT NOT NULL DEFAULT 1',
        'ALTER TABLE page_blocks ADD COLUMN rotation DOUBLE NOT NULL DEFAULT 0',
        'ALTER TABLE page_blocks ADD COLUMN hidden TINYINT(1) NOT NULL DEFAULT 0',
        'ALTER TABLE page_attachments ADD COLUMN bg_color VARCHAR(32) NULL',
        'ALTER TABLE page_attachments ADD COLUMN bg_opacity DOUBLE NOT NULL DEFAULT 95',
        'ALTER TABLE page_attachments ADD COLUMN locked TINYINT(1) NOT NULL DEFAULT 0',
        'ALTER TABLE page_attachments ADD COLUMN z_index INT NOT NULL DEFAULT 1',
        'ALTER TABLE page_attachments ADD COLUMN rotation DOUBLE NOT NULL DEFAULT 0',
        'ALTER TABLE page_attachments ADD COLUMN hidden TINYINT(1) NOT NULL DEFAULT 0',
        "ALTER TABLE sso_providers ADD COLUMN jwks_uri VARCHAR(512) NOT NULL DEFAULT ''",
      ];
      for (const alter of alterStatements) {
        try {
          await conn.execute(alter);
        } catch (err) {
          const code = (err as { code?: string }).code;
          if (code !== 'ER_DUP_FIELDNAME') {
            throw err;
          }
        }
      }
    } finally {
      conn.release();
    }
  }

  async queryAll<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const [rows] = await this.pool.execute(
      sql,
      params.map((p) => (p === undefined ? null : p)) as (string | number | boolean | null)[]
    );
    return rows as T[];
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const rows = await this.queryAll<T>(sql, params);
    return rows[0];
  }

  async execute(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const [res] = await this.pool.execute(
      sql,
      params.map((p) => (p === undefined ? null : p)) as (string | number | boolean | null)[]
    );
    const header = res as mysql.ResultSetHeader;
    return { changes: Number(header.affectedRows ?? 0) };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

let sqliteAdapter: SqliteAdapter | null = null;
let activeAdapter!: DatabaseAdapter;
let storageInitWarning: string | null = null;

function ensureSqliteAdapter(): SqliteAdapter {
  if (!sqliteAdapter) {
    sqliteAdapter = new SqliteAdapter(SQLITE_PATH);
  }
  return sqliteAdapter;
}

export type DbEngineEnvSetting = 'sqlite' | 'mariadb' | 'auto';

export function parseDbEngineEnv(): DbEngineEnvSetting {
  const raw = (process.env.DB_ENGINE || '').trim().toLowerCase();
  if (raw === 'sqlite') return 'sqlite';
  if (raw === 'mariadb' || raw === 'mysql') return 'mariadb';
  return 'auto';
}

export function getEnvMariaDbMeta(): Omit<MariaDbCredentials, 'password'> & {
  hasPassword: boolean;
  configuredViaEnv: boolean;
} {
  const host = (process.env.MARIADB_HOST || '').trim();
  const parsedPort = Number(process.env.MARIADB_PORT || 3306);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3306;
  const database = (process.env.MARIADB_DATABASE || '').trim();
  const user = (process.env.MARIADB_USER || '').trim();
  const hasPassword = Boolean(process.env.MARIADB_PASSWORD);
  const ssl = (process.env.MARIADB_SSL || '').trim().toLowerCase() === 'true';
  return {
    host,
    port,
    database,
    user,
    ssl,
    hasPassword,
    configuredViaEnv: Boolean(host && database && user && hasPassword),
  };
}

export function getEnvMariaDbCredentials(): MariaDbCredentials | null {
  const meta = getEnvMariaDbMeta();
  if (!meta.configuredViaEnv) return null;
  return {
    host: meta.host,
    port: meta.port,
    database: meta.database,
    user: meta.user,
    password: process.env.MARIADB_PASSWORD || '',
    ssl: meta.ssl,
  };
}

async function connectMariaDbWithRetry(
  creds: MariaDbCredentials,
  maxAttempts = 15
): Promise<MariaDbAdapter> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const adapter = new MariaDbAdapter(creds);
    try {
      await adapter.initSchema();
      return adapter;
    } catch (err) {
      lastError = err;
      await adapter.close().catch(() => {});
      if (attempt < maxAttempts) {
        const delayMs = Math.min(3000, attempt * 1000);
        console.warn(
          `MariaDB connection attempt ${attempt}/${maxAttempts} failed (${(err as Error).message}). Retrying in ${delayMs}ms...`
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function initializeDatabase(): Promise<void> {
  const configuredEngine = parseDbEngineEnv();
  const envCreds = getEnvMariaDbCredentials();

  const shouldUseMariaDb =
    configuredEngine === 'mariadb' || (configuredEngine === 'auto' && envCreds !== null);

  if (shouldUseMariaDb) {
    if (!envCreds) {
      throw new Error(
        'DB_ENGINE=mariadb ist gesetzt, aber die erforderlichen Umgebungsvariablen MARIADB_HOST, MARIADB_DATABASE, MARIADB_USER und MARIADB_PASSWORD sind nicht vollständig konfiguriert.'
      );
    }
    const adapter = await connectMariaDbWithRetry(envCreds, 15);
    activeAdapter = adapter;
    console.log(
      `Connected to MariaDB (${envCreds.host}:${envCreds.port}/${envCreds.database}) via ENV (DB_ENGINE=${configuredEngine}).`
    );
    await initializeStorageFromDb();
    return;
  }

  activeAdapter = ensureSqliteAdapter();
  console.log(`Connected to SQLite (${SQLITE_PATH}) via ENV (DB_ENGINE=${configuredEngine}).`);
  await initializeStorageFromDb();
}

export async function closeDatabase(): Promise<void> {
  if (activeAdapter && activeAdapter !== sqliteAdapter) {
    await activeAdapter.close().catch(() => {});
  }
  if (sqliteAdapter) {
    await sqliteAdapter.close().catch(() => {});
    sqliteAdapter = null;
  }
}

export function getDb(): DatabaseAdapter {
  return activeAdapter;
}

export function getSqliteDb(): DatabaseAdapter {
  return ensureSqliteAdapter();
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

// --- Users & Groups ---

export async function getUserCount(): Promise<number> {
  const row = await activeAdapter.queryOne<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM users');
  return Number(row?.cnt ?? 0);
}

export async function getAdminCount(): Promise<number> {
  const row = await activeAdapter.queryOne<{ cnt: number }>(
    "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND active = 1"
  );
  return Number(row?.cnt ?? 0);
}

export async function findUserByUsername(username: string): Promise<StoredUserRow | undefined> {
  return activeAdapter.queryOne<StoredUserRow>(
    'SELECT * FROM users WHERE LOWER(username) = LOWER(?)',
    [username.trim()]
  );
}

export async function findUserById(id: string): Promise<StoredUserRow | undefined> {
  return activeAdapter.queryOne<StoredUserRow>('SELECT * FROM users WHERE id = ?', [id]);
}

export async function findUserBySsoSubject(subject: string): Promise<StoredUserRow | undefined> {
  return activeAdapter.queryOne<StoredUserRow>('SELECT * FROM users WHERE sso_subject = ?', [subject]);
}

export async function toPublicUser(row: StoredUserRow): Promise<User> {
  if (row.auth_provider !== 'local') {
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      email: row.email,
      role: row.role,
      authProvider: row.auth_provider,
      ssoSubject: row.sso_subject,
      active: Boolean(row.active),
      createdAt: row.created_at,
      totpEnabled: false,
      passkeyCount: 0,
    };
  }
  const [totpRow, pkCountRow] = await Promise.all([
    activeAdapter.queryOne<{ enabled: number }>(
      'SELECT enabled FROM user_totp WHERE user_id = ?',
      [row.id]
    ),
    activeAdapter.queryOne<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM user_passkeys WHERE user_id = ?',
      [row.id]
    ),
  ]);
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email,
    role: row.role,
    authProvider: row.auth_provider,
    ssoSubject: row.sso_subject,
    active: Boolean(row.active),
    createdAt: row.created_at,
    totpEnabled: Boolean(totpRow?.enabled),
    passkeyCount: Number(pkCountRow?.cnt ?? 0),
  };
}

export async function listUsers(): Promise<User[]> {
  const rows = await activeAdapter.queryAll<StoredUserRow>(
    'SELECT * FROM users ORDER BY created_at ASC'
  );
  return Promise.all(rows.map((r) => toPublicUser(r)));
}

export async function createUser(input: {
  username: string;
  displayName?: string;
  email?: string | null;
  passwordHash: string | null;
  role: UserRole;
  authProvider?: 'local' | 'sso';
  ssoSubject?: string | null;
}): Promise<User> {
  const id = generateId('usr');
  const createdAt = nowIso();
  const displayName = (input.displayName || input.username).trim();
  await activeAdapter.execute(
    `INSERT INTO users (id, username, display_name, email, password_hash, role, auth_provider, sso_subject, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [
      id,
      input.username.trim(),
      displayName,
      input.email ?? null,
      input.passwordHash,
      input.role,
      input.authProvider ?? 'local',
      input.ssoSubject ?? null,
      createdAt,
    ]
  );
  const created = await findUserById(id);
  return toPublicUser(created!);
}

export async function updateUser(
  id: string,
  patch: {
    displayName?: string;
    email?: string | null;
    role?: UserRole;
    active?: boolean;
    passwordHash?: string;
  }
): Promise<User | undefined> {
  const existing = await findUserById(id);
  if (!existing) return undefined;

  await activeAdapter.execute(
    `UPDATE users
     SET display_name = ?, email = ?, role = ?, active = ?, password_hash = ?
     WHERE id = ?`,
    [
      patch.displayName !== undefined ? patch.displayName.trim() : existing.display_name,
      patch.email !== undefined ? patch.email : existing.email,
      patch.role !== undefined ? patch.role : existing.role,
      patch.active !== undefined ? (patch.active ? 1 : 0) : existing.active,
      patch.passwordHash !== undefined ? patch.passwordHash : existing.password_hash,
      id,
    ]
  );
  const updated = await findUserById(id);
  return updated ? toPublicUser(updated) : undefined;
}

export async function deleteUser(id: string): Promise<boolean> {
  const res = await activeAdapter.execute('DELETE FROM users WHERE id = ?', [id]);
  return res.changes > 0;
}

// --- Notebooks, Sections, Pages, Blocks, Strokes ---

export async function seedInitialNotebookForAdmin(adminId: string): Promise<void> {
  const existing = await activeAdapter.queryOne<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM notebooks');
  if (Number(existing?.cnt ?? 0) > 0) return;

  const now = nowIso();
  const nbId = generateId('nb');
  const sec1Id = generateId('sec');
  const sec2Id = generateId('sec');
  const page1Id = generateId('pg');
  const page2Id = generateId('pg');

  await activeAdapter.execute(
    'INSERT INTO notebooks (id, name, color, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [nbId, 'Mein Notizbuch', '#6B21A8', adminId, now, now]
  );

  await activeAdapter.execute(
    'INSERT INTO sections (id, notebook_id, name, color, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sec1Id, nbId, 'Schnelle Notizen', '#6B21A8', 0, now, now]
  );
  await activeAdapter.execute(
    'INSERT INTO sections (id, notebook_id, name, color, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sec2Id, nbId, 'Besprechungen & Skizzen', '#0F766E', 1, now, now]
  );

  await activeAdapter.execute(
    'INSERT INTO pages (id, section_id, title, paper_style, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [page1Id, sec1Id, 'Willkommen bei InkFolio', 'ruled', 0, now, now]
  );
  await activeAdapter.execute(
    'INSERT INTO pages (id, section_id, title, paper_style, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [page2Id, sec2Id, 'Architektur-Skizze & Ideen', 'grid', 0, now, now]
  );

  await activeAdapter.execute(
    'INSERT INTO page_blocks (id, page_id, x, y, width, content, block_type, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [
      generateId('blk'),
      page1Id,
      48,
      36,
      580,
      'Willkommen in deinem kollaborativen InkFolio-Notizbuch.\n\n• Klicke irgendwo auf die Seite im Text-Modus, um neue Text-, Markdown- oder Checklisten-Container anzulegen.\n• Wechsle in der Werkzeugleiste zu Stift, Füllfederhalter oder Textmarker, um direkt mit Maus, Finger, Apple Pencil oder Stylus zu schreiben.\n• Alle Änderungen werden in Echtzeit über WebSockets zwischen PC, iPad, iPhone und Android synchronisiert.\n• Benutzer, Gruppen, Berechtigungen, SSO und die optionale MariaDB-Migration verwaltest du jederzeit über das Admin-Menü.',
      'note',
      now,
    ]
  );

  await activeAdapter.execute(
    'INSERT INTO page_blocks (id, page_id, x, y, width, content, block_type, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [
      generateId('blk'),
      page1Id,
      48,
      290,
      420,
      '[x] Ersteinrichtung des Admin-Kontos abgeschlossen\n[ ] Erstes Teammitglied oder Gruppe im Admin-Bereich anlegen\n[ ] Handschrift-Modus auf Touchscreen oder Tablet testen\n[ ] Optional: SSO oder MariaDB-Migration konfigurieren',
      'checklist',
      now,
    ]
  );
}

function maxPermission(
  levels: (PermissionLevel | null | undefined)[]
): PermissionLevel | null {
  const valid = levels.filter((l): l is PermissionLevel => Boolean(l));
  if (valid.length === 0) return null;
  if (valid.includes('admin')) return 'admin';
  if (valid.includes('write')) return 'write';
  return 'read';
}

export async function getUserNotebookPermission(
  user: User,
  notebookId: string
): Promise<PermissionLevel | null> {
  const nb = await activeAdapter.queryOne<{ owner_id: string }>(
    'SELECT owner_id FROM notebooks WHERE id = ?',
    [notebookId]
  );
  if (!nb) return null;
  if (nb.owner_id === user.id) return 'admin';

  const directPerm = await activeAdapter.queryOne<{ permission: PermissionLevel }>(
    'SELECT permission FROM notebook_user_permissions WHERE notebook_id = ? AND user_id = ?',
    [notebookId, user.id]
  );

  return directPerm?.permission ?? null;
}

export async function getUserSectionPermission(
  user: User,
  sectionId: string
): Promise<PermissionLevel | null> {
  const sec = await activeAdapter.queryOne<{ notebook_id: string }>(
    'SELECT notebook_id FROM sections WHERE id = ?',
    [sectionId]
  );
  if (!sec) return null;

  const [nbPerm, directPerm] = await Promise.all([
    getUserNotebookPermission(user, sec.notebook_id),
    activeAdapter.queryOne<{ permission: PermissionLevel }>(
      'SELECT permission FROM section_user_permissions WHERE section_id = ? AND user_id = ?',
      [sectionId, user.id]
    ),
  ]);

  return maxPermission([nbPerm, directPerm?.permission]);
}

export async function getUserPagePermission(
  user: User,
  pageId: string
): Promise<PermissionLevel | null> {
  const row = await activeAdapter.queryOne<{ section_id: string; notebook_id: string }>(
    `SELECT p.section_id, s.notebook_id
     FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     WHERE p.id = ?`,
    [pageId]
  );
  if (!row) return null;

  const [secPerm, directPerm] = await Promise.all([
    getUserSectionPermission(user, row.section_id),
    activeAdapter.queryOne<{ permission: PermissionLevel }>(
      'SELECT permission FROM page_user_permissions WHERE page_id = ? AND user_id = ?',
      [pageId, user.id]
    ),
  ]);

  return maxPermission([secPerm, directPerm?.permission]);
}

export async function listNotebooksForUser(user: User): Promise<Notebook[]> {
  const rows = await activeAdapter.queryAll<{
    id: string;
    name: string;
    color: string;
    background_color?: string | null;
    owner_id: string;
    owner_display_name?: string | null;
    owner_username?: string | null;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT DISTINCT n.*, u.display_name AS owner_display_name, u.username AS owner_username
     FROM notebooks n
     LEFT JOIN users u ON u.id = n.owner_id
     LEFT JOIN notebook_user_permissions nup ON nup.notebook_id = n.id AND nup.user_id = ?
     LEFT JOIN sections s ON s.notebook_id = n.id AND s.deleted_at IS NULL
     LEFT JOIN section_user_permissions sup ON sup.section_id = s.id AND sup.user_id = ?
     LEFT JOIN pages p ON p.section_id = s.id AND p.deleted_at IS NULL
     LEFT JOIN page_user_permissions pup ON pup.page_id = p.id AND pup.user_id = ?
     WHERE n.deleted_at IS NULL
       AND (
         n.owner_id = ?
         OR nup.user_id IS NOT NULL
         OR sup.user_id IS NOT NULL
         OR pup.user_id IS NOT NULL
       )
     ORDER BY n.created_at ASC`,
    [user.id, user.id, user.id, user.id]
  );

  const [
    allUserShareCounts,
    allChildShareCounts,
    myDirectNbShareRows,
    myDirectSecShareRows,
    myDirectPageShareRows,
  ] = await Promise.all([
    activeAdapter.queryAll<{ notebook_id: string; cnt: number | string }>(
      'SELECT notebook_id, COUNT(*) AS cnt FROM notebook_user_permissions GROUP BY notebook_id'
    ),
    activeAdapter.queryAll<{ notebook_id: string; cnt: number | string }>(
      `SELECT notebook_id, COUNT(*) AS cnt FROM (
         SELECT s.notebook_id, sup.user_id
         FROM section_user_permissions sup
         INNER JOIN sections s ON s.id = sup.section_id
         WHERE s.deleted_at IS NULL
         UNION ALL
         SELECT s.notebook_id, pup.user_id
         FROM page_user_permissions pup
         INNER JOIN pages p ON p.id = pup.page_id
         INNER JOIN sections s ON s.id = p.section_id
         WHERE p.deleted_at IS NULL AND s.deleted_at IS NULL
       ) sub
       GROUP BY notebook_id`
    ),
    activeAdapter.queryAll<{ notebook_id: string; permission: PermissionLevel }>(
      'SELECT notebook_id, permission FROM notebook_user_permissions WHERE user_id = ?',
      [user.id]
    ),
    activeAdapter.queryAll<{ notebook_id: string; permission: PermissionLevel }>(
      `SELECT s.notebook_id, sup.permission
       FROM section_user_permissions sup
       INNER JOIN sections s ON s.id = sup.section_id
       WHERE sup.user_id = ? AND s.deleted_at IS NULL`,
      [user.id]
    ),
    activeAdapter.queryAll<{ notebook_id: string; permission: PermissionLevel }>(
      `SELECT s.notebook_id, pup.permission
       FROM page_user_permissions pup
       INNER JOIN pages p ON p.id = pup.page_id
       INNER JOIN sections s ON s.id = p.section_id
       WHERE pup.user_id = ? AND p.deleted_at IS NULL AND s.deleted_at IS NULL`,
      [user.id]
    ),
  ]);

  const userShareCountMap = new Map<string, number>();
  for (const row of allUserShareCounts) {
    userShareCountMap.set(row.notebook_id, Number(row.cnt ?? 0));
  }
  const childShareCountMap = new Map<string, number>();
  for (const row of allChildShareCounts) {
    childShareCountMap.set(row.notebook_id, Number(row.cnt ?? 0));
  }
  const myDirectNbPermMap = new Map<string, PermissionLevel>();
  for (const row of myDirectNbShareRows) {
    myDirectNbPermMap.set(row.notebook_id, row.permission);
  }
  const myDirectSecPermsMap = new Map<string, PermissionLevel[]>();
  for (const row of myDirectSecShareRows) {
    const arr = myDirectSecPermsMap.get(row.notebook_id) ?? [];
    arr.push(row.permission);
    myDirectSecPermsMap.set(row.notebook_id, arr);
  }
  const myDirectPagePermsMap = new Map<string, PermissionLevel[]>();
  for (const row of myDirectPageShareRows) {
    const arr = myDirectPagePermsMap.get(row.notebook_id) ?? [];
    arr.push(row.permission);
    myDirectPagePermsMap.set(row.notebook_id, arr);
  }

  return rows.map((r) => {
    const myDirectNbPerm = myDirectNbPermMap.get(r.id) ?? null;
    const mySecPerms = myDirectSecPermsMap.get(r.id) ?? [];
    const myPagePerms = myDirectPagePermsMap.get(r.id) ?? [];
    const isOwner = r.owner_id === user.id;
    const sharedUserCount = (userShareCountMap.get(r.id) ?? 0) + (childShareCountMap.get(r.id) ?? 0);

    const hasNbShare = myDirectNbPerm !== null;
    const hasSecShare = mySecPerms.length > 0;
    const hasPageShare = myPagePerms.length > 0;

    const isSharedWithMe = !isOwner;
    const isSharedByMe = isOwner && sharedUserCount > 0;

    let sharedScope: ShareTargetType | undefined;
    if (isSharedWithMe) {
      if (hasNbShare) sharedScope = 'notebook';
      else if (hasSecShare) sharedScope = 'section';
      else if (hasPageShare) sharedScope = 'page';
      else sharedScope = 'notebook';
    }

    let myPermission: PermissionLevel | null = null;
    if (isOwner) {
      myPermission = 'admin';
    } else if (hasNbShare) {
      myPermission = myDirectNbPerm;
    } else {
      // Partial access (section or page share): display highest effective permission on shared items
      myPermission = maxPermission([...mySecPerms, ...myPagePerms]);
    }

    const ownerName = r.owner_display_name?.trim() || r.owner_username || undefined;

    return {
      id: r.id,
      name: r.name,
      color: r.color,
      backgroundColor: r.background_color ?? null,
      ownerId: r.owner_id,
      ownerName,
      isSharedWithMe,
      isSharedByMe,
      sharedScope,
      sharedUserCount,
      myPermission,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

export async function createNotebook(ownerId: string, name: string, color: string): Promise<Notebook> {
  const id = generateId('nb');
  const now = nowIso();
  await activeAdapter.execute(
    'INSERT INTO notebooks (id, name, color, background_color, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, name.trim(), color, null, ownerId, now, now]
  );
  // Create a default section & page so new notebooks are immediately usable
  const sec = await createSection(id, 'Allgemein', color);
  await createPage(sec.id, 'Unbenannte Seite', 'ruled');
  await syncNotebookMetaToStorage(id).catch(() => {});
  return {
    id,
    name: name.trim(),
    color,
    backgroundColor: null,
    ownerId,
    isSharedWithMe: false,
    isSharedByMe: false,
    sharedUserCount: 0,
    myPermission: 'admin',
    createdAt: now,
    updatedAt: now,
  };
}

export async function updateNotebook(id: string, name: string, color?: string): Promise<void> {
  if (color) {
    await activeAdapter.execute(
      'UPDATE notebooks SET name = ?, color = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      [name.trim(), color, nowIso(), id]
    );
  } else {
    await activeAdapter.execute(
      'UPDATE notebooks SET name = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
      [name.trim(), nowIso(), id]
    );
  }
  await syncNotebookMetaToStorage(id).catch(() => {});
}

export async function applyNotebookBackgroundColor(
  notebookId: string,
  backgroundColor: string | null
): Promise<string[]> {
  const now = nowIso();
  await activeAdapter.execute(
    'UPDATE notebooks SET background_color = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
    [backgroundColor, now, notebookId]
  );
  const pageRows = await activeAdapter.queryAll<{ id: string }>(
    `SELECT p.id FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     WHERE s.notebook_id = ? AND s.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [notebookId]
  );
  for (const row of pageRows) {
    await activeAdapter.execute(
      'UPDATE pages SET background_color = ?, updated_at = ? WHERE id = ?',
      [backgroundColor, now, row.id]
    );
  }
  await syncNotebookMetaToStorage(notebookId).catch(() => {});
  for (const row of pageRows) {
    await syncPageToStorage(row.id).catch(() => {});
  }
  return pageRows.map((r) => r.id);
}

export async function softDeleteNotebook(id: string, deletedBy: string): Promise<boolean> {
  const res = await activeAdapter.execute(
    'UPDATE notebooks SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
    [nowIso(), deletedBy, nowIso(), id]
  );
  return res.changes > 0;
}

export async function deleteNotebook(id: string): Promise<void> {
  const [sectionRows, pageRows, versionRows] = await Promise.all([
    activeAdapter.queryAll<{ id: string }>('SELECT id FROM sections WHERE notebook_id = ?', [id]),
    activeAdapter.queryAll<{ id: string }>(
      `SELECT p.id FROM pages p
       INNER JOIN sections s ON s.id = p.section_id
       WHERE s.notebook_id = ?`,
      [id]
    ),
    activeAdapter.queryAll<{ snapshot_json: string }>(
      'SELECT snapshot_json FROM notebook_versions WHERE notebook_id = ?',
      [id]
    ),
  ]);
  const versionStoredNames = new Set<string>();
  for (const vr of versionRows) {
    for (const storedName of extractStoredNamesFromSnapshotJson(vr.snapshot_json)) {
      versionStoredNames.add(storedName);
    }
  }
  await cleanupAttachmentFilesForPageIds(
    pageRows.map((r) => r.id),
    { excludeNotebookId: id }
  );
  await activeAdapter.execute("DELETE FROM share_links WHERE target_type = 'notebook' AND target_id = ?", [id]);
  for (const s of sectionRows) {
    await activeAdapter.execute("DELETE FROM share_links WHERE target_type = 'section' AND target_id = ?", [s.id]);
  }
  for (const r of pageRows) {
    await activeAdapter.execute("DELETE FROM share_links WHERE target_type = 'page' AND target_id = ?", [r.id]);
  }
  await activeAdapter.execute('DELETE FROM notebooks WHERE id = ?', [id]);
  await cleanupUnreferencedStoredFiles(Array.from(versionStoredNames));
  await getActiveStorageProvider().deletePrefix(notebookPrefix(id)).catch(() => {});
}

export async function listSections(notebookId: string): Promise<Section[]> {
  const rows = await activeAdapter.queryAll<{
    id: string;
    notebook_id: string;
    name: string;
    color: string;
    sort_order: number;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT s.* FROM sections s
     INNER JOIN notebooks n ON n.id = s.notebook_id
     WHERE s.notebook_id = ? AND s.deleted_at IS NULL AND n.deleted_at IS NULL
     ORDER BY s.sort_order ASC, s.created_at ASC`,
    [notebookId]
  );
  return rows.map((r) => ({
    id: r.id,
    notebookId: r.notebook_id,
    name: r.name,
    color: r.color,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function listSectionsForUser(
  user: User,
  notebookId: string
): Promise<{ sections: Section[]; notebookPermission: PermissionLevel | null } | null> {
  const nb = await activeAdapter.queryOne<{
    id: string;
    owner_id: string;
    owner_display_name?: string | null;
    owner_username?: string | null;
  }>(
    `SELECT n.id, n.owner_id, u.display_name AS owner_display_name, u.username AS owner_username
     FROM notebooks n
     LEFT JOIN users u ON u.id = n.owner_id
     WHERE n.id = ? AND n.deleted_at IS NULL`,
    [notebookId]
  );
  if (!nb) return null;

  const [nbPerm, allSections, secShareCounts, mySecShares, myPageSharesBySection] = await Promise.all([
    getUserNotebookPermission(user, notebookId),
    listSections(notebookId),
    activeAdapter.queryAll<{ section_id: string; cnt: number | string }>(
      `SELECT sup.section_id, COUNT(*) AS cnt
       FROM section_user_permissions sup
       INNER JOIN sections s ON s.id = sup.section_id
       WHERE s.notebook_id = ? AND s.deleted_at IS NULL
       GROUP BY sup.section_id`,
      [notebookId]
    ),
    activeAdapter.queryAll<{ section_id: string; permission: PermissionLevel }>(
      `SELECT sup.section_id, sup.permission
       FROM section_user_permissions sup
       INNER JOIN sections s ON s.id = sup.section_id
       WHERE s.notebook_id = ? AND s.deleted_at IS NULL AND sup.user_id = ?`,
      [notebookId, user.id]
    ),
    activeAdapter.queryAll<{ section_id: string; permission: PermissionLevel }>(
      `SELECT p.section_id, pup.permission
       FROM page_user_permissions pup
       INNER JOIN pages p ON p.id = pup.page_id
       INNER JOIN sections s ON s.id = p.section_id
       WHERE s.notebook_id = ? AND p.deleted_at IS NULL AND s.deleted_at IS NULL AND pup.user_id = ?`,
      [notebookId, user.id]
    ),
  ]);

  const secShareCountMap = new Map<string, number>();
  for (const row of secShareCounts) {
    secShareCountMap.set(row.section_id, Number(row.cnt ?? 0));
  }
  const mySecPermMap = new Map<string, PermissionLevel>();
  for (const row of mySecShares) {
    mySecPermMap.set(row.section_id, row.permission);
  }
  const pageSharedSectionIds = new Set<string>(myPageSharesBySection.map((r) => r.section_id));

  const isOwner = nb.owner_id === user.id;
  const ownerName = nb.owner_display_name?.trim() || nb.owner_username || undefined;

  const visibleSections = allSections
    .filter((sec) => nbPerm !== null || mySecPermMap.has(sec.id) || pageSharedSectionIds.has(sec.id))
    .map((sec) => {
      const directSecPerm = mySecPermMap.get(sec.id) ?? null;
      const effectiveSecPerm = maxPermission([nbPerm, directSecPerm]);
      const sharedUserCount = secShareCountMap.get(sec.id) ?? 0;
      const isSharedWithMe = !isOwner;
      let sharedScope: 'notebook' | 'section' | 'page' | undefined;
      if (!isOwner && nbPerm !== null) {
        sharedScope = directSecPerm ? 'section' : 'notebook';
      } else if (directSecPerm) {
        sharedScope = 'section';
      } else if (pageSharedSectionIds.has(sec.id)) {
        sharedScope = 'page';
      }

      return {
        ...sec,
        isSharedWithMe,
        isSharedByMe: isOwner && sharedUserCount > 0,
        sharedUserCount,
        sharedScope,
        ownerName,
        myPermission: effectiveSecPerm,
      };
    });

  if (nbPerm === null && visibleSections.length === 0) {
    return null;
  }

  return {
    sections: visibleSections,
    notebookPermission: nbPerm,
  };
}

export async function getSectionById(sectionId: string): Promise<Section | undefined> {
  const r = await activeAdapter.queryOne<{
    id: string;
    notebook_id: string;
    name: string;
    color: string;
    sort_order: number;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT s.* FROM sections s
     INNER JOIN notebooks n ON n.id = s.notebook_id
     WHERE s.id = ? AND s.deleted_at IS NULL AND n.deleted_at IS NULL`,
    [sectionId]
  );
  if (!r) return undefined;
  return {
    id: r.id,
    notebookId: r.notebook_id,
    name: r.name,
    color: r.color,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function createSection(notebookId: string, name: string, color: string): Promise<Section> {
  const id = generateId('sec');
  const now = nowIso();
  const maxRow = await activeAdapter.queryOne<{ m: number }>(
    'SELECT COALESCE(MAX(sort_order), -1) AS m FROM sections WHERE notebook_id = ? AND deleted_at IS NULL',
    [notebookId]
  );
  const sortOrder = Number(maxRow?.m ?? -1) + 1;
  await activeAdapter.execute(
    'INSERT INTO sections (id, notebook_id, name, color, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, notebookId, name.trim(), color, sortOrder, now, now]
  );
  await syncSectionMetaToStorage(id).catch(() => {});
  return { id, notebookId, name: name.trim(), color, sortOrder, createdAt: now, updatedAt: now };
}

export async function updateSection(id: string, name: string, color: string): Promise<void> {
  await activeAdapter.execute(
    'UPDATE sections SET name = ?, color = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
    [name.trim(), color, nowIso(), id]
  );
  await syncSectionMetaToStorage(id).catch(() => {});
}

export async function softDeleteSection(id: string, deletedBy: string): Promise<boolean> {
  const res = await activeAdapter.execute(
    'UPDATE sections SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
    [nowIso(), deletedBy, nowIso(), id]
  );
  return res.changes > 0;
}

export async function deleteSection(id: string): Promise<void> {
  const secRow = await activeAdapter.queryOne<{ notebook_id: string }>(
    'SELECT notebook_id FROM sections WHERE id = ?',
    [id]
  );
  const pageRows = await activeAdapter.queryAll<{ id: string }>(
    'SELECT id FROM pages WHERE section_id = ?',
    [id]
  );
  await cleanupAttachmentFilesForPageIds(pageRows.map((r) => r.id));
  await activeAdapter.execute("DELETE FROM share_links WHERE target_type = 'section' AND target_id = ?", [id]);
  for (const r of pageRows) {
    await activeAdapter.execute("DELETE FROM share_links WHERE target_type = 'page' AND target_id = ?", [r.id]);
  }
  await activeAdapter.execute('DELETE FROM sections WHERE id = ?', [id]);
  if (secRow?.notebook_id) {
    // Only remove section metadata/pages if no attachments are protected by versions
    for (const p of pageRows) {
      await deletePageFolderFilesPreservingVersionedAttachments(secRow.notebook_id, id, p.id).catch(() => {});
    }
    await getActiveStorageProvider().deleteObject(sectionMetaKey(secRow.notebook_id, id)).catch(() => {});
  }
}

export async function listPages(sectionId: string): Promise<NotePage[]> {
  const rows = await activeAdapter.queryAll<{
    id: string;
    section_id: string;
    title: string;
    paper_style: PaperStyle;
    background_color?: string | null;
    ink_layer_z_index?: number | null;
    ink_layer_hidden?: number | boolean | null;
    sort_order: number;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT p.* FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     INNER JOIN notebooks n ON n.id = s.notebook_id
     WHERE p.section_id = ? AND p.deleted_at IS NULL AND s.deleted_at IS NULL AND n.deleted_at IS NULL
     ORDER BY p.sort_order ASC, p.created_at ASC`,
    [sectionId]
  );
  return rows.map((r) => ({
    id: r.id,
    sectionId: r.section_id,
    title: r.title,
    paperStyle: r.paper_style,
    backgroundColor: r.background_color ?? null,
    inkLayerZIndex:
      r.ink_layer_z_index !== undefined &&
      r.ink_layer_z_index !== null &&
      Number.isFinite(Number(r.ink_layer_z_index))
        ? Math.max(1, Math.round(Number(r.ink_layer_z_index)))
        : null,
    inkLayerHidden: Boolean(r.ink_layer_hidden),
    sortOrder: r.sort_order,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function listPagesForUser(
  user: User,
  sectionId: string
): Promise<{ pages: NotePage[]; sectionPermission: PermissionLevel | null } | null> {
  const sec = await activeAdapter.queryOne<{
    id: string;
    notebook_id: string;
    owner_id: string;
    owner_display_name?: string | null;
    owner_username?: string | null;
  }>(
    `SELECT s.id, s.notebook_id, n.owner_id, u.display_name AS owner_display_name, u.username AS owner_username
     FROM sections s
     INNER JOIN notebooks n ON n.id = s.notebook_id
     LEFT JOIN users u ON u.id = n.owner_id
     WHERE s.id = ? AND s.deleted_at IS NULL AND n.deleted_at IS NULL`,
    [sectionId]
  );
  if (!sec) return null;

  const [nbPerm, secPerm, allPages, pageShareCounts, myPageShares] = await Promise.all([
    getUserNotebookPermission(user, sec.notebook_id),
    getUserSectionPermission(user, sectionId),
    listPages(sectionId),
    activeAdapter.queryAll<{ page_id: string; cnt: number | string }>(
      `SELECT pup.page_id, COUNT(*) AS cnt
       FROM page_user_permissions pup
       INNER JOIN pages p ON p.id = pup.page_id
       WHERE p.section_id = ? AND p.deleted_at IS NULL
       GROUP BY pup.page_id`,
      [sectionId]
    ),
    activeAdapter.queryAll<{ page_id: string; permission: PermissionLevel }>(
      `SELECT pup.page_id, pup.permission
       FROM page_user_permissions pup
       INNER JOIN pages p ON p.id = pup.page_id
       WHERE p.section_id = ? AND p.deleted_at IS NULL AND pup.user_id = ?`,
      [sectionId, user.id]
    ),
  ]);

  const pageShareCountMap = new Map<string, number>();
  for (const row of pageShareCounts) {
    pageShareCountMap.set(row.page_id, Number(row.cnt ?? 0));
  }
  const myPagePermMap = new Map<string, PermissionLevel>();
  for (const row of myPageShares) {
    myPagePermMap.set(row.page_id, row.permission);
  }

  const isOwner = sec.owner_id === user.id;
  const ownerName = sec.owner_display_name?.trim() || sec.owner_username || undefined;

  const visiblePages = allPages
    .filter((pg) => secPerm !== null || myPagePermMap.has(pg.id))
    .map((pg) => {
      const directPagePerm = myPagePermMap.get(pg.id) ?? null;
      const effectivePagePerm = maxPermission([secPerm, directPagePerm]);
      const sharedUserCount = pageShareCountMap.get(pg.id) ?? 0;
      const isSharedWithMe = !isOwner;
      let sharedScope: 'notebook' | 'section' | 'page' | undefined;
      if (!isOwner) {
        if (directPagePerm && secPerm === null) sharedScope = 'page';
        else if (secPerm !== null && nbPerm === null) sharedScope = 'section';
        else if (nbPerm !== null) sharedScope = 'notebook';
      }

      return {
        ...pg,
        isSharedWithMe,
        isSharedByMe: isOwner && sharedUserCount > 0,
        sharedUserCount,
        sharedScope,
        ownerName,
        myPermission: effectivePagePerm,
      };
    });

  if (secPerm === null && visiblePages.length === 0) {
    return null;
  }

  return {
    pages: visiblePages,
    sectionPermission: secPerm,
  };
}

export async function getPageById(pageId: string): Promise<(NotePage & { notebookId: string }) | undefined> {
  const r = await activeAdapter.queryOne<{
    id: string;
    section_id: string;
    notebook_id: string;
    title: string;
    paper_style: PaperStyle;
    background_color?: string | null;
    ink_layer_z_index?: number | null;
    ink_layer_hidden?: number | boolean | null;
    sort_order: number;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT p.*, s.notebook_id FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     INNER JOIN notebooks n ON n.id = s.notebook_id
     WHERE p.id = ? AND p.deleted_at IS NULL AND s.deleted_at IS NULL AND n.deleted_at IS NULL`,
    [pageId]
  );
  if (!r) return undefined;
  return {
    id: r.id,
    sectionId: r.section_id,
    notebookId: r.notebook_id,
    title: r.title,
    paperStyle: r.paper_style,
    backgroundColor: r.background_color ?? null,
    inkLayerZIndex:
      r.ink_layer_z_index !== undefined &&
      r.ink_layer_z_index !== null &&
      Number.isFinite(Number(r.ink_layer_z_index))
        ? Math.max(1, Math.round(Number(r.ink_layer_z_index)))
        : null,
    inkLayerHidden: Boolean(r.ink_layer_hidden),
    sortOrder: r.sort_order,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function createPage(
  sectionId: string,
  title: string,
  paperStyle: PaperStyle = 'ruled'
): Promise<NotePage> {
  const id = generateId('pg');
  const now = nowIso();
  const maxRow = await activeAdapter.queryOne<{ m: number }>(
    'SELECT COALESCE(MAX(sort_order), -1) AS m FROM pages WHERE section_id = ? AND deleted_at IS NULL',
    [sectionId]
  );
  const nbRow = await activeAdapter.queryOne<{ background_color: string | null }>(
    `SELECT n.background_color FROM notebooks n
     INNER JOIN sections s ON s.notebook_id = n.id
     WHERE s.id = ?`,
    [sectionId]
  );
  const backgroundColor = nbRow?.background_color ?? null;
  const sortOrder = Number(maxRow?.m ?? -1) + 1;
  await activeAdapter.execute(
    'INSERT INTO pages (id, section_id, title, paper_style, background_color, ink_layer_z_index, ink_layer_hidden, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?, ?)',
    [id, sectionId, title.trim() || 'Unbenannte Seite', paperStyle, backgroundColor, sortOrder, now, now]
  );
  await syncPageToStorage(id).catch(() => {});
  return {
    id,
    sectionId,
    title: title.trim() || 'Unbenannte Seite',
    paperStyle,
    backgroundColor,
    inkLayerZIndex: null,
    inkLayerHidden: false,
    sortOrder,
    createdAt: now,
    updatedAt: now,
  };
}

export async function updatePage(
  id: string,
  patch: {
    title?: string;
    paperStyle?: PaperStyle;
    backgroundColor?: string | null;
    inkLayerZIndex?: number | null;
    inkLayerHidden?: boolean;
  }
): Promise<NotePage | undefined> {
  const existing = await getPageById(id);
  if (!existing) return undefined;
  const now = nowIso();
  const title = patch.title !== undefined ? patch.title : existing.title;
  const paperStyle = patch.paperStyle !== undefined ? patch.paperStyle : existing.paperStyle;
  const backgroundColor =
    patch.backgroundColor !== undefined ? patch.backgroundColor : (existing.backgroundColor ?? null);
  const inkLayerZIndex =
    patch.inkLayerZIndex !== undefined
      ? patch.inkLayerZIndex === null
        ? null
        : Math.max(1, Math.min(10000, Math.round(patch.inkLayerZIndex)))
      : (existing.inkLayerZIndex ?? null);
  const inkLayerHidden =
    patch.inkLayerHidden !== undefined ? Boolean(patch.inkLayerHidden) : Boolean(existing.inkLayerHidden);
  await activeAdapter.execute(
    'UPDATE pages SET title = ?, paper_style = ?, background_color = ?, ink_layer_z_index = ?, ink_layer_hidden = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
    [title, paperStyle, backgroundColor, inkLayerZIndex, inkLayerHidden ? 1 : 0, now, id]
  );
  await syncPageToStorage(id).catch(() => {});
  return {
    ...existing,
    title,
    paperStyle,
    backgroundColor,
    inkLayerZIndex,
    inkLayerHidden,
    updatedAt: now,
  };
}

export async function softDeletePage(id: string, deletedBy: string): Promise<boolean> {
  const res = await activeAdapter.execute(
    'UPDATE pages SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
    [nowIso(), deletedBy, nowIso(), id]
  );
  return res.changes > 0;
}

export async function deletePage(id: string): Promise<void> {
  const loc = await getPageStorageLocation(id);
  await cleanupAttachmentFilesForPageIds([id]);
  await activeAdapter.execute("DELETE FROM share_links WHERE target_type = 'page' AND target_id = ?", [id]);
  await activeAdapter.execute('DELETE FROM pages WHERE id = ?', [id]);
  if (loc) {
    await deletePageFolderFilesPreservingVersionedAttachments(loc.notebookId, loc.sectionId, id).catch(() => {});
  }
}

function normalizeRotationValue(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  let d = ((num % 360) + 360) % 360;
  if (d > 180) d -= 360;
  let rounded = Math.round(d * 10) / 10;
  if (rounded <= -180) rounded = 180;
  if (rounded === 0) rounded = 0;
  return rounded;
}

async function listPageBlocksFromDb(pageId: string): Promise<TextBlock[]> {
  const rows = await activeAdapter.queryAll<{
    id: string;
    page_id: string;
    x: number;
    y: number;
    width: number;
    content: string;
    block_type: TextBlock['blockType'];
    bg_color?: string | null;
    bg_opacity?: number | null;
    locked?: number | boolean | null;
    z_index?: number | null;
    rotation?: number | null;
    hidden?: number | boolean | null;
    updated_at: string;
  }>('SELECT * FROM page_blocks WHERE page_id = ? ORDER BY z_index ASC, y ASC, x ASC', [pageId]);
  return rows.map((r) => ({
    id: r.id,
    pageId: r.page_id,
    x: Number(r.x),
    y: Number(r.y),
    width: Number(r.width),
    content: r.content,
    blockType: r.block_type,
    bgColor: r.bg_color ?? null,
    bgOpacity:
      r.bg_opacity !== undefined && r.bg_opacity !== null
        ? Number(r.bg_opacity)
        : r.block_type === 'code'
          ? 100
          : 90,
    locked: Boolean(r.locked),
    zIndex:
      r.z_index !== undefined && r.z_index !== null && Number.isFinite(Number(r.z_index))
        ? Math.max(1, Math.round(Number(r.z_index)))
        : 1,
    rotation:
      r.rotation !== undefined && r.rotation !== null ? normalizeRotationValue(r.rotation) : 0,
    hidden: Boolean(r.hidden),
    updatedAt: r.updated_at,
  }));
}

export async function listPageBlocks(pageId: string): Promise<TextBlock[]> {
  const loc = await getPageStorageLocation(pageId);
  if (loc) {
    try {
      const buf = await getActiveStorageProvider().getObject(
        pageBlocksKey(loc.notebookId, loc.sectionId, pageId)
      );
      if (buf) {
        const parsed = JSON.parse(buf.toString('utf8')) as unknown;
        if (Array.isArray(parsed)) {
          return parsed as TextBlock[];
        }
      }
    } catch {
      // Fallback transparently to DB index if storage read failed
    }
  }
  const fromDb = await listPageBlocksFromDb(pageId);
  if (loc) {
    void syncPageToStorage(pageId).catch(() => {});
  }
  return fromDb;
}

export async function getNextPageZIndex(pageId: string): Promise<number> {
  const blockMax = await activeAdapter.queryOne<{ max_z: number | null }>(
    'SELECT MAX(z_index) AS max_z FROM page_blocks WHERE page_id = ?',
    [pageId]
  );
  const attMax = await activeAdapter.queryOne<{ max_z: number | null }>(
    'SELECT MAX(z_index) AS max_z FROM page_attachments WHERE page_id = ?',
    [pageId]
  );
  const maxZ = Math.max(Number(blockMax?.max_z ?? 0), Number(attMax?.max_z ?? 0));
  return Math.max(1, Math.min(10000, Math.round(maxZ) + 1));
}

export async function upsertPageBlock(block: TextBlock): Promise<TextBlock> {
  const updatedAt = nowIso();
  const bgColor = block.bgColor ?? null;
  const bgOpacity =
    typeof block.bgOpacity === 'number' && Number.isFinite(block.bgOpacity)
      ? Math.max(0, Math.min(100, Math.round(block.bgOpacity)))
      : block.blockType === 'code'
        ? 100
        : 90;
  const locked = Boolean(block.locked);
  const existing = await activeAdapter.queryOne<{
    id: string;
    z_index?: number | null;
    rotation?: number | null;
    hidden?: number | boolean | null;
  }>('SELECT id, z_index, rotation, hidden FROM page_blocks WHERE id = ?', [block.id]);
  const zIndex =
    typeof block.zIndex === 'number' && Number.isFinite(block.zIndex)
      ? Math.max(1, Math.min(10000, Math.round(block.zIndex)))
      : existing && existing.z_index !== undefined && existing.z_index !== null
        ? Math.max(1, Math.round(Number(existing.z_index)))
        : await getNextPageZIndex(block.pageId);
  const rotation =
    typeof block.rotation === 'number' && Number.isFinite(block.rotation)
      ? normalizeRotationValue(block.rotation)
      : existing && existing.rotation !== undefined && existing.rotation !== null
        ? normalizeRotationValue(existing.rotation)
        : 0;
  const hidden =
    block.hidden !== undefined
      ? Boolean(block.hidden)
      : existing
        ? Boolean(existing.hidden)
        : false;
  if (existing) {
    await activeAdapter.execute(
      'UPDATE page_blocks SET x = ?, y = ?, width = ?, content = ?, block_type = ?, bg_color = ?, bg_opacity = ?, locked = ?, z_index = ?, rotation = ?, hidden = ?, updated_at = ? WHERE id = ? AND page_id = ?',
      [
        block.x,
        block.y,
        block.width,
        block.content,
        block.blockType,
        bgColor,
        bgOpacity,
        locked ? 1 : 0,
        zIndex,
        rotation,
        hidden ? 1 : 0,
        updatedAt,
        block.id,
        block.pageId,
      ]
    );
  } else {
    await activeAdapter.execute(
      'INSERT INTO page_blocks (id, page_id, x, y, width, content, block_type, bg_color, bg_opacity, locked, z_index, rotation, hidden, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        block.id,
        block.pageId,
        block.x,
        block.y,
        block.width,
        block.content,
        block.blockType,
        bgColor,
        bgOpacity,
        locked ? 1 : 0,
        zIndex,
        rotation,
        hidden ? 1 : 0,
        updatedAt,
      ]
    );
  }
  await activeAdapter.execute('UPDATE pages SET updated_at = ? WHERE id = ?', [updatedAt, block.pageId]);
  await syncPageBlocksToStorage(block.pageId).catch(() => {});
  return { ...block, bgColor, bgOpacity, locked, zIndex, rotation, hidden, updatedAt };
}

export async function deletePageBlock(pageId: string, blockId: string): Promise<void> {
  await activeAdapter.execute('DELETE FROM page_blocks WHERE id = ? AND page_id = ?', [blockId, pageId]);
  await activeAdapter.execute('UPDATE pages SET updated_at = ? WHERE id = ?', [nowIso(), pageId]);
  await syncPageBlocksToStorage(pageId).catch(() => {});
}

async function listPageStrokesFromDb(pageId: string): Promise<InkStroke[]> {
  const rows = await activeAdapter.queryAll<{
    id: string;
    page_id: string;
    tool: InkStroke['tool'];
    color: string;
    size: number;
    opacity: number;
    points_json: string;
    created_by: string;
    created_at: string;
  }>('SELECT * FROM ink_strokes WHERE page_id = ? ORDER BY created_at ASC', [pageId]);
  return rows.map((r) => ({
    id: r.id,
    pageId: r.page_id,
    tool: r.tool,
    color: r.color,
    size: Number(r.size),
    opacity: Number(r.opacity),
    points: JSON.parse(r.points_json),
    createdBy: r.created_by,
    createdAt: r.created_at,
  }));
}

export async function listPageStrokes(pageId: string): Promise<InkStroke[]> {
  const loc = await getPageStorageLocation(pageId);
  if (loc) {
    try {
      const buf = await getActiveStorageProvider().getObject(
        pageStrokesKey(loc.notebookId, loc.sectionId, pageId)
      );
      if (buf) {
        const parsed = JSON.parse(buf.toString('utf8')) as unknown;
        if (Array.isArray(parsed)) {
          return parsed as InkStroke[];
        }
      }
    } catch {
      // Fallback transparently to DB index if storage read failed
    }
  }
  const fromDb = await listPageStrokesFromDb(pageId);
  if (loc) {
    void syncPageStrokesToStorage(pageId).catch(() => {});
  }
  return fromDb;
}

export async function saveStroke(stroke: InkStroke): Promise<InkStroke> {
  const existing = await activeAdapter.queryOne<{ id: string }>(
    'SELECT id FROM ink_strokes WHERE id = ?',
    [stroke.id]
  );
  const pointsJson = JSON.stringify(stroke.points);
  if (existing) {
    await activeAdapter.execute(
      'UPDATE ink_strokes SET tool = ?, color = ?, size = ?, opacity = ?, points_json = ? WHERE id = ? AND page_id = ?',
      [stroke.tool, stroke.color, stroke.size, stroke.opacity, pointsJson, stroke.id, stroke.pageId]
    );
  } else {
    await activeAdapter.execute(
      'INSERT INTO ink_strokes (id, page_id, tool, color, size, opacity, points_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        stroke.id,
        stroke.pageId,
        stroke.tool,
        stroke.color,
        stroke.size,
        stroke.opacity,
        pointsJson,
        stroke.createdBy,
        stroke.createdAt || nowIso(),
      ]
    );
  }
  await activeAdapter.execute('UPDATE pages SET updated_at = ? WHERE id = ?', [nowIso(), stroke.pageId]);
  await syncPageStrokesToStorage(stroke.pageId).catch(() => {});
  return stroke;
}

export async function deleteStrokes(pageId: string, strokeIds: string[]): Promise<void> {
  for (const id of strokeIds) {
    await activeAdapter.execute('DELETE FROM ink_strokes WHERE id = ? AND page_id = ?', [id, pageId]);
  }
  await activeAdapter.execute('UPDATE pages SET updated_at = ? WHERE id = ?', [nowIso(), pageId]);
  await syncPageStrokesToStorage(pageId).catch(() => {});
}

export async function clearPageStrokes(pageId: string): Promise<void> {
  await activeAdapter.execute('DELETE FROM ink_strokes WHERE page_id = ?', [pageId]);
  await activeAdapter.execute('UPDATE pages SET updated_at = ? WHERE id = ?', [nowIso(), pageId]);
  await syncPageStrokesToStorage(pageId).catch(() => {});
}

export async function searchAccessiblePages(
  user: User,
  query: string
): Promise<{ pageId: string; title: string; sectionId: string; sectionName: string; notebookId: string; notebookName: string; snippet: string }[]> {
  const q = `%${query.trim().toLowerCase()}%`;

  const [notebooks, mySecShares, myPageShares] = await Promise.all([
    listNotebooksForUser(user),
    activeAdapter.queryAll<{ section_id: string }>(
      'SELECT section_id FROM section_user_permissions WHERE user_id = ?',
      [user.id]
    ),
    activeAdapter.queryAll<{ page_id: string }>(
      'SELECT page_id FROM page_user_permissions WHERE user_id = ?',
      [user.id]
    ),
  ]);

  const fullAccessNbIds = new Set(
    notebooks
      .filter((n) => n.ownerId === user.id || n.sharedScope === 'notebook')
      .map((n) => n.id)
  );
  const sharedSecIds = new Set(mySecShares.map((s) => s.section_id));
  const sharedPageIds = new Set(myPageShares.map((p) => p.page_id));

  if (fullAccessNbIds.size === 0 && sharedSecIds.size === 0 && sharedPageIds.size === 0) {
    return [];
  }

  const rows = await activeAdapter.queryAll<{
    page_id: string;
    title: string;
    section_id: string;
    section_name: string;
    notebook_id: string;
    notebook_name: string;
    block_content: string | null;
  }>(
    `SELECT p.id AS page_id, p.title, s.id AS section_id, s.name AS section_name,
            n.id AS notebook_id, n.name AS notebook_name,
            (SELECT content FROM page_blocks pb WHERE pb.page_id = p.id LIMIT 1) AS block_content
     FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     INNER JOIN notebooks n ON n.id = s.notebook_id
     LEFT JOIN page_blocks b ON b.page_id = p.id
     WHERE p.deleted_at IS NULL AND s.deleted_at IS NULL AND n.deleted_at IS NULL
       AND (LOWER(p.title) LIKE ? OR LOWER(COALESCE(b.content, '')) LIKE ?)
     GROUP BY p.id, p.title, s.id, s.name, n.id, n.name
     LIMIT 60`,
    [q, q]
  );

  return rows
    .filter(
      (r) =>
        fullAccessNbIds.has(r.notebook_id) ||
        sharedSecIds.has(r.section_id) ||
        sharedPageIds.has(r.page_id)
    )
    .slice(0, 30)
    .map((r) => ({
      pageId: r.page_id,
      title: r.title,
      sectionId: r.section_id,
      sectionName: r.section_name,
      notebookId: r.notebook_id,
      notebookName: r.notebook_name,
      snippet: (r.block_content || '').slice(0, 140),
    }));
}

// --- SSO Providers ---

export async function listSsoProvidersPublic(): Promise<SsoProviderPublic[]> {
  const rows = await activeAdapter.queryAll<StoredSsoRow>(
    'SELECT id, name, provider_type, enabled FROM sso_providers WHERE enabled <> 0 ORDER BY name ASC'
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    providerType: r.provider_type,
    enabled: Boolean(r.enabled),
  }));
}

export async function listSsoProvidersAdmin(): Promise<SsoProviderAdmin[]> {
  const rows = await activeAdapter.queryAll<StoredSsoRow>(
    'SELECT * FROM sso_providers ORDER BY created_at DESC'
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    providerType: r.provider_type,
    issuerUrl: r.issuer_url,
    jwksUri: r.jwks_uri || '',
    authorizationUrl: r.authorization_url,
    tokenUrl: r.token_url,
    userInfoUrl: r.user_info_url,
    clientId: r.client_id,
    hasClientSecret: Boolean(r.client_secret || process.env.SSO_CLIENT_SECRET),
    scopes: r.scopes,
    autoProvision: Boolean(r.auto_provision),
    enabled: Boolean(r.enabled),
    createdAt: r.created_at,
  }));
}

export async function getSsoProviderRaw(id: string): Promise<StoredSsoRow | undefined> {
  return activeAdapter.queryOne<StoredSsoRow>('SELECT * FROM sso_providers WHERE id = ?', [id]);
}

export async function saveSsoProvider(input: {
  id?: string;
  name: string;
  providerType: SsoProviderAdmin['providerType'];
  issuerUrl: string;
  jwksUri?: string;
  authorizationUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  clientId: string;
  clientSecret?: string;
  scopes: string;
  autoProvision: boolean;
  enabled: boolean;
}): Promise<SsoProviderAdmin> {
  const now = nowIso();
  const normalizedJwksUri = (input.jwksUri || '').trim();
  if (input.id) {
    const existing = await getSsoProviderRaw(input.id);
    if (!existing) throw new Error('SSO-Anbieter nicht gefunden');
    const secret =
      input.clientSecret && input.clientSecret.trim() !== ''
        ? input.clientSecret.trim()
        : existing.client_secret;
    await activeAdapter.execute(
      `UPDATE sso_providers
       SET name = ?, provider_type = ?, issuer_url = ?, jwks_uri = ?, authorization_url = ?, token_url = ?,
           user_info_url = ?, client_id = ?, client_secret = ?, scopes = ?, auto_provision = ?,
           default_group_id = NULL, enabled = ?
       WHERE id = ?`,
      [
        input.name.trim(),
        input.providerType,
        input.issuerUrl.trim(),
        normalizedJwksUri,
        input.authorizationUrl.trim(),
        input.tokenUrl.trim(),
        input.userInfoUrl.trim(),
        input.clientId.trim(),
        secret,
        input.scopes.trim() || 'openid profile email',
        input.autoProvision ? 1 : 0,
        input.enabled ? 1 : 0,
        input.id,
      ]
    );
    const all = await listSsoProvidersAdmin();
    return all.find((p) => p.id === input.id)!;
  } else {
    const id = generateId('sso');
    await activeAdapter.execute(
      `INSERT INTO sso_providers
       (id, name, provider_type, issuer_url, jwks_uri, authorization_url, token_url, user_info_url, client_id, client_secret, scopes, auto_provision, default_group_id, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [
        id,
        input.name.trim(),
        input.providerType,
        input.issuerUrl.trim(),
        normalizedJwksUri,
        input.authorizationUrl.trim(),
        input.tokenUrl.trim(),
        input.userInfoUrl.trim(),
        input.clientId.trim(),
        (input.clientSecret || '').trim(),
        input.scopes.trim() || 'openid profile email',
        input.autoProvision ? 1 : 0,
        input.enabled ? 1 : 0,
        now,
      ]
    );
    const all = await listSsoProvidersAdmin();
    return all.find((p) => p.id === id)!;
  }
}

export async function deleteSsoProvider(id: string): Promise<boolean> {
  const res = await activeAdapter.execute('DELETE FROM sso_providers WHERE id = ?', [id]);
  return res.changes > 0;
}

// --- Database Status, ENV MariaDB Test & Bidirectional Migration ---

const MIGRATION_TABLES_IN_ORDER = [
  'users',
  'user_groups',
  'group_members',
  'notebooks',
  'notebook_permissions',
  'notebook_user_permissions',
  'notebook_versions',
  'sections',
  'section_user_permissions',
  'pages',
  'page_user_permissions',
  'page_blocks',
  'ink_strokes',
  'page_attachments',
  'share_links',
  'sso_providers',
  'app_settings',
  'user_totp',
  'user_passkeys',
] as const;

export async function getDatabaseStatus(): Promise<DatabaseStatus> {
  const countTable = async (table: string, whereClause = '') => {
    const row = await activeAdapter.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM ${table}${whereClause ? ` WHERE ${whereClause}` : ''}`
    );
    return Number(row?.cnt ?? 0);
  };

  let sqliteSizeBytes = 0;
  try {
    if (fs.existsSync(SQLITE_PATH)) {
      sqliteSizeBytes = fs.statSync(SQLITE_PATH).size;
    }
  } catch {
    sqliteSizeBytes = 0;
  }

  return {
    activeEngine: activeAdapter.engine,
    configuredEngineEnv: parseDbEngineEnv(),
    sqlitePath: 'data/inkfolio.db',
    sqliteSizeBytes,
    counts: {
      users: await countTable('users'),
      notebooks: await countTable('notebooks', 'deleted_at IS NULL'),
      sections: await countTable('sections', 'deleted_at IS NULL'),
      pages: await countTable('pages', 'deleted_at IS NULL'),
      blocks: await countTable('page_blocks'),
      strokes: await countTable('ink_strokes'),
      attachments: await countTable('page_attachments'),
    },
    mariadbConfig: getEnvMariaDbMeta(),
  };
}

export async function testEnvMariaDbConnection(): Promise<{ version: string }> {
  const creds = getEnvMariaDbCredentials();
  if (!creds) {
    throw new Error(
      'MariaDB-Zugangsdaten sind nicht vollständig über Umgebungsvariablen konfiguriert (MARIADB_HOST, MARIADB_DATABASE, MARIADB_USER, MARIADB_PASSWORD).'
    );
  }
  const conn = await mysql.createConnection({
    host: creds.host,
    port: creds.port,
    database: creds.database,
    user: creds.user,
    password: creds.password,
    ssl: creds.ssl ? { rejectUnauthorized: true } : undefined,
    connectTimeout: 6000,
  });
  try {
    const [rows] = await conn.execute('SELECT VERSION() AS version');
    const arr = rows as { version: string }[];
    return { version: arr[0]?.version || 'MariaDB' };
  } finally {
    await conn.end();
  }
}

export async function migrateSqliteToMariaDb(): Promise<{
  migratedRows: Record<string, number>;
  serverVersion: string;
}> {
  if (activeAdapter.engine !== 'sqlite') {
    throw new Error(
      'MariaDB ist bereits als aktive Datenbank eingestellt. Für SQLite → MariaDB muss DB_ENGINE=sqlite aktiv sein.'
    );
  }
  const creds = getEnvMariaDbCredentials();
  if (!creds) {
    throw new Error(
      'MariaDB-Zugangsdaten sind nicht vollständig über Umgebungsvariablen konfiguriert (MARIADB_HOST, MARIADB_DATABASE, MARIADB_USER, MARIADB_PASSWORD).'
    );
  }

  const target = new MariaDbAdapter(creds);
  try {
    await target.initSchema();
    const source = ensureSqliteAdapter();
    const versionRow = await target.queryOne<{ version: string }>('SELECT VERSION() AS version');

    const existingTargetSettings = await target
      .queryAll<{ setting_key: string }>('SELECT setting_key FROM app_settings')
      .catch(() => []);
    const targetHasSettings = existingTargetSettings.length > 0;

    const migratedRows: Record<string, number> = {};

    for (const table of MIGRATION_TABLES_IN_ORDER) {
      const rows = await source.queryAll<Record<string, unknown>>(`SELECT * FROM ${table}`);
      migratedRows[table] = 0;
      for (const row of rows) {
        const cols = Object.keys(row);
        const placeholders = cols.map(() => '?').join(', ');
        const values = cols.map((c) => row[c] ?? null);
        if (table === 'app_settings' && targetHasSettings) {
          await target.execute(
            `INSERT IGNORE INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(', ')})
             VALUES (${placeholders})`,
            values
          );
        } else {
          const updateClause = cols.map((c) => `\`${c}\` = VALUES(\`${c}\`)`).join(', ');
          await target.execute(
            `INSERT INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(', ')})
             VALUES (${placeholders})
             ON DUPLICATE KEY UPDATE ${updateClause}`,
            values
          );
        }
        migratedRows[table] += 1;
      }
    }

    return {
      migratedRows,
      serverVersion: versionRow?.version || 'MariaDB',
    };
  } finally {
    await target.close().catch(() => {});
  }
}

export async function migrateMariaDbToSqlite(): Promise<{
  migratedRows: Record<string, number>;
  sqlitePath: string;
  sqliteSizeBytes: number;
}> {
  if (activeAdapter.engine !== 'mariadb') {
    throw new Error(
      'SQLite ist bereits als aktive Datenbank eingestellt. Für MariaDB → SQLite muss DB_ENGINE=mariadb aktiv sein.'
    );
  }

  const source = activeAdapter;
  const target = ensureSqliteAdapter();
  const migratedRows: Record<string, number> = {};

  await target.execute('PRAGMA foreign_keys = OFF');
  let inTransaction = false;
  try {
    await target.execute('BEGIN TRANSACTION');
    inTransaction = true;
    for (const table of MIGRATION_TABLES_IN_ORDER) {
      const rows = await source.queryAll<Record<string, unknown>>(`SELECT * FROM ${table}`);
      migratedRows[table] = 0;
      for (const row of rows) {
        const cols = Object.keys(row);
        const placeholders = cols.map(() => '?').join(', ');
        const values = cols.map((c) => row[c] ?? null);
        await target.execute(
          `INSERT OR REPLACE INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')})
           VALUES (${placeholders})`,
          values
        );
        migratedRows[table] += 1;
      }
    }
    await target.execute('COMMIT');
    inTransaction = false;
  } catch (err) {
    if (inTransaction) {
      await target.execute('ROLLBACK').catch(() => {});
    }
    throw err;
  } finally {
    await target.execute('PRAGMA foreign_keys = ON').catch(() => {});
    // Flush WAL and close local SQLite handle since active runtime engine remains MariaDB
    if (sqliteAdapter && activeAdapter !== sqliteAdapter) {
      await sqliteAdapter.close().catch(() => {});
      sqliteAdapter = null;
    }
  }

  let sqliteSizeBytes = 0;
  try {
    if (fs.existsSync(SQLITE_PATH)) {
      sqliteSizeBytes = fs.statSync(SQLITE_PATH).size;
    }
  } catch {
    sqliteSizeBytes = 0;
  }

  return {
    migratedRows,
    sqlitePath: 'data/inkfolio.db',
    sqliteSizeBytes,
  };
}

function escapeSqlValue(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
}

export async function exportMariaDbSqlDump(): Promise<string> {
  const lines: string[] = [
    '-- InkFolio MariaDB Migration Export',
    `-- Generated at ${nowIso()}`,
    'SET NAMES utf8mb4;',
    'SET FOREIGN_KEY_CHECKS = 0;',
    '',
    ...MARIADB_SCHEMA_STATEMENTS.map((s) => `${s};`),
    '',
  ];

  const tablesInOrder = [
    'users',
    'user_groups',
    'group_members',
    'notebooks',
    'notebook_permissions',
    'notebook_user_permissions',
    'notebook_versions',
    'sections',
    'section_user_permissions',
    'pages',
    'page_user_permissions',
    'page_blocks',
    'ink_strokes',
    'page_attachments',
    'share_links',
    'sso_providers',
    'app_settings',
    'user_totp',
    'user_passkeys',
  ];

  for (const table of tablesInOrder) {
    const rows = await activeAdapter.queryAll<Record<string, unknown>>(`SELECT * FROM ${table}`);
    if (rows.length === 0) continue;
    lines.push(`-- Table: ${table}`);
    for (const row of rows) {
      const cols = Object.keys(row);
      const vals = cols.map((c) => escapeSqlValue(row[c]));
      lines.push(
        `INSERT INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${vals.join(', ')});`
      );
    }
    lines.push('');
  }

  lines.push('SET FOREIGN_KEY_CHECKS = 1;');
  return lines.join('\n');
}

// --- Upload Settings (Admin Max Upload Size) ---

const DEFAULT_MAX_UPLOAD_MB = 25;

export async function getUploadSettings(): Promise<UploadSettings> {
  const row = await activeAdapter.queryOne<{ setting_value: string }>(
    "SELECT setting_value FROM app_settings WHERE setting_key = 'max_upload_size_mb'"
  );
  const parsed = Number(row?.setting_value);
  const maxUploadSizeMb =
    Number.isFinite(parsed) && parsed >= 1 && parsed <= 500 ? Math.round(parsed) : DEFAULT_MAX_UPLOAD_MB;
  return { maxUploadSizeMb };
}

export async function setUploadSettings(maxUploadSizeMb: number): Promise<UploadSettings> {
  const clamped = Math.max(1, Math.min(500, Math.round(maxUploadSizeMb)));
  const existing = await activeAdapter.queryOne<{ setting_key: string }>(
    "SELECT setting_key FROM app_settings WHERE setting_key = 'max_upload_size_mb'"
  );
  if (existing) {
    await activeAdapter.execute(
      "UPDATE app_settings SET setting_value = ? WHERE setting_key = 'max_upload_size_mb'",
      [String(clamped)]
    );
  } else {
    await activeAdapter.execute(
      "INSERT INTO app_settings (setting_key, setting_value) VALUES ('max_upload_size_mb', ?)",
      [String(clamped)]
    );
  }
  return { maxUploadSizeMb: clamped };
}

// --- SSO-Only Login Policy (WebUI setting with strict SSO_ONLY ENV override) ---

export function parseSsoOnlyEnv(raw: string | undefined = process.env.SSO_ONLY): boolean | null {
  if (raw === undefined || raw === null) return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  return null;
}

export async function getSsoAuthPolicy(): Promise<SsoAuthPolicy> {
  const row = await activeAdapter.queryOne<{ setting_value: string }>(
    "SELECT setting_value FROM app_settings WHERE setting_key = 'sso_only_login'"
  );
  const rawDb = (row?.setting_value ?? '').trim().toLowerCase();
  const dbValue = rawDb === 'true' || rawDb === '1';
  const envValue = parseSsoOnlyEnv();
  const envControlled = envValue !== null;
  const effective = envControlled ? envValue : dbValue;
  return { effective, dbValue, envControlled, envValue };
}

export async function setSsoOnlySetting(enabled: boolean): Promise<SsoAuthPolicy> {
  const serialized = enabled ? 'true' : 'false';
  const existing = await activeAdapter.queryOne<{ setting_key: string }>(
    "SELECT setting_key FROM app_settings WHERE setting_key = 'sso_only_login'"
  );
  if (existing) {
    await activeAdapter.execute(
      "UPDATE app_settings SET setting_value = ? WHERE setting_key = 'sso_only_login'",
      [serialized]
    );
  } else {
    await activeAdapter.execute(
      "INSERT INTO app_settings (setting_key, setting_value) VALUES ('sso_only_login', ?)",
      [serialized]
    );
  }
  return getSsoAuthPolicy();
}

// --- User Directory & Direct Notebook User Sharing ---

export async function listUserDirectory(): Promise<DirectoryUser[]> {
  const rows = await activeAdapter.queryAll<{ id: string; username: string; display_name: string }>(
    'SELECT id, username, display_name FROM users WHERE active = 1 ORDER BY display_name ASC'
  );
  return rows.map((r) => ({ id: r.id, username: r.username, displayName: r.display_name }));
}

export async function listNotebookUserPermissions(
  notebookId: string
): Promise<NotebookUserPermission[]> {
  const rows = await activeAdapter.queryAll<{
    notebook_id: string;
    user_id: string;
    username: string;
    display_name: string;
    permission: PermissionLevel;
  }>(
    `SELECT nup.notebook_id, nup.user_id, u.username, u.display_name, nup.permission
     FROM notebook_user_permissions nup
     INNER JOIN users u ON u.id = nup.user_id
     WHERE nup.notebook_id = ?
     ORDER BY u.display_name ASC`,
    [notebookId]
  );
  return rows.map((r) => ({
    notebookId: r.notebook_id,
    userId: r.user_id,
    username: r.username,
    displayName: r.display_name,
    permission: r.permission,
  }));
}

export async function upsertNotebookUserPermission(
  notebookId: string,
  userId: string,
  permission: PermissionLevel
): Promise<void> {
  const existing = await activeAdapter.queryOne<{ user_id: string }>(
    'SELECT user_id FROM notebook_user_permissions WHERE notebook_id = ? AND user_id = ?',
    [notebookId, userId]
  );
  if (existing) {
    await activeAdapter.execute(
      'UPDATE notebook_user_permissions SET permission = ? WHERE notebook_id = ? AND user_id = ?',
      [permission, notebookId, userId]
    );
  } else {
    await activeAdapter.execute(
      'INSERT INTO notebook_user_permissions (notebook_id, user_id, permission) VALUES (?, ?, ?)',
      [notebookId, userId, permission]
    );
  }
}

export async function removeNotebookUserPermission(
  notebookId: string,
  userId: string
): Promise<void> {
  await activeAdapter.execute(
    'DELETE FROM notebook_user_permissions WHERE notebook_id = ? AND user_id = ?',
    [notebookId, userId]
  );
}

const SHARE_TABLE_CONFIG: Record<ShareTargetType, { table: string; idCol: string }> = {
  notebook: { table: 'notebook_user_permissions', idCol: 'notebook_id' },
  section: { table: 'section_user_permissions', idCol: 'section_id' },
  page: { table: 'page_user_permissions', idCol: 'page_id' },
};

export async function listUserSharesForTarget(
  targetType: ShareTargetType,
  targetId: string
): Promise<UserSharePermission[]> {
  const cfg = SHARE_TABLE_CONFIG[targetType];
  const rows = await activeAdapter.queryAll<{
    target_id: string;
    user_id: string;
    username: string;
    display_name: string;
    permission: PermissionLevel;
  }>(
    `SELECT p.${cfg.idCol} AS target_id, p.user_id, u.username, u.display_name, p.permission
     FROM ${cfg.table} p
     INNER JOIN users u ON u.id = p.user_id
     WHERE p.${cfg.idCol} = ?
     ORDER BY u.display_name ASC`,
    [targetId]
  );
  return rows.map((r) => ({
    targetType,
    targetId: r.target_id,
    userId: r.user_id,
    username: r.username,
    displayName: r.display_name,
    permission: r.permission,
  }));
}

export async function upsertUserShareForTarget(
  targetType: ShareTargetType,
  targetId: string,
  userId: string,
  permission: PermissionLevel
): Promise<void> {
  const cfg = SHARE_TABLE_CONFIG[targetType];
  const existing = await activeAdapter.queryOne<{ user_id: string }>(
    `SELECT user_id FROM ${cfg.table} WHERE ${cfg.idCol} = ? AND user_id = ?`,
    [targetId, userId]
  );
  if (existing) {
    await activeAdapter.execute(
      `UPDATE ${cfg.table} SET permission = ? WHERE ${cfg.idCol} = ? AND user_id = ?`,
      [permission, targetId, userId]
    );
  } else {
    await activeAdapter.execute(
      `INSERT INTO ${cfg.table} (${cfg.idCol}, user_id, permission) VALUES (?, ?, ?)`,
      [targetId, userId, permission]
    );
  }
}

export async function removeUserShareForTarget(
  targetType: ShareTargetType,
  targetId: string,
  userId: string
): Promise<void> {
  const cfg = SHARE_TABLE_CONFIG[targetType];
  await activeAdapter.execute(
    `DELETE FROM ${cfg.table} WHERE ${cfg.idCol} = ? AND user_id = ?`,
    [targetId, userId]
  );
}

// --- Page Attachments (Images, Videos, PDFs, Files) ---

export interface StoredAttachmentRow {
  id: string;
  page_id: string;
  section_id?: string;
  notebook_id?: string;
  filename: string;
  stored_name: string;
  mime_type: string;
  size_bytes: number;
  kind: AttachmentKind;
  x: number;
  y: number;
  width: number;
  height: number;
  bg_color?: string | null;
  bg_opacity?: number | null;
  locked?: number | boolean | null;
  z_index?: number | null;
  rotation?: number | null;
  hidden?: number | boolean | null;
  created_by: string;
  created_at: string;
}

export function resolveSafeUploadPath(storedName: string): string {
  const cleanName = path.basename(storedName);
  const resolved = path.resolve(UPLOADS_DIR, cleanName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Ungültiger Dateipfad');
  }
  return resolved;
}

export async function listPageAttachmentsRaw(pageId: string): Promise<StoredAttachmentRow[]> {
  return activeAdapter.queryAll<StoredAttachmentRow>(
    'SELECT * FROM page_attachments WHERE page_id = ? ORDER BY z_index ASC, created_at ASC',
    [pageId]
  );
}

export async function getAttachmentById(id: string): Promise<StoredAttachmentRow | undefined> {
  return activeAdapter.queryOne<StoredAttachmentRow>(
    `SELECT a.*, p.section_id, s.notebook_id FROM page_attachments a
     INNER JOIN pages p ON p.id = a.page_id
     INNER JOIN sections s ON s.id = p.section_id
     INNER JOIN notebooks n ON n.id = s.notebook_id
     WHERE a.id = ? AND p.deleted_at IS NULL AND s.deleted_at IS NULL AND n.deleted_at IS NULL`,
    [id]
  );
}

export async function createPageAttachment(input: {
  id: string;
  pageId: string;
  filename: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
  x: number;
  y: number;
  width: number;
  height: number;
  bgColor?: string | null;
  bgOpacity?: number;
  locked?: boolean;
  zIndex?: number;
  rotation?: number;
  hidden?: boolean;
  createdBy: string;
}): Promise<StoredAttachmentRow> {
  const createdAt = nowIso();
  const bgColor = input.bgColor ?? null;
  const bgOpacity =
    typeof input.bgOpacity === 'number' && Number.isFinite(input.bgOpacity)
      ? Math.max(0, Math.min(100, Math.round(input.bgOpacity)))
      : 95;
  const locked = Boolean(input.locked);
  const zIndex =
    typeof input.zIndex === 'number' && Number.isFinite(input.zIndex)
      ? Math.max(1, Math.min(10000, Math.round(input.zIndex)))
      : await getNextPageZIndex(input.pageId);
  const rotation =
    typeof input.rotation === 'number' && Number.isFinite(input.rotation)
      ? normalizeRotationValue(input.rotation)
      : 0;
  const hidden = Boolean(input.hidden);
  await activeAdapter.execute(
    `INSERT INTO page_attachments
     (id, page_id, filename, stored_name, mime_type, size_bytes, kind, x, y, width, height, bg_color, bg_opacity, locked, z_index, rotation, hidden, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id,
      input.pageId,
      input.filename,
      input.storedName,
      input.mimeType,
      input.sizeBytes,
      input.kind,
      input.x,
      input.y,
      input.width,
      input.height,
      bgColor,
      bgOpacity,
      locked ? 1 : 0,
      zIndex,
      rotation,
      hidden ? 1 : 0,
      input.createdBy,
      createdAt,
    ]
  );
  await activeAdapter.execute('UPDATE pages SET updated_at = ? WHERE id = ?', [createdAt, input.pageId]);
  return {
    id: input.id,
    page_id: input.pageId,
    filename: input.filename,
    stored_name: input.storedName,
    mime_type: input.mimeType,
    size_bytes: input.sizeBytes,
    kind: input.kind,
    x: input.x,
    y: input.y,
    width: input.width,
    height: input.height,
    bg_color: bgColor,
    bg_opacity: bgOpacity,
    locked: locked ? 1 : 0,
    z_index: zIndex,
    rotation,
    hidden: hidden ? 1 : 0,
    created_by: input.createdBy,
    created_at: createdAt,
  };
}

export async function updatePageAttachmentLayout(
  pageId: string,
  attachmentId: string,
  patch: {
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
  }
): Promise<StoredAttachmentRow | undefined> {
  const existing = await activeAdapter.queryOne<StoredAttachmentRow>(
    'SELECT * FROM page_attachments WHERE id = ? AND page_id = ?',
    [attachmentId, pageId]
  );
  if (!existing) return undefined;
  const nextX = patch.x !== undefined ? patch.x : Number(existing.x);
  const nextY = patch.y !== undefined ? patch.y : Number(existing.y);
  const nextWidth = patch.width !== undefined ? patch.width : Number(existing.width);
  const nextHeight = patch.height !== undefined ? patch.height : Number(existing.height);
  const nextBgColor = patch.bgColor !== undefined ? patch.bgColor : (existing.bg_color ?? null);
  const nextBgOpacity =
    patch.bgOpacity !== undefined && Number.isFinite(patch.bgOpacity)
      ? Math.max(0, Math.min(100, Math.round(patch.bgOpacity)))
      : existing.bg_opacity !== undefined && existing.bg_opacity !== null
        ? Number(existing.bg_opacity)
        : 95;
  const nextLocked = patch.locked !== undefined ? patch.locked : Boolean(existing.locked);
  const nextZIndex =
    patch.zIndex !== undefined && Number.isFinite(patch.zIndex)
      ? Math.max(1, Math.min(10000, Math.round(patch.zIndex)))
      : existing.z_index !== undefined && existing.z_index !== null
        ? Math.max(1, Math.round(Number(existing.z_index)))
        : 1;
  const nextRotation =
    patch.rotation !== undefined && Number.isFinite(patch.rotation)
      ? normalizeRotationValue(patch.rotation)
      : existing.rotation !== undefined && existing.rotation !== null
        ? normalizeRotationValue(existing.rotation)
        : 0;
  const nextHidden = patch.hidden !== undefined ? Boolean(patch.hidden) : Boolean(existing.hidden);
  await activeAdapter.execute(
    'UPDATE page_attachments SET x = ?, y = ?, width = ?, height = ?, bg_color = ?, bg_opacity = ?, locked = ?, z_index = ?, rotation = ?, hidden = ? WHERE id = ? AND page_id = ?',
    [
      nextX,
      nextY,
      nextWidth,
      nextHeight,
      nextBgColor,
      nextBgOpacity,
      nextLocked ? 1 : 0,
      nextZIndex,
      nextRotation,
      nextHidden ? 1 : 0,
      attachmentId,
      pageId,
    ]
  );
  await activeAdapter.execute('UPDATE pages SET updated_at = ? WHERE id = ?', [nowIso(), pageId]);
  return activeAdapter.queryOne<StoredAttachmentRow>(
    'SELECT * FROM page_attachments WHERE id = ? AND page_id = ?',
    [attachmentId, pageId]
  );
}

export async function deletePageAttachment(pageId: string, attachmentId: string): Promise<boolean> {
  const row = await activeAdapter.queryOne<StoredAttachmentRow>(
    'SELECT * FROM page_attachments WHERE id = ? AND page_id = ?',
    [attachmentId, pageId]
  );
  if (!row) return false;
  const loc = await getPageStorageLocation(pageId);
  await activeAdapter.execute('DELETE FROM page_attachments WHERE id = ? AND page_id = ?', [
    attachmentId,
    pageId,
  ]);
  await activeAdapter.execute('UPDATE pages SET updated_at = ? WHERE id = ?', [nowIso(), pageId]);
  await cleanupUnreferencedStoredFiles([row.stored_name], loc ? [{ ...loc, pageId, storedName: row.stored_name }] : undefined);
  await syncPageBlocksToStorage(pageId).catch(() => {});
  return true;
}

export function mapAttachmentRow(
  row: StoredAttachmentRow,
  mediaToken: string
): PageAttachment {
  const qs = `?mt=${encodeURIComponent(mediaToken)}`;
  return {
    id: row.id,
    pageId: row.page_id,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    kind: row.kind,
    x: Number(row.x),
    y: Number(row.y),
    width: Number(row.width),
    height: Number(row.height),
    bgColor: row.bg_color ?? null,
    bgOpacity:
      row.bg_opacity !== undefined && row.bg_opacity !== null ? Number(row.bg_opacity) : 95,
    locked: Boolean(row.locked),
    zIndex:
      row.z_index !== undefined && row.z_index !== null && Number.isFinite(Number(row.z_index))
        ? Math.max(1, Math.round(Number(row.z_index)))
        : 1,
    rotation:
      row.rotation !== undefined && row.rotation !== null ? normalizeRotationValue(row.rotation) : 0,
    hidden: Boolean(row.hidden),
    mediaUrl: `/api/attachments/${encodeURIComponent(row.id)}/file${qs}`,
    downloadUrl: `/api/attachments/${encodeURIComponent(row.id)}/file${qs}&download=1`,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

// --- Share Links (Page, Section, or Notebook public/password links) ---

export interface StoredShareLinkRow {
  id: string;
  token: string;
  target_type: ShareTargetType;
  target_id: string;
  permission: 'read';
  password_hash: string | null;
  expires_at: string | null;
  created_by: string;
  created_at: string;
}

export async function listShareLinksForTarget(
  targetType: ShareTargetType,
  targetId: string
): Promise<StoredShareLinkRow[]> {
  return activeAdapter.queryAll<StoredShareLinkRow>(
    'SELECT * FROM share_links WHERE target_type = ? AND target_id = ? ORDER BY created_at DESC',
    [targetType, targetId]
  );
}

export async function createShareLink(input: {
  targetType: ShareTargetType;
  targetId: string;
  passwordHash: string | null;
  expiresAt: string | null;
  createdBy: string;
}): Promise<StoredShareLinkRow> {
  const id = generateId('shr');
  const token = crypto.randomBytes(24).toString('base64url');
  const createdAt = nowIso();
  await activeAdapter.execute(
    `INSERT INTO share_links (id, token, target_type, target_id, permission, password_hash, expires_at, created_by, created_at)
     VALUES (?, ?, ?, ?, 'read', ?, ?, ?, ?)`,
    [
      id,
      token,
      input.targetType,
      input.targetId,
      input.passwordHash,
      input.expiresAt,
      input.createdBy,
      createdAt,
    ]
  );
  return {
    id,
    token,
    target_type: input.targetType,
    target_id: input.targetId,
    permission: 'read',
    password_hash: input.passwordHash,
    expires_at: input.expiresAt,
    created_by: input.createdBy,
    created_at: createdAt,
  };
}

export async function getShareLinkById(id: string): Promise<StoredShareLinkRow | undefined> {
  return activeAdapter.queryOne<StoredShareLinkRow>('SELECT * FROM share_links WHERE id = ?', [id]);
}

export async function getShareLinkByToken(token: string): Promise<StoredShareLinkRow | undefined> {
  return activeAdapter.queryOne<StoredShareLinkRow>('SELECT * FROM share_links WHERE token = ?', [token]);
}

export async function deleteShareLink(id: string): Promise<boolean> {
  const res = await activeAdapter.execute('DELETE FROM share_links WHERE id = ?', [id]);
  return res.changes > 0;
}

export async function getNotebookById(id: string): Promise<Notebook | undefined> {
  const r = await activeAdapter.queryOne<{
    id: string;
    name: string;
    color: string;
    background_color?: string | null;
    owner_id: string;
    created_at: string;
    updated_at: string;
  }>('SELECT * FROM notebooks WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r) return undefined;
  return {
    id: r.id,
    name: r.name,
    color: r.color,
    backgroundColor: r.background_color ?? null,
    ownerId: r.owner_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// --- Trash Bin, Retention Settings & Auto-Purge ---

const DEFAULT_TRASH_RETENTION_DAYS = 30;

async function cleanupAttachmentFilesForPageIds(
  pageIds: string[],
  options?: { excludeNotebookId?: string }
): Promise<void> {
  if (pageIds.length === 0) return;
  const candidateStoredNames = new Set<string>();
  const storageKeys: { storedName: string; key: string }[] = [];
  for (const pid of pageIds) {
    const loc = await getPageStorageLocation(pid);
    const rows = await activeAdapter.queryAll<{ stored_name: string }>(
      'SELECT stored_name FROM page_attachments WHERE page_id = ?',
      [pid]
    );
    for (const row of rows) {
      if (row.stored_name) {
        candidateStoredNames.add(row.stored_name);
        if (loc) {
          storageKeys.push({
            storedName: row.stored_name,
            key: pageAttachmentKey(loc.notebookId, loc.sectionId, pid, row.stored_name),
          });
        }
      }
    }
  }
  const protectedNames = new Set<string>();
  for (const storedName of candidateStoredNames) {
    const inVersions = await isStoredFileReferencedByVersions(storedName, options?.excludeNotebookId);
    if (inVersions) {
      protectedNames.add(storedName);
      continue;
    }
    try {
      const filePath = resolveSafeUploadPath(storedName);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Ignore already-deleted disk file
    }
  }
  const provider = getActiveStorageProvider();
  for (const item of storageKeys) {
    if (protectedNames.has(item.storedName)) continue;
    await provider.deleteObject(item.key).catch(() => {});
  }
}

export async function getTrashSettings(): Promise<TrashSettings> {
  const row = await activeAdapter.queryOne<{ setting_value: string }>(
    "SELECT setting_value FROM app_settings WHERE setting_key = 'trash_retention_days'"
  );
  const parsed = Number(row?.setting_value);
  const retentionDays =
    Number.isFinite(parsed) && parsed >= 1 && parsed <= 3650
      ? Math.round(parsed)
      : DEFAULT_TRASH_RETENTION_DAYS;
  return { retentionDays };
}

export async function setTrashSettings(retentionDays: number): Promise<TrashSettings> {
  const clamped = Math.max(1, Math.min(3650, Math.round(retentionDays)));
  const existing = await activeAdapter.queryOne<{ setting_key: string }>(
    "SELECT setting_key FROM app_settings WHERE setting_key = 'trash_retention_days'"
  );
  if (existing) {
    await activeAdapter.execute(
      "UPDATE app_settings SET setting_value = ? WHERE setting_key = 'trash_retention_days'",
      [String(clamped)]
    );
  } else {
    await activeAdapter.execute(
      "INSERT INTO app_settings (setting_key, setting_value) VALUES ('trash_retention_days', ?)",
      [String(clamped)]
    );
  }
  await purgeExpiredTrash();
  return { retentionDays: clamped };
}

export async function purgeExpiredTrash(): Promise<{
  notebooks: number;
  sections: number;
  pages: number;
}> {
  const { retentionDays } = await getTrashSettings();
  const cutoffIso = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();

  const expiredPages = await activeAdapter.queryAll<{ id: string }>(
    'SELECT id FROM pages WHERE deleted_at IS NOT NULL AND deleted_at <= ?',
    [cutoffIso]
  );
  for (const row of expiredPages) {
    await deletePage(row.id);
  }

  const expiredSections = await activeAdapter.queryAll<{ id: string }>(
    'SELECT id FROM sections WHERE deleted_at IS NOT NULL AND deleted_at <= ?',
    [cutoffIso]
  );
  for (const row of expiredSections) {
    await deleteSection(row.id);
  }

  const expiredNotebooks = await activeAdapter.queryAll<{ id: string }>(
    'SELECT id FROM notebooks WHERE deleted_at IS NOT NULL AND deleted_at <= ?',
    [cutoffIso]
  );
  for (const row of expiredNotebooks) {
    await deleteNotebook(row.id);
  }

  return {
    notebooks: expiredNotebooks.length,
    sections: expiredSections.length,
    pages: expiredPages.length,
  };
}

export async function getTrashItemMeta(
  entityType: TrashEntityType,
  id: string
): Promise<{ id: string; notebookId: string; sectionId?: string; deletedAt: string } | undefined> {
  if (entityType === 'notebook') {
    const r = await activeAdapter.queryOne<{ id: string; deleted_at: string | null }>(
      'SELECT id, deleted_at FROM notebooks WHERE id = ? AND deleted_at IS NOT NULL',
      [id]
    );
    if (!r || !r.deleted_at) return undefined;
    return { id: r.id, notebookId: r.id, deletedAt: r.deleted_at };
  }
  if (entityType === 'section') {
    const r = await activeAdapter.queryOne<{
      id: string;
      notebook_id: string;
      deleted_at: string | null;
    }>('SELECT id, notebook_id, deleted_at FROM sections WHERE id = ? AND deleted_at IS NOT NULL', [id]);
    if (!r || !r.deleted_at) return undefined;
    return { id: r.id, notebookId: r.notebook_id, sectionId: r.id, deletedAt: r.deleted_at };
  }
  const r = await activeAdapter.queryOne<{
    id: string;
    section_id: string;
    notebook_id: string;
    deleted_at: string | null;
  }>(
    `SELECT p.id, p.section_id, s.notebook_id, p.deleted_at
     FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     WHERE p.id = ? AND p.deleted_at IS NOT NULL`,
    [id]
  );
  if (!r || !r.deleted_at) return undefined;
  return { id: r.id, notebookId: r.notebook_id, sectionId: r.section_id, deletedAt: r.deleted_at };
}

export async function listTrashItemsForUser(user: User): Promise<TrashItem[]> {
  await purgeExpiredTrash();
  const { retentionDays } = await getTrashSettings();
  const retentionMs = retentionDays * 24 * 60 * 60 * 1000;
  const computeExpiresAt = (deletedAt: string) => {
    const ts = Date.parse(deletedAt);
    return new Date((Number.isFinite(ts) ? ts : Date.now()) + retentionMs).toISOString();
  };

  const userRows = await activeAdapter.queryAll<{ id: string; display_name: string }>(
    'SELECT id, display_name FROM users'
  );
  const userNameMap = new Map(userRows.map((u) => [u.id, u.display_name]));

  const permCache = new Map<string, PermissionLevel | null>();
  const getPerm = async (notebookId: string): Promise<PermissionLevel | null> => {
    if (permCache.has(notebookId)) return permCache.get(notebookId)!;
    const p = await getUserNotebookPermission(user, notebookId);
    permCache.set(notebookId, p);
    return p;
  };

  const items: TrashItem[] = [];

  // 1. Trashed notebooks
  const nbRows = await activeAdapter.queryAll<{
    id: string;
    name: string;
    color: string;
    deleted_at: string;
    deleted_by: string | null;
    section_cnt: number;
    page_cnt: number;
  }>(
    `SELECT n.id, n.name, n.color, n.deleted_at, n.deleted_by,
            (SELECT COUNT(*) FROM sections s WHERE s.notebook_id = n.id AND s.deleted_at IS NULL) AS section_cnt,
            (SELECT COUNT(*) FROM pages p INNER JOIN sections s2 ON s2.id = p.section_id
             WHERE s2.notebook_id = n.id AND s2.deleted_at IS NULL AND p.deleted_at IS NULL) AS page_cnt
     FROM notebooks n
     WHERE n.deleted_at IS NOT NULL`
  );

  for (const r of nbRows) {
    const perm = await getPerm(r.id);
    if (perm !== 'admin') continue;
    const secCnt = Number(r.section_cnt ?? 0);
    const pgCnt = Number(r.page_cnt ?? 0);
    items.push({
      id: r.id,
      entityType: 'notebook',
      name: r.name,
      color: r.color,
      notebookId: r.id,
      notebookName: r.name,
      deletedAt: r.deleted_at,
      expiresAt: computeExpiresAt(r.deleted_at),
      deletedBy: r.deleted_by,
      deletedByName: r.deleted_by ? (userNameMap.get(r.deleted_by) ?? null) : null,
      childSummary: `${secCnt} ${secCnt === 1 ? 'Abschnitt' : 'Abschnitte'} · ${pgCnt} ${pgCnt === 1 ? 'Seite' : 'Seiten'}`,
      canPermanentlyDelete: true,
    });
  }

  // 2. Trashed sections
  const secRows = await activeAdapter.queryAll<{
    id: string;
    notebook_id: string;
    notebook_name: string;
    name: string;
    color: string;
    deleted_at: string;
    deleted_by: string | null;
    page_cnt: number;
  }>(
    `SELECT s.id, s.notebook_id, n.name AS notebook_name, s.name, s.color, s.deleted_at, s.deleted_by,
            (SELECT COUNT(*) FROM pages p WHERE p.section_id = s.id AND p.deleted_at IS NULL) AS page_cnt
     FROM sections s
     INNER JOIN notebooks n ON n.id = s.notebook_id
     WHERE s.deleted_at IS NOT NULL`
  );

  for (const r of secRows) {
    const perm = await getPerm(r.notebook_id);
    if (perm !== 'admin' && perm !== 'write') continue;
    const pgCnt = Number(r.page_cnt ?? 0);
    items.push({
      id: r.id,
      entityType: 'section',
      name: r.name,
      color: r.color,
      notebookId: r.notebook_id,
      notebookName: r.notebook_name,
      sectionId: r.id,
      sectionName: r.name,
      deletedAt: r.deleted_at,
      expiresAt: computeExpiresAt(r.deleted_at),
      deletedBy: r.deleted_by,
      deletedByName: r.deleted_by ? (userNameMap.get(r.deleted_by) ?? null) : null,
      childSummary: `${pgCnt} ${pgCnt === 1 ? 'Seite' : 'Seiten'}`,
      canPermanentlyDelete: true,
    });
  }

  // 3. Trashed pages
  const pageRows = await activeAdapter.queryAll<{
    id: string;
    section_id: string;
    section_name: string;
    notebook_id: string;
    notebook_name: string;
    title: string;
    deleted_at: string;
    deleted_by: string | null;
  }>(
    `SELECT p.id, p.section_id, s.name AS section_name, s.notebook_id, n.name AS notebook_name,
            p.title, p.deleted_at, p.deleted_by
     FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     INNER JOIN notebooks n ON n.id = s.notebook_id
     WHERE p.deleted_at IS NOT NULL`
  );

  for (const r of pageRows) {
    const perm = await getPerm(r.notebook_id);
    if (perm !== 'admin' && perm !== 'write') continue;
    items.push({
      id: r.id,
      entityType: 'page',
      name: r.title || 'Unbenannte Seite',
      notebookId: r.notebook_id,
      notebookName: r.notebook_name,
      sectionId: r.section_id,
      sectionName: r.section_name,
      deletedAt: r.deleted_at,
      expiresAt: computeExpiresAt(r.deleted_at),
      deletedBy: r.deleted_by,
      deletedByName: r.deleted_by ? (userNameMap.get(r.deleted_by) ?? null) : null,
      canPermanentlyDelete: true,
    });
  }

  items.sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt));
  return items;
}

export async function restoreTrashItem(
  entityType: TrashEntityType,
  id: string
): Promise<{ notebookId: string; sectionId?: string; pageId?: string } | null> {
  const now = nowIso();
  if (entityType === 'notebook') {
    const meta = await getTrashItemMeta('notebook', id);
    if (!meta) return null;
    await activeAdapter.execute(
      'UPDATE notebooks SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?',
      [now, id]
    );
    return { notebookId: id };
  }
  if (entityType === 'section') {
    const meta = await getTrashItemMeta('section', id);
    if (!meta) return null;
    await activeAdapter.execute(
      'UPDATE notebooks SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      [now, meta.notebookId]
    );
    await activeAdapter.execute(
      'UPDATE sections SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?',
      [now, id]
    );
    return { notebookId: meta.notebookId, sectionId: id };
  }
  const meta = await getTrashItemMeta('page', id);
  if (!meta) return null;
  await activeAdapter.execute(
    'UPDATE notebooks SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
    [now, meta.notebookId]
  );
  if (meta.sectionId) {
    await activeAdapter.execute(
      'UPDATE sections SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL',
      [now, meta.sectionId]
    );
  }
  await activeAdapter.execute(
    'UPDATE pages SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?',
    [now, id]
  );
  return { notebookId: meta.notebookId, sectionId: meta.sectionId, pageId: id };
}

export async function permanentlyDeleteTrashItem(
  entityType: TrashEntityType,
  id: string
): Promise<{ notebookId: string } | null> {
  const meta = await getTrashItemMeta(entityType, id);
  if (!meta) return null;
  if (entityType === 'notebook') {
    await deleteNotebook(id);
  } else if (entityType === 'section') {
    await deleteSection(id);
  } else {
    await deletePage(id);
  }
  return { notebookId: meta.notebookId };
}

// ---------- Notebook Version History (Versionsverwaltung) ----------

interface SnapshotBlock {
  id: string;
  x: number;
  y: number;
  width: number;
  content: string;
  blockType: TextBlock['blockType'];
  bgColor: string | null;
  bgOpacity: number;
  locked: boolean;
  zIndex: number;
  rotation?: number;
  hidden?: boolean;
  updatedAt: string;
}

interface SnapshotStroke {
  id: string;
  tool: InkStroke['tool'];
  color: string;
  size: number;
  opacity: number;
  points: InkStroke['points'];
  createdBy: string;
  createdAt: string;
}

interface SnapshotAttachment {
  id: string;
  filename: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
  x: number;
  y: number;
  width: number;
  height: number;
  bgColor: string | null;
  bgOpacity: number;
  locked: boolean;
  zIndex: number;
  rotation?: number;
  hidden?: boolean;
  createdBy: string;
  createdAt: string;
}

interface SnapshotPage {
  id: string;
  title: string;
  paperStyle: PaperStyle;
  backgroundColor: string | null;
  inkLayerZIndex?: number | null;
  inkLayerHidden?: boolean;
  sortOrder: number;
  blocks: SnapshotBlock[];
  strokes: SnapshotStroke[];
  attachments: SnapshotAttachment[];
}

interface SnapshotSection {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  pages: SnapshotPage[];
}

interface NotebookSnapshotPayload {
  schemaVersion: 1;
  notebook: {
    name: string;
    color: string;
    backgroundColor: string | null;
  };
  sections: SnapshotSection[];
}

interface StoredNotebookVersionRow {
  id: string;
  notebook_id: string;
  version_number: number;
  label: string;
  trigger_type: NotebookVersionTrigger;
  created_by: string | null;
  created_by_name: string;
  created_at: string;
  summary_json: string;
  snapshot_json?: string;
}

const AUTO_VERSION_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_AUTO_VERSIONS_PER_NOTEBOOK = 50;
const autoVersionInFlight = new Set<string>();
const autoVersionLastAttempt = new Map<string, number>();

function extractStoredNamesFromSnapshotJson(snapshotJson: string): string[] {
  const names: string[] = [];
  try {
    const parsed = JSON.parse(snapshotJson) as Partial<NotebookSnapshotPayload>;
    if (!Array.isArray(parsed.sections)) return names;
    for (const sec of parsed.sections) {
      if (!Array.isArray(sec?.pages)) continue;
      for (const pg of sec.pages) {
        if (!Array.isArray(pg?.attachments)) continue;
        for (const att of pg.attachments) {
          if (typeof att?.storedName === 'string' && att.storedName.length > 0) {
            names.push(att.storedName);
          }
        }
      }
    }
  } catch {
    // Ignore malformed snapshot JSON
  }
  return names;
}

async function isStoredFileReferencedByVersions(
  storedName: string,
  excludeNotebookId?: string
): Promise<boolean> {
  if (!storedName) return false;
  const pattern = `%${storedName}%`;
  const row = excludeNotebookId
    ? await activeAdapter.queryOne<{ id: string }>(
        'SELECT id FROM notebook_versions WHERE notebook_id <> ? AND snapshot_json LIKE ? LIMIT 1',
        [excludeNotebookId, pattern]
      )
    : await activeAdapter.queryOne<{ id: string }>(
        'SELECT id FROM notebook_versions WHERE snapshot_json LIKE ? LIMIT 1',
        [pattern]
      );
  return Boolean(row);
}

async function cleanupUnreferencedStoredFiles(
  storedNames: string[],
  storageLocations?: { notebookId: string; sectionId: string; pageId: string; storedName: string }[]
): Promise<void> {
  const unreferenced = new Set<string>();
  for (const storedName of storedNames) {
    if (!storedName) continue;
    const liveRef = await activeAdapter.queryOne<{ id: string }>(
      'SELECT id FROM page_attachments WHERE stored_name = ? LIMIT 1',
      [storedName]
    );
    if (liveRef) continue;
    const versionRef = await isStoredFileReferencedByVersions(storedName);
    if (versionRef) continue;
    unreferenced.add(storedName);
    try {
      const filePath = resolveSafeUploadPath(storedName);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Ignore already-deleted disk file
    }
  }
  if (storageLocations && storageLocations.length > 0 && unreferenced.size > 0) {
    const provider = getActiveStorageProvider();
    for (const loc of storageLocations) {
      if (!unreferenced.has(loc.storedName)) continue;
      await provider
        .deleteObject(pageAttachmentKey(loc.notebookId, loc.sectionId, loc.pageId, loc.storedName))
        .catch(() => {});
    }
  }
}

function computeSnapshotSummary(payload: NotebookSnapshotPayload): NotebookVersionSummary {
  let pageCount = 0;
  let blockCount = 0;
  let strokeCount = 0;
  let attachmentCount = 0;
  for (const sec of payload.sections) {
    pageCount += sec.pages.length;
    for (const pg of sec.pages) {
      blockCount += pg.blocks.length;
      strokeCount += pg.strokes.length;
      attachmentCount += pg.attachments.length;
    }
  }
  return {
    sectionCount: payload.sections.length,
    pageCount,
    blockCount,
    strokeCount,
    attachmentCount,
  };
}

function normalizePageForFingerprint(pg: SnapshotPage): unknown {
  return {
    id: pg.id,
    title: pg.title,
    paperStyle: pg.paperStyle,
    backgroundColor: pg.backgroundColor ?? null,
    inkLayerZIndex: pg.inkLayerZIndex ?? null,
    inkLayerHidden: Boolean(pg.inkLayerHidden),
    sortOrder: pg.sortOrder,
    blocks: pg.blocks.map((b) => ({
      id: b.id,
      x: b.x,
      y: b.y,
      width: b.width,
      content: b.content,
      blockType: b.blockType,
      bgColor: b.bgColor ?? null,
      bgOpacity: b.bgOpacity,
      locked: Boolean(b.locked),
      zIndex: b.zIndex,
      rotation: normalizeRotationValue(b.rotation ?? 0),
      hidden: Boolean(b.hidden),
    })),
    strokes: pg.strokes.map((s) => ({
      id: s.id,
      tool: s.tool,
      color: s.color,
      size: s.size,
      opacity: s.opacity,
      points: s.points,
    })),
    attachments: pg.attachments.map((a) => ({
      id: a.id,
      filename: a.filename,
      storedName: a.storedName,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      kind: a.kind,
      x: a.x,
      y: a.y,
      width: a.width,
      height: a.height,
      bgColor: a.bgColor ?? null,
      bgOpacity: a.bgOpacity,
      locked: Boolean(a.locked),
      zIndex: a.zIndex,
      rotation: normalizeRotationValue(a.rotation ?? 0),
      hidden: Boolean(a.hidden),
    })),
  };
}

function computePageFingerprint(pg: SnapshotPage): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(normalizePageForFingerprint(pg)))
    .digest('hex');
}

function computeSnapshotFingerprint(payload: NotebookSnapshotPayload): string {
  const normalized = {
    notebook: {
      name: payload.notebook.name,
      color: payload.notebook.color,
      backgroundColor: payload.notebook.backgroundColor ?? null,
    },
    sections: payload.sections.map((s) => ({
      id: s.id,
      name: s.name,
      color: s.color,
      sortOrder: s.sortOrder,
      pages: s.pages.map((p) => normalizePageForFingerprint(p)),
    })),
  };
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

function parseSummaryJson(raw: string): NotebookVersionSummary {
  try {
    const parsed = JSON.parse(raw) as Partial<NotebookVersionSummary>;
    return {
      sectionCount: Number(parsed.sectionCount ?? 0),
      pageCount: Number(parsed.pageCount ?? 0),
      blockCount: Number(parsed.blockCount ?? 0),
      strokeCount: Number(parsed.strokeCount ?? 0),
      attachmentCount: Number(parsed.attachmentCount ?? 0),
    };
  } catch {
    return { sectionCount: 0, pageCount: 0, blockCount: 0, strokeCount: 0, attachmentCount: 0 };
  }
}

function mapVersionMeta(row: StoredNotebookVersionRow): NotebookVersionMeta {
  const trigger: NotebookVersionTrigger =
    row.trigger_type === 'auto' || row.trigger_type === 'pre_restore' ? row.trigger_type : 'manual';
  return {
    id: row.id,
    notebookId: row.notebook_id,
    versionNumber: Number(row.version_number),
    label: row.label ?? '',
    triggerType: trigger,
    createdBy: row.created_by ?? null,
    createdByName: row.created_by_name || 'System',
    createdAt: row.created_at,
    summary: parseSummaryJson(row.summary_json),
  };
}

async function captureNotebookSnapshotPayload(
  notebookId: string
): Promise<NotebookSnapshotPayload | null> {
  const nb = await getNotebookById(notebookId);
  if (!nb) return null;

  const sections = await listSections(notebookId);
  const snapshotSections: SnapshotSection[] = [];

  for (const sec of sections) {
    const pages = await listPages(sec.id);
    const snapshotPages: SnapshotPage[] = [];
    for (const pg of pages) {
      const [blocks, strokes, rawAttachments] = await Promise.all([
        listPageBlocks(pg.id),
        listPageStrokes(pg.id),
        listPageAttachmentsRaw(pg.id),
      ]);
      snapshotPages.push({
        id: pg.id,
        title: pg.title,
        paperStyle: pg.paperStyle,
        backgroundColor: pg.backgroundColor ?? null,
        inkLayerZIndex: pg.inkLayerZIndex ?? null,
        inkLayerHidden: Boolean(pg.inkLayerHidden),
        sortOrder: pg.sortOrder,
        blocks: blocks.map((b) => ({
          id: b.id,
          x: b.x,
          y: b.y,
          width: b.width,
          content: b.content,
          blockType: b.blockType,
          bgColor: b.bgColor ?? null,
          bgOpacity: b.bgOpacity ?? (b.blockType === 'code' ? 100 : 90),
          locked: Boolean(b.locked),
          zIndex: b.zIndex ?? 1,
          rotation: normalizeRotationValue(b.rotation ?? 0),
          hidden: Boolean(b.hidden),
          updatedAt: b.updatedAt,
        })),
        strokes: strokes.map((s) => ({
          id: s.id,
          tool: s.tool,
          color: s.color,
          size: s.size,
          opacity: s.opacity,
          points: s.points,
          createdBy: s.createdBy,
          createdAt: s.createdAt,
        })),
        attachments: rawAttachments.map((a) => ({
          id: a.id,
          filename: a.filename,
          storedName: a.stored_name,
          mimeType: a.mime_type,
          sizeBytes: Number(a.size_bytes),
          kind: a.kind,
          x: Number(a.x),
          y: Number(a.y),
          width: Number(a.width),
          height: Number(a.height),
          bgColor: a.bg_color ?? null,
          bgOpacity: a.bg_opacity !== undefined && a.bg_opacity !== null ? Number(a.bg_opacity) : 95,
          locked: Boolean(a.locked),
          zIndex: a.z_index !== undefined && a.z_index !== null ? Math.max(1, Math.round(Number(a.z_index))) : 1,
          rotation: a.rotation !== undefined && a.rotation !== null ? normalizeRotationValue(a.rotation) : 0,
          hidden: Boolean(a.hidden),
          createdBy: a.created_by,
          createdAt: a.created_at,
        })),
      });
    }
    snapshotSections.push({
      id: sec.id,
      name: sec.name,
      color: sec.color,
      sortOrder: sec.sortOrder,
      pages: snapshotPages,
    });
  }

  return {
    schemaVersion: 1,
    notebook: {
      name: nb.name,
      color: nb.color,
      backgroundColor: nb.backgroundColor ?? null,
    },
    sections: snapshotSections,
  };
}

async function pruneOldAutoVersions(notebookId: string): Promise<void> {
  const autoRows = await activeAdapter.queryAll<{ id: string; snapshot_json: string }>(
    `SELECT id, snapshot_json FROM notebook_versions
     WHERE notebook_id = ? AND trigger_type = 'auto'
     ORDER BY version_number DESC`,
    [notebookId]
  );
  if (autoRows.length <= MAX_AUTO_VERSIONS_PER_NOTEBOOK) return;
  const toDelete = autoRows.slice(MAX_AUTO_VERSIONS_PER_NOTEBOOK);
  const candidateFiles = new Set<string>();
  for (const row of toDelete) {
    for (const storedName of extractStoredNamesFromSnapshotJson(row.snapshot_json)) {
      candidateFiles.add(storedName);
    }
    await activeAdapter.execute('DELETE FROM notebook_versions WHERE id = ? AND notebook_id = ?', [
      row.id,
      notebookId,
    ]);
  }
  if (candidateFiles.size > 0) {
    await cleanupUnreferencedStoredFiles(Array.from(candidateFiles));
  }
}

export async function createNotebookVersion(
  notebookId: string,
  user: Pick<User, 'id' | 'displayName' | 'username'>,
  options?: { label?: string; triggerType?: NotebookVersionTrigger }
): Promise<NotebookVersionMeta | null> {
  const payload = await captureNotebookSnapshotPayload(notebookId);
  if (!payload) return null;

  const triggerType: NotebookVersionTrigger = options?.triggerType ?? 'manual';
  const rawLabel = (options?.label ?? '').trim().slice(0, 160);
  const summary = computeSnapshotSummary(payload);
  const maxRow = await activeAdapter.queryOne<{ max_v: number | null }>(
    'SELECT COALESCE(MAX(version_number), 0) AS max_v FROM notebook_versions WHERE notebook_id = ?',
    [notebookId]
  );
  const nextVersionNumber = Number(maxRow?.max_v ?? 0) + 1;
  const id = generateId('nbv');
  const createdAt = nowIso();
  const createdByName = user.displayName?.trim() || user.username || 'Unbekannt';
  const summaryJson = JSON.stringify(summary);
  const snapshotJson = JSON.stringify(payload);

  await activeAdapter.execute(
    `INSERT INTO notebook_versions
       (id, notebook_id, version_number, label, trigger_type, created_by, created_by_name, created_at, summary_json, snapshot_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      notebookId,
      nextVersionNumber,
      rawLabel,
      triggerType,
      user.id,
      createdByName,
      createdAt,
      summaryJson,
      snapshotJson,
    ]
  );

  await getActiveStorageProvider()
    .putObject(
      notebookVersionKey(notebookId, nextVersionNumber, id),
      snapshotJson,
      'application/json; charset=utf-8'
    )
    .catch(() => {});

  if (triggerType === 'auto') {
    await pruneOldAutoVersions(notebookId);
  }

  return {
    id,
    notebookId,
    versionNumber: nextVersionNumber,
    label: rawLabel,
    triggerType,
    createdBy: user.id,
    createdByName,
    createdAt,
    summary,
  };
}

export async function maybeCreateAutoNotebookVersion(
  notebookId: string,
  user: Pick<User, 'id' | 'displayName' | 'username'>
): Promise<NotebookVersionMeta | null> {
  if (!notebookId) return null;
  const nowMs = Date.now();
  const lastAttempt = autoVersionLastAttempt.get(notebookId) ?? 0;
  if (nowMs - lastAttempt < 60_000) return null;
  if (autoVersionInFlight.has(notebookId)) return null;

  autoVersionInFlight.add(notebookId);
  autoVersionLastAttempt.set(notebookId, nowMs);

  try {
    const latest = await activeAdapter.queryOne<{
      created_at: string;
      snapshot_json: string;
      trigger_type: NotebookVersionTrigger;
    }>(
      `SELECT created_at, snapshot_json, trigger_type
       FROM notebook_versions
       WHERE notebook_id = ?
       ORDER BY version_number DESC
       LIMIT 1`,
      [notebookId]
    );

    if (latest) {
      const latestMs = Date.parse(latest.created_at);
      if (Number.isFinite(latestMs) && nowMs - latestMs < AUTO_VERSION_COOLDOWN_MS) {
        return null;
      }
    }

    const payload = await captureNotebookSnapshotPayload(notebookId);
    if (!payload) return null;

    if (latest) {
      try {
        const latestPayload = JSON.parse(latest.snapshot_json) as NotebookSnapshotPayload;
        if (computeSnapshotFingerprint(latestPayload) === computeSnapshotFingerprint(payload)) {
          return null;
        }
      } catch {
        // Proceed to create a clean snapshot if previous JSON was unreadable
      }
    }

    return await createNotebookVersion(notebookId, user, {
      label: '',
      triggerType: 'auto',
    });
  } finally {
    autoVersionInFlight.delete(notebookId);
  }
}

export async function listNotebookVersions(notebookId: string): Promise<NotebookVersionMeta[]> {
  const rows = await activeAdapter.queryAll<StoredNotebookVersionRow>(
    `SELECT id, notebook_id, version_number, label, trigger_type, created_by, created_by_name, created_at, summary_json
     FROM notebook_versions
     WHERE notebook_id = ?
     ORDER BY version_number DESC`,
    [notebookId]
  );
  return rows.map(mapVersionMeta);
}

export async function getNotebookVersionDetail(
  notebookId: string,
  versionId: string
): Promise<NotebookVersionDetail | null> {
  const row = await activeAdapter.queryOne<StoredNotebookVersionRow>(
    `SELECT id, notebook_id, version_number, label, trigger_type, created_by, created_by_name, created_at, summary_json, snapshot_json
     FROM notebook_versions
     WHERE id = ? AND notebook_id = ?`,
    [versionId, notebookId]
  );
  if (!row) return null;

  let rawSnapshot = row.snapshot_json || '';
  try {
    const fromStorage = await getActiveStorageProvider().getObject(
      notebookVersionKey(notebookId, Number(row.version_number), row.id)
    );
    if (fromStorage) {
      rawSnapshot = fromStorage.toString('utf8');
    }
  } catch {
    // Fallback to DB snapshot_json
  }
  if (!rawSnapshot) return null;

  let payload: NotebookSnapshotPayload;
  try {
    payload = JSON.parse(rawSnapshot) as NotebookSnapshotPayload;
  } catch {
    return null;
  }

  const livePayload = await captureNotebookSnapshotPayload(notebookId);
  const liveSectionMap = new Map<string, SnapshotSection>();
  const livePageMap = new Map<string, { page: SnapshotPage; fingerprint: string }>();
  if (livePayload) {
    for (const sec of livePayload.sections) {
      liveSectionMap.set(sec.id, sec);
      for (const pg of sec.pages) {
        livePageMap.set(pg.id, { page: pg, fingerprint: computePageFingerprint(pg) });
      }
    }
  }

  const versionPageIds = new Set<string>();
  let pagesOnlyInVersion = 0;
  let pagesModified = 0;

  const sectionPreviews: NotebookVersionSectionPreview[] = payload.sections.map((sec) => {
    const liveSec = liveSectionMap.get(sec.id);
    let anyPageDiff = false;

    const pagePreviews: NotebookVersionPagePreview[] = sec.pages.map((pg) => {
      versionPageIds.add(pg.id);
      const liveEntry = livePageMap.get(pg.id);
      let statusVsLive: NotebookVersionPagePreview['statusVsLive'];
      if (!liveEntry) {
        statusVsLive = 'missing_in_live';
        pagesOnlyInVersion += 1;
        anyPageDiff = true;
      } else if (computePageFingerprint(pg) !== liveEntry.fingerprint) {
        statusVsLive = 'modified';
        pagesModified += 1;
        anyPageDiff = true;
      } else {
        statusVsLive = 'same';
      }

      return {
        id: pg.id,
        title: pg.title,
        paperStyle: pg.paperStyle,
        backgroundColor: pg.backgroundColor ?? null,
        blockCount: pg.blocks.length,
        strokeCount: pg.strokes.length,
        attachmentCount: pg.attachments.length,
        blocks: pg.blocks.slice(0, 12).map((b) => ({
          id: b.id,
          blockType: b.blockType,
          content: b.content.slice(0, 500),
        })),
        attachmentNames: pg.attachments.map((a) => a.filename),
        statusVsLive,
      };
    });

    let secStatus: NotebookVersionSectionPreview['statusVsLive'];
    if (!liveSec) {
      secStatus = 'missing_in_live';
    } else if (
      liveSec.name !== sec.name ||
      liveSec.color !== sec.color ||
      anyPageDiff ||
      liveSec.pages.some((lp) => !versionPageIds.has(lp.id))
    ) {
      secStatus = 'modified';
    } else {
      secStatus = 'same';
    }

    return {
      id: sec.id,
      name: sec.name,
      color: sec.color,
      statusVsLive: secStatus,
      pages: pagePreviews,
    };
  });

  let pagesOnlyInLive = 0;
  for (const livePageId of livePageMap.keys()) {
    if (!versionPageIds.has(livePageId)) {
      pagesOnlyInLive += 1;
    }
  }

  return {
    ...mapVersionMeta(row),
    notebookName: payload.notebook.name,
    notebookColor: payload.notebook.color,
    backgroundColor: payload.notebook.backgroundColor ?? null,
    sections: sectionPreviews,
    diffSummary: {
      pagesOnlyInVersion,
      pagesOnlyInLive,
      pagesModified,
    },
  };
}

async function restorePageContents(pageId: string, pg: SnapshotPage): Promise<void> {
  await activeAdapter.execute('DELETE FROM page_blocks WHERE page_id = ?', [pageId]);
  await activeAdapter.execute('DELETE FROM ink_strokes WHERE page_id = ?', [pageId]);
  await activeAdapter.execute('DELETE FROM page_attachments WHERE page_id = ?', [pageId]);

  for (const b of pg.blocks) {
    await activeAdapter.execute(
      `INSERT INTO page_blocks
         (id, page_id, x, y, width, content, block_type, bg_color, bg_opacity, locked, z_index, rotation, hidden, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        b.id,
        pageId,
        b.x,
        b.y,
        b.width,
        b.content,
        b.blockType,
        b.bgColor ?? null,
        Number.isFinite(b.bgOpacity) ? b.bgOpacity : b.blockType === 'code' ? 100 : 90,
        b.locked ? 1 : 0,
        Number.isFinite(b.zIndex) ? Math.max(1, Math.round(b.zIndex)) : 1,
        normalizeRotationValue(b.rotation ?? 0),
        b.hidden ? 1 : 0,
        b.updatedAt || nowIso(),
      ]
    );
  }

  for (const s of pg.strokes) {
    await activeAdapter.execute(
      `INSERT INTO ink_strokes
         (id, page_id, tool, color, size, opacity, points_json, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        s.id,
        pageId,
        s.tool,
        s.color,
        s.size,
        s.opacity,
        JSON.stringify(s.points ?? []),
        s.createdBy || 'system',
        s.createdAt || nowIso(),
      ]
    );
  }

  for (const a of pg.attachments) {
    let existsInStorage = false;
    const loc = await getPageStorageLocation(pageId);
    if (loc) {
      try {
        const head = await getActiveStorageProvider().headObject(
          pageAttachmentKey(loc.notebookId, loc.sectionId, pageId, a.storedName)
        );
        existsInStorage = Boolean(head);
      } catch {
        existsInStorage = false;
      }
    }
    if (!existsInStorage) {
      try {
        const safePath = resolveSafeUploadPath(a.storedName);
        existsInStorage = fs.existsSync(safePath);
      } catch {
        existsInStorage = false;
      }
    }
    if (!existsInStorage) continue;

    await activeAdapter.execute(
      `INSERT INTO page_attachments
         (id, page_id, filename, stored_name, mime_type, size_bytes, kind, x, y, width, height, bg_color, bg_opacity, locked, z_index, rotation, hidden, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        a.id,
        pageId,
        a.filename,
        a.storedName,
        a.mimeType,
        a.sizeBytes,
        a.kind,
        a.x,
        a.y,
        a.width,
        a.height,
        a.bgColor ?? null,
        Number.isFinite(a.bgOpacity) ? a.bgOpacity : 95,
        a.locked ? 1 : 0,
        Number.isFinite(a.zIndex) ? Math.max(1, Math.round(a.zIndex)) : 1,
        normalizeRotationValue(a.rotation ?? 0),
        a.hidden ? 1 : 0,
        a.createdBy || 'system',
        a.createdAt || nowIso(),
      ]
    );
  }
  await syncPageToStorage(pageId).catch(() => {});
}

export async function restoreNotebookVersion(
  notebookId: string,
  versionId: string,
  user: Pick<User, 'id' | 'displayName' | 'username'>,
  options?: { pageId?: string }
): Promise<{
  restoredPageIds: string[];
  restoredSectionIds: string[];
  backupVersion: NotebookVersionMeta | null;
} | null> {
  const nb = await getNotebookById(notebookId);
  if (!nb) return null;

  const row = await activeAdapter.queryOne<StoredNotebookVersionRow>(
    `SELECT id, notebook_id, version_number, label, trigger_type, created_by, created_by_name, created_at, summary_json, snapshot_json
     FROM notebook_versions
     WHERE id = ? AND notebook_id = ?`,
    [versionId, notebookId]
  );
  if (!row) return null;

  let rawSnapshot = row.snapshot_json || '';
  try {
    const fromStorage = await getActiveStorageProvider().getObject(
      notebookVersionKey(notebookId, Number(row.version_number), row.id)
    );
    if (fromStorage) {
      rawSnapshot = fromStorage.toString('utf8');
    }
  } catch {
    // Fallback to DB snapshot_json
  }
  if (!rawSnapshot) return null;

  let payload: NotebookSnapshotPayload;
  try {
    payload = JSON.parse(rawSnapshot) as NotebookSnapshotPayload;
  } catch {
    return null;
  }

  const now = nowIso();
  const targetPageId = options?.pageId?.trim() || undefined;

  if (targetPageId) {
    let matchedSection: SnapshotSection | null = null;
    let matchedPage: SnapshotPage | null = null;
    for (const sec of payload.sections) {
      const pg = sec.pages.find((p) => p.id === targetPageId);
      if (pg) {
        matchedSection = sec;
        matchedPage = pg;
        break;
      }
    }
    if (!matchedSection || !matchedPage) return null;

    const backupVersion = await createNotebookVersion(notebookId, user, {
      label: `Sicherung vor Seiten-Wiederherstellung („${matchedPage.title}“ aus v${row.version_number})`,
      triggerType: 'pre_restore',
    });

    // Ensure parent section exists and is active in this notebook
    const existingSec = await activeAdapter.queryOne<{ id: string; notebook_id: string }>(
      'SELECT id, notebook_id FROM sections WHERE id = ?',
      [matchedSection.id]
    );
    let targetSectionId = matchedSection.id;
    if (existingSec && existingSec.notebook_id === notebookId) {
      await activeAdapter.execute(
        'UPDATE sections SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?',
        [now, matchedSection.id]
      );
    } else {
      if (existingSec) {
        targetSectionId = generateId('sec');
      }
      await activeAdapter.execute(
        `INSERT INTO sections (id, notebook_id, name, color, sort_order, created_at, updated_at, deleted_at, deleted_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
        [
          targetSectionId,
          notebookId,
          matchedSection.name,
          matchedSection.color,
          matchedSection.sortOrder,
          now,
          now,
        ]
      );
    }

    // Upsert target page
    const existingPage = await activeAdapter.queryOne<{ id: string; notebook_id: string }>(
      `SELECT p.id, s.notebook_id FROM pages p
       INNER JOIN sections s ON s.id = p.section_id
       WHERE p.id = ?`,
      [matchedPage.id]
    );
    let finalPageId = matchedPage.id;
    if (existingPage && existingPage.notebook_id === notebookId) {
      await activeAdapter.execute(
        `UPDATE pages
         SET section_id = ?, title = ?, paper_style = ?, background_color = ?, ink_layer_z_index = ?, ink_layer_hidden = ?, sort_order = ?,
             deleted_at = NULL, deleted_by = NULL, updated_at = ?
         WHERE id = ?`,
        [
          targetSectionId,
          matchedPage.title,
          matchedPage.paperStyle,
          matchedPage.backgroundColor ?? null,
          matchedPage.inkLayerZIndex ?? null,
          matchedPage.inkLayerHidden ? 1 : 0,
          matchedPage.sortOrder,
          now,
          finalPageId,
        ]
      );
    } else {
      if (existingPage) {
        finalPageId = generateId('pg');
      }
      await activeAdapter.execute(
        `INSERT INTO pages (id, section_id, title, paper_style, background_color, ink_layer_z_index, ink_layer_hidden, sort_order, created_at, updated_at, deleted_at, deleted_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
        [
          finalPageId,
          targetSectionId,
          matchedPage.title,
          matchedPage.paperStyle,
          matchedPage.backgroundColor ?? null,
          matchedPage.inkLayerZIndex ?? null,
          matchedPage.inkLayerHidden ? 1 : 0,
          matchedPage.sortOrder,
          now,
          now,
        ]
      );
    }

    await restorePageContents(finalPageId, matchedPage);
    await activeAdapter.execute('UPDATE notebooks SET updated_at = ? WHERE id = ?', [now, notebookId]);

    return {
      restoredSectionIds: [targetSectionId],
      restoredPageIds: [finalPageId],
      backupVersion,
    };
  }

  // Full notebook restore — always take a safety pre_restore snapshot first
  const backupVersion = await createNotebookVersion(notebookId, user, {
    label: `Sicherung vor Wiederherstellung von v${row.version_number}`,
    triggerType: 'pre_restore',
  });

  await activeAdapter.execute(
    'UPDATE notebooks SET name = ?, color = ?, background_color = ?, updated_at = ? WHERE id = ?',
    [
      payload.notebook.name,
      payload.notebook.color,
      payload.notebook.backgroundColor ?? null,
      now,
      notebookId,
    ]
  );

  const restoredSectionIds: string[] = [];
  const restoredPageIds: string[] = [];
  const sectionIdMap = new Map<string, string>();

  // 1. Upsert all snapshot sections
  for (const sec of payload.sections) {
    const existingSec = await activeAdapter.queryOne<{ id: string; notebook_id: string }>(
      'SELECT id, notebook_id FROM sections WHERE id = ?',
      [sec.id]
    );
    let finalSecId = sec.id;
    if (existingSec && existingSec.notebook_id === notebookId) {
      await activeAdapter.execute(
        `UPDATE sections
         SET name = ?, color = ?, sort_order = ?, deleted_at = NULL, deleted_by = NULL, updated_at = ?
         WHERE id = ?`,
        [sec.name, sec.color, sec.sortOrder, now, finalSecId]
      );
    } else {
      if (existingSec) {
        finalSecId = generateId('sec');
      }
      await activeAdapter.execute(
        `INSERT INTO sections (id, notebook_id, name, color, sort_order, created_at, updated_at, deleted_at, deleted_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
        [finalSecId, notebookId, sec.name, sec.color, sec.sortOrder, now, now]
      );
    }
    sectionIdMap.set(sec.id, finalSecId);
    restoredSectionIds.push(finalSecId);
  }

  // 2. Upsert all snapshot pages & restore their blocks, strokes, and valid attachments
  for (const sec of payload.sections) {
    const finalSecId = sectionIdMap.get(sec.id)!;
    for (const pg of sec.pages) {
      const existingPage = await activeAdapter.queryOne<{ id: string; notebook_id: string }>(
        `SELECT p.id, s.notebook_id FROM pages p
         INNER JOIN sections s ON s.id = p.section_id
         WHERE p.id = ?`,
        [pg.id]
      );
      let finalPageId = pg.id;
      if (existingPage && existingPage.notebook_id === notebookId) {
        await activeAdapter.execute(
          `UPDATE pages
           SET section_id = ?, title = ?, paper_style = ?, background_color = ?, ink_layer_z_index = ?, ink_layer_hidden = ?, sort_order = ?,
               deleted_at = NULL, deleted_by = NULL, updated_at = ?
           WHERE id = ?`,
          [
            finalSecId,
            pg.title,
            pg.paperStyle,
            pg.backgroundColor ?? null,
            pg.inkLayerZIndex ?? null,
            pg.inkLayerHidden ? 1 : 0,
            pg.sortOrder,
            now,
            finalPageId,
          ]
        );
      } else {
        if (existingPage) {
          finalPageId = generateId('pg');
        }
        await activeAdapter.execute(
          `INSERT INTO pages (id, section_id, title, paper_style, background_color, ink_layer_z_index, ink_layer_hidden, sort_order, created_at, updated_at, deleted_at, deleted_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
          [
            finalPageId,
            finalSecId,
            pg.title,
            pg.paperStyle,
            pg.backgroundColor ?? null,
            pg.inkLayerZIndex ?? null,
            pg.inkLayerHidden ? 1 : 0,
            pg.sortOrder,
            now,
            now,
          ]
        );
      }
      await restorePageContents(finalPageId, pg);
      restoredPageIds.push(finalPageId);
    }
  }

  // 3. Remove currently-active pages and sections that are not part of the restored snapshot
  //    (Disk files remain safe because backupVersion holds a snapshot of the previous live state.)
  const restoredSectionSet = new Set(restoredSectionIds);
  const restoredPageSet = new Set(restoredPageIds);

  const livePages = await activeAdapter.queryAll<{ id: string }>(
    `SELECT p.id FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     WHERE s.notebook_id = ? AND p.deleted_at IS NULL AND s.deleted_at IS NULL`,
    [notebookId]
  );
  for (const lp of livePages) {
    if (!restoredPageSet.has(lp.id)) {
      await activeAdapter.execute('DELETE FROM pages WHERE id = ?', [lp.id]);
    }
  }

  const liveSections = await activeAdapter.queryAll<{ id: string }>(
    'SELECT id FROM sections WHERE notebook_id = ? AND deleted_at IS NULL',
    [notebookId]
  );
  for (const ls of liveSections) {
    if (!restoredSectionSet.has(ls.id)) {
      await activeAdapter.execute('DELETE FROM sections WHERE id = ? AND notebook_id = ?', [
        ls.id,
        notebookId,
      ]);
    }
  }

  await syncNotebookMetaToStorage(notebookId).catch(() => {});
  for (const sid of restoredSectionIds) {
    await syncSectionMetaToStorage(sid).catch(() => {});
  }

  return {
    restoredSectionIds,
    restoredPageIds,
    backupVersion,
  };
}

export async function deleteNotebookVersion(
  notebookId: string,
  versionId: string
): Promise<boolean> {
  const existing = await activeAdapter.queryOne<{
    id: string;
    version_number: number;
    snapshot_json: string;
  }>(
    'SELECT id, version_number, snapshot_json FROM notebook_versions WHERE id = ? AND notebook_id = ?',
    [versionId, notebookId]
  );
  if (!existing) return false;
  const candidateFiles = extractStoredNamesFromSnapshotJson(existing.snapshot_json);
  const res = await activeAdapter.execute(
    'DELETE FROM notebook_versions WHERE id = ? AND notebook_id = ?',
    [versionId, notebookId]
  );
  if (res.changes > 0) {
    await getActiveStorageProvider()
      .deleteObject(notebookVersionKey(notebookId, Number(existing.version_number), existing.id))
      .catch(() => {});
    if (candidateFiles.length > 0) {
      await cleanupUnreferencedStoredFiles(candidateFiles);
    }
  }
  return res.changes > 0;
}

// =========================================================
// PLUGGABLE FOLDER STORAGE (LOCAL / S3 / WEBDAV) INTEGRATION
// =========================================================

async function getPageStorageLocation(
  pageId: string
): Promise<{ notebookId: string; sectionId: string } | null> {
  const row = await activeAdapter.queryOne<{ notebook_id: string; section_id: string }>(
    `SELECT s.notebook_id, p.section_id
     FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     WHERE p.id = ?`,
    [pageId]
  );
  if (!row) return null;
  return { notebookId: row.notebook_id, sectionId: row.section_id };
}

async function syncNotebookMetaToStorage(
  notebookId: string,
  provider: StorageProvider = getActiveStorageProvider()
): Promise<void> {
  const row = await activeAdapter.queryOne<{
    id: string;
    name: string;
    color: string;
    background_color: string | null;
    owner_id: string;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
  }>('SELECT * FROM notebooks WHERE id = ?', [notebookId]);
  if (!row) return;
  const meta = {
    schemaVersion: 1,
    id: row.id,
    name: row.name,
    color: row.color,
    backgroundColor: row.background_color ?? null,
    ownerId: row.owner_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? null,
  };
  await provider.putObject(
    notebookMetaKey(notebookId),
    JSON.stringify(meta, null, 2),
    'application/json; charset=utf-8'
  );
}

async function syncSectionMetaToStorage(
  sectionId: string,
  provider: StorageProvider = getActiveStorageProvider()
): Promise<void> {
  const row = await activeAdapter.queryOne<{
    id: string;
    notebook_id: string;
    name: string;
    color: string;
    sort_order: number;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
  }>('SELECT * FROM sections WHERE id = ?', [sectionId]);
  if (!row) return;
  const meta = {
    schemaVersion: 1,
    id: row.id,
    notebookId: row.notebook_id,
    name: row.name,
    color: row.color,
    sortOrder: Number(row.sort_order),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? null,
  };
  await provider.putObject(
    sectionMetaKey(row.notebook_id, row.id),
    JSON.stringify(meta, null, 2),
    'application/json; charset=utf-8'
  );
}

async function syncPageBlocksToStorage(
  pageId: string,
  provider: StorageProvider = getActiveStorageProvider()
): Promise<void> {
  const pageRow = await activeAdapter.queryOne<{
    id: string;
    section_id: string;
    notebook_id: string;
    title: string;
  }>(
    `SELECT p.id, p.section_id, s.notebook_id, p.title
     FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     WHERE p.id = ?`,
    [pageId]
  );
  if (!pageRow) return;
  const [blocks, attachments] = await Promise.all([
    listPageBlocksFromDb(pageId),
    listPageAttachmentsRaw(pageId),
  ]);
  const markdown = renderPageMarkdown(
    pageRow.title,
    blocks,
    attachments.map((a) => a.filename)
  );
  await Promise.all([
    provider.putObject(
      pageBlocksKey(pageRow.notebook_id, pageRow.section_id, pageId),
      JSON.stringify(blocks, null, 2),
      'application/json; charset=utf-8'
    ),
    provider.putObject(
      pageMarkdownKey(pageRow.notebook_id, pageRow.section_id, pageId),
      markdown,
      'text/markdown; charset=utf-8'
    ),
  ]);
}

async function syncPageStrokesToStorage(
  pageId: string,
  provider: StorageProvider = getActiveStorageProvider()
): Promise<void> {
  const loc = await getPageStorageLocation(pageId);
  if (!loc) return;
  const strokes = await listPageStrokesFromDb(pageId);
  await provider.putObject(
    pageStrokesKey(loc.notebookId, loc.sectionId, pageId),
    JSON.stringify(strokes),
    'application/json; charset=utf-8'
  );
}

export async function syncPageToStorage(
  pageId: string,
  provider: StorageProvider = getActiveStorageProvider()
): Promise<void> {
  const row = await activeAdapter.queryOne<{
    id: string;
    section_id: string;
    notebook_id: string;
    title: string;
    paper_style: PaperStyle;
    background_color: string | null;
    ink_layer_z_index?: number | null;
    ink_layer_hidden?: number | boolean | null;
    sort_order: number;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
  }>(
    `SELECT p.*, s.notebook_id
     FROM pages p
     INNER JOIN sections s ON s.id = p.section_id
     WHERE p.id = ?`,
    [pageId]
  );
  if (!row) return;
  const [blocks, strokes, attachments] = await Promise.all([
    listPageBlocksFromDb(pageId),
    listPageStrokesFromDb(pageId),
    listPageAttachmentsRaw(pageId),
  ]);
  const pageMeta = {
    schemaVersion: 1,
    id: row.id,
    sectionId: row.section_id,
    notebookId: row.notebook_id,
    title: row.title,
    paperStyle: row.paper_style,
    backgroundColor: row.background_color ?? null,
    inkLayerZIndex:
      row.ink_layer_z_index !== undefined && row.ink_layer_z_index !== null
        ? Number(row.ink_layer_z_index)
        : null,
    inkLayerHidden: Boolean(row.ink_layer_hidden),
    sortOrder: Number(row.sort_order),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? null,
    attachments: attachments.map((a) => ({
      id: a.id,
      filename: a.filename,
      storedName: a.stored_name,
      mimeType: a.mime_type,
      sizeBytes: Number(a.size_bytes),
      kind: a.kind,
    })),
  };
  const markdown = renderPageMarkdown(
    row.title,
    blocks,
    attachments.map((a) => a.filename)
  );
  await Promise.all([
    provider.putObject(
      pageMetaKey(row.notebook_id, row.section_id, row.id),
      JSON.stringify(pageMeta, null, 2),
      'application/json; charset=utf-8'
    ),
    provider.putObject(
      pageBlocksKey(row.notebook_id, row.section_id, row.id),
      JSON.stringify(blocks, null, 2),
      'application/json; charset=utf-8'
    ),
    provider.putObject(
      pageMarkdownKey(row.notebook_id, row.section_id, row.id),
      markdown,
      'text/markdown; charset=utf-8'
    ),
    provider.putObject(
      pageStrokesKey(row.notebook_id, row.section_id, row.id),
      JSON.stringify(strokes),
      'application/json; charset=utf-8'
    ),
  ]);
}

async function deletePageFolderFilesPreservingVersionedAttachments(
  notebookId: string,
  sectionId: string,
  pageId: string
): Promise<void> {
  const provider = getActiveStorageProvider();
  await Promise.all([
    provider.deleteObject(pageMetaKey(notebookId, sectionId, pageId)).catch(() => {}),
    provider.deleteObject(pageBlocksKey(notebookId, sectionId, pageId)).catch(() => {}),
    provider.deleteObject(pageMarkdownKey(notebookId, sectionId, pageId)).catch(() => {}),
    provider.deleteObject(pageStrokesKey(notebookId, sectionId, pageId)).catch(() => {}),
  ]);
}

export async function saveAttachmentBinaryToStorage(
  notebookId: string,
  sectionId: string,
  pageId: string,
  storedName: string,
  data: Buffer,
  mimeType: string
): Promise<void> {
  const key = pageAttachmentKey(notebookId, sectionId, pageId, storedName);
  await getActiveStorageProvider().putObject(key, data, mimeType || 'application/octet-stream');
  await syncPageBlocksToStorage(pageId).catch(() => {});
}

export async function readAttachmentFromStorage(att: {
  notebook_id?: string;
  section_id?: string;
  page_id: string;
  stored_name: string;
}): Promise<{ buffer: Buffer; totalSize: number } | null> {
  const nbId = att.notebook_id;
  const secId = att.section_id;
  if (nbId && secId) {
    try {
      const buf = await getActiveStorageProvider().getObject(
        pageAttachmentKey(nbId, secId, att.page_id, att.stored_name)
      );
      if (buf) return { buffer: buf, totalSize: buf.length };
    } catch {
      // Fallback to legacy uploads dir below
    }
  }
  try {
    const legacyPath = resolveSafeUploadPath(att.stored_name);
    if (fs.existsSync(legacyPath)) {
      const buf = await fs.promises.readFile(legacyPath);
      return { buffer: buf, totalSize: buf.length };
    }
  } catch {
    // Not found
  }
  return null;
}

export async function readAttachmentRangeFromStorage(
  att: {
    notebook_id?: string;
    section_id?: string;
    page_id: string;
    stored_name: string;
  },
  start: number,
  end?: number
): Promise<{ buffer: Buffer; totalSize: number; start: number; end: number } | null> {
  const nbId = att.notebook_id;
  const secId = att.section_id;
  if (nbId && secId) {
    try {
      const res = await getActiveStorageProvider().getObjectRange(
        pageAttachmentKey(nbId, secId, att.page_id, att.stored_name),
        start,
        end
      );
      if (res) return res;
    } catch {
      // Fallback to legacy uploads dir below
    }
  }
  try {
    const legacyPath = resolveSafeUploadPath(att.stored_name);
    if (fs.existsSync(legacyPath)) {
      const stat = await fs.promises.stat(legacyPath);
      const totalSize = stat.size;
      if (totalSize === 0) {
        return { buffer: Buffer.alloc(0), totalSize: 0, start: 0, end: 0 };
      }
      const clampedStart = Math.max(0, Math.min(start, totalSize - 1));
      const clampedEnd =
        end !== undefined && Number.isFinite(end)
          ? Math.max(clampedStart, Math.min(end, totalSize - 1))
          : totalSize - 1;
      const length = clampedEnd - clampedStart + 1;
      const fh = await fs.promises.open(legacyPath, 'r');
      try {
        const buf = Buffer.allocUnsafe(length);
        const { bytesRead } = await fh.read(buf, 0, length, clampedStart);
        return {
          buffer: buf.subarray(0, bytesRead),
          totalSize,
          start: clampedStart,
          end: clampedStart + Math.max(0, bytesRead - 1),
        };
      } finally {
        await fh.close();
      }
    }
  } catch {
    // Not found
  }
  return null;
}

function decodeMaybeEncryptedSecret(raw: string | undefined): string {
  if (!raw) return '';
  if (raw.startsWith(CONFIG_SECRET_PREFIX_V2) || raw.startsWith(CONFIG_SECRET_PREFIX_V1)) {
    return decryptConfigSecret(raw);
  }
  return raw;
}

async function loadSavedStorageConfigFromDb(): Promise<StoredStorageConfig> {
  const defaultCfg = createDefaultStorageConfig();
  if (isStorageEnvControlled()) {
    return defaultCfg;
  }
  const row = await activeAdapter.queryOne<{ setting_value: string }>(
    "SELECT setting_value FROM app_settings WHERE setting_key = 'storage_config'"
  );
  if (!row?.setting_value) return defaultCfg;
  try {
    const parsed = JSON.parse(row.setting_value) as Partial<StoredStorageConfig>;
    const savedS3Secret = decodeMaybeEncryptedSecret(parsed.s3?.secretAccessKey);
    const savedWebdavPass = decodeMaybeEncryptedSecret(parsed.webdav?.password);
    return {
      driver: parsed.driver === 's3' || parsed.driver === 'webdav' ? parsed.driver : 'local',
      localSubdir: parsed.localSubdir || defaultCfg.localSubdir,
      s3: {
        endpoint: parsed.s3?.endpoint ?? defaultCfg.s3.endpoint,
        region: parsed.s3?.region ?? defaultCfg.s3.region,
        bucket: parsed.s3?.bucket ?? defaultCfg.s3.bucket,
        prefix: parsed.s3?.prefix ?? defaultCfg.s3.prefix,
        accessKeyId: parsed.s3?.accessKeyId ?? defaultCfg.s3.accessKeyId,
        secretAccessKey:
          process.env.S3_SECRET_ACCESS_KEY || savedS3Secret || defaultCfg.s3.secretAccessKey,
        forcePathStyle: parsed.s3?.forcePathStyle !== false,
      },
      webdav: {
        url: parsed.webdav?.url ?? defaultCfg.webdav.url,
        basePath: parsed.webdav?.basePath ?? defaultCfg.webdav.basePath,
        username: parsed.webdav?.username ?? defaultCfg.webdav.username,
        password: process.env.WEBDAV_PASSWORD || savedWebdavPass || defaultCfg.webdav.password,
      },
    };
  } catch {
    return defaultCfg;
  }
}

async function saveStorageConfigToDb(cfg: StoredStorageConfig): Promise<void> {
  const toPersist: StoredStorageConfig = {
    ...cfg,
    s3: {
      ...cfg.s3,
      secretAccessKey: cfg.s3.secretAccessKey ? encryptConfigSecret(cfg.s3.secretAccessKey) : '',
    },
    webdav: {
      ...cfg.webdav,
      password: cfg.webdav.password ? encryptConfigSecret(cfg.webdav.password) : '',
    },
  };
  const value = JSON.stringify(toPersist);
  const existing = await activeAdapter.queryOne<{ setting_key: string }>(
    "SELECT setting_key FROM app_settings WHERE setting_key = 'storage_config'"
  );
  if (existing) {
    await activeAdapter.execute(
      "UPDATE app_settings SET setting_value = ? WHERE setting_key = 'storage_config'",
      [value]
    );
  } else {
    await activeAdapter.execute(
      "INSERT INTO app_settings (setting_key, setting_value) VALUES ('storage_config', ?)",
      [value]
    );
  }
}

export async function initializeStorageFromDb(): Promise<void> {
  storageInitWarning = null;
  const cfg = await loadSavedStorageConfigFromDb();
  try {
    const provider = createStorageProvider(cfg);
    setActiveStorage(cfg, provider);
    // Run non-blocking first-boot check in the background; only sync if listing succeeded and was genuinely empty
    void provider
      .listPrefix('notebooks')
      .then((existingEntries) => {
        if (existingEntries.length === 0) {
          return syncAllNotebooksToStorage(provider, provider).catch(() => {});
        }
        return undefined;
      })
      .catch(() => {
        // Remote storage momentarily unreachable on boot; keep configured driver active without blocking startup
      });
  } catch (err) {
    const msg = (err as Error).message;
    if (cfg.driver === 's3' || cfg.driver === 'webdav') {
      storageInitWarning = `Konfiguriertes externes Speicher-Backend (${cfg.driver.toUpperCase()}) konnte beim Start nicht initialisiert werden (${msg}). Lokaler Speicher wird nicht als Ersatz verwendet – bitte Konfiguration bzw. Umgebungsvariablen prüfen.`;
      console.error(
        `Configured external storage driver (${cfg.driver}) failed to initialize; refusing silent fallback to local storage:`,
        msg
      );
      setActiveStorage(cfg, new StorageUnavailableProvider(cfg.driver, storageInitWarning));
      return;
    }
    throw err;
  }
}

export async function syncAllNotebooksToStorage(
  targetProvider: StorageProvider = getActiveStorageProvider(),
  sourceProvider: StorageProvider = getActiveStorageProvider()
): Promise<{
  notebooks: number;
  sections: number;
  pages: number;
  versions: number;
  attachments: number;
  bytes: number;
}> {
  let notebooksCount = 0;
  let sectionsCount = 0;
  let pagesCount = 0;
  let versionsCount = 0;
  let attachmentsCount = 0;
  let totalBytes = 0;

  const nbRows = await activeAdapter.queryAll<{ id: string }>('SELECT id FROM notebooks');
  for (const nb of nbRows) {
    await syncNotebookMetaToStorage(nb.id, targetProvider);
    notebooksCount += 1;

    const secRows = await activeAdapter.queryAll<{ id: string }>(
      'SELECT id FROM sections WHERE notebook_id = ?',
      [nb.id]
    );
    for (const sec of secRows) {
      await syncSectionMetaToStorage(sec.id, targetProvider);
      sectionsCount += 1;

      const pgRows = await activeAdapter.queryAll<{ id: string }>(
        'SELECT id FROM pages WHERE section_id = ?',
        [sec.id]
      );
      for (const pg of pgRows) {
        await syncPageToStorage(pg.id, targetProvider);
        pagesCount += 1;

        const attRows = await listPageAttachmentsRaw(pg.id);
        for (const att of attRows) {
          const key = pageAttachmentKey(nb.id, sec.id, pg.id, att.stored_name);
          let binary: Buffer | null = null;
          if (sourceProvider !== targetProvider) {
            binary = await sourceProvider.getObject(key).catch(() => null);
          } else {
            const exists = await targetProvider.headObject(key).catch(() => null);
            if (exists) {
              const alreadyEncrypted =
                !targetProvider.encrypted ||
                !targetProvider.isObjectEncrypted ||
                (await targetProvider.isObjectEncrypted(key).catch(() => true));
              if (alreadyEncrypted) {
                attachmentsCount += 1;
                totalBytes += exists.size;
                continue;
              }
              // Legacy plaintext attachment on an encrypted S3/WebDAV backend -> read & re-encrypt in place
              binary = await targetProvider.getObject(key).catch(() => null);
            }
          }
          if (!binary) {
            try {
              const legacyPath = resolveSafeUploadPath(att.stored_name);
              if (fs.existsSync(legacyPath)) {
                binary = await fs.promises.readFile(legacyPath);
              }
            } catch {
              binary = null;
            }
          }
          if (binary) {
            await targetProvider.putObject(key, binary, att.mime_type || 'application/octet-stream');
            attachmentsCount += 1;
            totalBytes += binary.length;
          }
        }
      }
    }

    const verRows = await activeAdapter.queryAll<{
      id: string;
      version_number: number;
      snapshot_json: string;
    }>(
      'SELECT id, version_number, snapshot_json FROM notebook_versions WHERE notebook_id = ?',
      [nb.id]
    );
    for (const ver of verRows) {
      const vKey = notebookVersionKey(nb.id, Number(ver.version_number), ver.id);
      let snapStr = ver.snapshot_json || '';
      if (!snapStr && sourceProvider !== targetProvider) {
        const buf = await sourceProvider.getObject(vKey).catch(() => null);
        if (buf) snapStr = buf.toString('utf8');
      }
      if (snapStr) {
        await targetProvider.putObject(vKey, snapStr, 'application/json; charset=utf-8');
        versionsCount += 1;
        totalBytes += Buffer.byteLength(snapStr, 'utf8');
      }
    }
  }

  // After migrating/syncing all notebooks into the opaque encrypted Stealth Vault, wipe any legacy plaintext paths
  if (targetProvider.encrypted && targetProvider.cleanupLegacyPlaintextObjects) {
    await targetProvider.cleanupLegacyPlaintextObjects().catch(() => {});
  }

  return {
    notebooks: notebooksCount,
    sections: sectionsCount,
    pages: pagesCount,
    versions: versionsCount,
    attachments: attachmentsCount,
    bytes: totalBytes,
  };
}

export async function getStorageStatus(): Promise<StorageStatus> {
  const cfg = getActiveStorageConfig();
  const provider = getActiveStorageProvider();
  let entries: StorageEntryInfo[] = [];
  try {
    entries = await provider.listPrefix('notebooks');
  } catch {
    entries = [];
  }
  const nbIds = new Set<string>();
  let totalBytes = 0;
  for (const e of entries) {
    totalBytes += e.size;
    const parts = e.key.split('/');
    if (parts[0] === 'notebooks' && parts[1]) {
      nbIds.add(parts[1]);
    }
  }
  return {
    activeDriver: provider.driver,
    config: toPublicStorageConfig(cfg),
    resolvedLocalPath: resolveLocalStorageRoot(cfg.localSubdir),
    stats: {
      objectCount: entries.length,
      totalBytes,
      notebookFolderCount: nbIds.size,
    },
    envControlled: isStorageEnvControlled(),
    encryption: getStorageEncryptionStatus(provider.driver),
    initWarning: storageInitWarning,
  };
}

export async function listStorageTree(prefix = 'notebooks'): Promise<StorageEntryInfo[]> {
  const entries = await getActiveStorageProvider().listPrefix(prefix);
  return entries.slice(0, 500);
}

export async function testStorageConfig(
  input: StorageConfigInput
): Promise<{ ok: boolean; details: string }> {
  const merged = mergeStorageConfigInput(getActiveStorageConfig(), input);
  const candidate = createStorageProvider(merged);
  return candidate.testConnection();
}

export async function configureAndMigrateStorage(input: StorageConfigInput): Promise<{
  ok: boolean;
  details: string;
  migrated: {
    notebooks: number;
    sections: number;
    pages: number;
    versions: number;
    attachments: number;
    bytes: number;
  };
  status: StorageStatus;
}> {
  if (isStorageEnvControlled()) {
    throw new Error('Speicher-Backend wird über Umgebungsvariablen gesteuert und kann hier nicht überschrieben werden.');
  }
  const prevProvider = getActiveStorageProvider();
  const merged = mergeStorageConfigInput(getActiveStorageConfig(), input);
  const nextProvider = createStorageProvider(merged);
  const testRes = await nextProvider.testConnection();

  let migrated = {
    notebooks: 0,
    sections: 0,
    pages: 0,
    versions: 0,
    attachments: 0,
    bytes: 0,
  };
  if (input.migrateExisting !== false) {
    migrated = await syncAllNotebooksToStorage(nextProvider, prevProvider);
  }

  await saveStorageConfigToDb(merged);
  setActiveStorage(merged, nextProvider);
  storageInitWarning = null;
  const status = await getStorageStatus();
  return { ok: true, details: testRes.details, migrated, status };
}

export async function syncCurrentStorage(): Promise<{
  ok: boolean;
  synced: {
    notebooks: number;
    sections: number;
    pages: number;
    versions: number;
    attachments: number;
    bytes: number;
  };
  status: StorageStatus;
}> {
  const synced = await syncAllNotebooksToStorage(
    getActiveStorageProvider(),
    getActiveStorageProvider()
  );
  const status = await getStorageStatus();
  return { ok: true, synced, status };
}

// =========================================================
// 2FA (TOTP) & PASSKEYS (WEBAUTHN) PERSISTENCE
// =========================================================

export interface StoredTotpRow {
  user_id: string;
  secret: string;
  enabled: number;
  last_used_step: number | null;
  recovery_codes_json: string;
  created_at: string;
  enabled_at: string | null;
}

export interface StoredPasskeyRow {
  id: string;
  user_id: string;
  name: string;
  public_key: string;
  counter: number;
  device_type: string;
  backed_up: number;
  transports_json: string;
  created_at: string;
  last_used_at: string | null;
}

export async function getUserTotpRow(userId: string): Promise<StoredTotpRow | undefined> {
  return activeAdapter.queryOne<StoredTotpRow>(
    'SELECT * FROM user_totp WHERE user_id = ?',
    [userId]
  );
}

export async function upsertPendingTotp(userId: string, secret: string): Promise<void> {
  const existing = await getUserTotpRow(userId);
  const now = nowIso();
  if (existing) {
    await activeAdapter.execute(
      `UPDATE user_totp
       SET secret = ?, enabled = 0, last_used_step = NULL, recovery_codes_json = '[]', created_at = ?, enabled_at = NULL
       WHERE user_id = ?`,
      [secret, now, userId]
    );
  } else {
    await activeAdapter.execute(
      `INSERT INTO user_totp (user_id, secret, enabled, last_used_step, recovery_codes_json, created_at, enabled_at)
       VALUES (?, ?, 0, NULL, '[]', ?, NULL)`,
      [userId, secret, now]
    );
  }
}

export async function enableUserTotp(
  userId: string,
  hashedRecoveryCodes: string[],
  lastUsedStep: number
): Promise<void> {
  await activeAdapter.execute(
    `UPDATE user_totp
     SET enabled = 1, last_used_step = ?, recovery_codes_json = ?, enabled_at = ?
     WHERE user_id = ?`,
    [lastUsedStep, JSON.stringify(hashedRecoveryCodes), nowIso(), userId]
  );
}

export async function updateTotpLastUsedStep(userId: string, step: number): Promise<void> {
  await activeAdapter.execute(
    'UPDATE user_totp SET last_used_step = ? WHERE user_id = ?',
    [step, userId]
  );
}

export async function updateTotpRecoveryCodes(
  userId: string,
  hashedRecoveryCodes: string[]
): Promise<void> {
  await activeAdapter.execute(
    'UPDATE user_totp SET recovery_codes_json = ? WHERE user_id = ?',
    [JSON.stringify(hashedRecoveryCodes), userId]
  );
}

export async function deleteUserTotp(userId: string): Promise<void> {
  await activeAdapter.execute('DELETE FROM user_totp WHERE user_id = ?', [userId]);
}

function toPublicPasskey(row: StoredPasskeyRow): PasskeyPublic {
  let transports: string[] = [];
  try {
    const parsed = JSON.parse(row.transports_json || '[]');
    if (Array.isArray(parsed)) {
      transports = parsed.filter((t): t is string => typeof t === 'string');
    }
  } catch {
    transports = [];
  }
  return {
    id: row.id,
    name: row.name,
    deviceType: row.device_type,
    backedUp: Boolean(row.backed_up),
    transports,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

export async function listUserPasskeysRaw(userId: string): Promise<StoredPasskeyRow[]> {
  return activeAdapter.queryAll<StoredPasskeyRow>(
    'SELECT * FROM user_passkeys WHERE user_id = ? ORDER BY created_at DESC',
    [userId]
  );
}

export async function listUserPasskeysPublic(userId: string): Promise<PasskeyPublic[]> {
  const rows = await listUserPasskeysRaw(userId);
  return rows.map(toPublicPasskey);
}

export async function findPasskeyById(credentialId: string): Promise<StoredPasskeyRow | undefined> {
  return activeAdapter.queryOne<StoredPasskeyRow>(
    'SELECT * FROM user_passkeys WHERE id = ?',
    [credentialId]
  );
}

export async function createUserPasskey(input: {
  id: string;
  userId: string;
  name: string;
  publicKeyBase64Url: string;
  counter: number;
  deviceType: string;
  backedUp: boolean;
  transports: string[];
}): Promise<PasskeyPublic> {
  const now = nowIso();
  await activeAdapter.execute(
    `INSERT INTO user_passkeys (id, user_id, name, public_key, counter, device_type, backed_up, transports_json, created_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    [
      input.id,
      input.userId,
      input.name.trim() || 'Passkey',
      input.publicKeyBase64Url,
      input.counter,
      input.deviceType,
      input.backedUp ? 1 : 0,
      JSON.stringify(input.transports),
      now,
    ]
  );
  return {
    id: input.id,
    name: input.name.trim() || 'Passkey',
    deviceType: input.deviceType,
    backedUp: input.backedUp,
    transports: input.transports,
    createdAt: now,
    lastUsedAt: null,
  };
}

export async function updatePasskeyUsage(
  credentialId: string,
  newCounter: number,
  backedUp?: boolean
): Promise<void> {
  if (backedUp !== undefined) {
    await activeAdapter.execute(
      'UPDATE user_passkeys SET counter = ?, backed_up = ?, last_used_at = ? WHERE id = ?',
      [newCounter, backedUp ? 1 : 0, nowIso(), credentialId]
    );
  } else {
    await activeAdapter.execute(
      'UPDATE user_passkeys SET counter = ?, last_used_at = ? WHERE id = ?',
      [newCounter, nowIso(), credentialId]
    );
  }
}

export async function deleteUserPasskey(credentialId: string, userId: string): Promise<boolean> {
  const res = await activeAdapter.execute(
    'DELETE FROM user_passkeys WHERE id = ? AND user_id = ?',
    [credentialId, userId]
  );
  return res.changes > 0;
}




