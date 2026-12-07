export type UserRole = 'admin' | 'member';

export interface User {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  role: UserRole;
  authProvider: 'local' | 'sso';
  ssoSubject: string | null;
  active: boolean;
  createdAt: string;
  groups?: { id: string; name: string }[];
  totpEnabled?: boolean;
  passkeyCount?: number;
}

export interface Group {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  memberIds: string[];
}

export type PermissionLevel = 'read' | 'write' | 'admin';

export interface NotebookPermission {
  notebookId: string;
  groupId: string;
  groupName?: string;
  permission: PermissionLevel;
}

export type ShareTargetType = 'notebook' | 'section' | 'page';

export interface Notebook {
  id: string;
  name: string;
  color: string;
  backgroundColor?: string | null;
  ownerId: string;
  ownerName?: string;
  isSharedWithMe?: boolean;
  isSharedByMe?: boolean;
  sharedScope?: ShareTargetType;
  sharedUserCount?: number;
  sharedGroupNames?: string[];
  myPermission?: PermissionLevel | null;
  createdAt: string;
  updatedAt: string;
  permissions?: NotebookPermission[];
}

export interface Section {
  id: string;
  notebookId: string;
  name: string;
  color: string;
  sortOrder: number;
  isSharedWithMe?: boolean;
  isSharedByMe?: boolean;
  sharedUserCount?: number;
  sharedScope?: 'notebook' | 'section' | 'page';
  ownerName?: string;
  myPermission?: PermissionLevel | null;
  createdAt: string;
  updatedAt: string;
}

export type PaperStyle = 'blank' | 'ruled' | 'grid' | 'dotted';

export interface NotePage {
  id: string;
  sectionId: string;
  title: string;
  paperStyle: PaperStyle;
  backgroundColor?: string | null;
  sortOrder: number;
  isSharedWithMe?: boolean;
  isSharedByMe?: boolean;
  sharedUserCount?: number;
  sharedScope?: 'notebook' | 'section' | 'page';
  ownerName?: string;
  myPermission?: PermissionLevel | null;
  createdAt: string;
  updatedAt: string;
}

export interface TextBlock {
  id: string;
  pageId: string;
  x: number;
  y: number;
  width: number;
  content: string;
  blockType: 'note' | 'checklist' | 'code' | 'markdown' | 'map';
  bgColor?: string | null;
  bgOpacity?: number;
  locked?: boolean;
  zIndex?: number;
  updatedAt: string;
}

export interface InkPoint {
  x: number;
  y: number;
  p: number; // pressure 0.05..1.0
  t: number; // relative timestamp ms
}

export const SHAPE_TOOL_IDS = [
  'line',
  'arrow',
  'double_arrow',
  'rect',
  'rounded_rect',
  'ellipse',
  'triangle',
  'right_triangle',
  'diamond',
  'pentagon',
  'hexagon',
  'arrow_right',
  'arrow_left',
  'arrow_up',
  'arrow_down',
  'star_4',
  'star_5',
  'star_6',
  'heart',
  'lightning',
  'callout_rect',
  'callout_oval',
  'callout_cloud',
] as const;

export type ShapeToolType = (typeof SHAPE_TOOL_IDS)[number];

export const ALL_INK_TOOL_TYPES = [
  'pen',
  'fountain',
  'highlighter',
  ...SHAPE_TOOL_IDS,
] as const;

export type InkToolType = (typeof ALL_INK_TOOL_TYPES)[number];

const SHAPE_TOOL_SET = new Set<string>(SHAPE_TOOL_IDS);

export function isShapeTool(tool: string): tool is ShapeToolType {
  return SHAPE_TOOL_SET.has(tool);
}

export interface InkStroke {
  id: string;
  pageId: string;
  tool: InkToolType;
  color: string;
  size: number;
  opacity: number;
  points: InkPoint[];
  createdBy: string;
  createdAt: string;
}

export type AttachmentKind = 'image' | 'video' | 'pdf' | 'file';

export interface PageAttachment {
  id: string;
  pageId: string;
  filename: string;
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
  mediaUrl: string;
  downloadUrl: string;
  createdBy: string;
  createdAt: string;
}

export interface NotebookUserPermission {
  notebookId: string;
  userId: string;
  username: string;
  displayName: string;
  permission: PermissionLevel;
}

export interface UserSharePermission {
  targetType: ShareTargetType;
  targetId: string;
  userId: string;
  username: string;
  displayName: string;
  permission: PermissionLevel;
}

export interface DirectoryUser {
  id: string;
  username: string;
  displayName: string;
}

export interface ShareLink {
  id: string;
  token: string;
  targetType: ShareTargetType;
  targetId: string;
  permission: 'read';
  hasPassword: boolean;
  expiresAt: string | null;
  createdBy: string;
  createdAt: string;
  url: string;
}

export interface UploadSettings {
  maxUploadSizeMb: number;
}

export type TrashEntityType = 'notebook' | 'section' | 'page';

export interface TrashItem {
  id: string;
  entityType: TrashEntityType;
  name: string;
  color?: string;
  notebookId: string;
  notebookName: string;
  sectionId?: string;
  sectionName?: string;
  deletedAt: string;
  expiresAt: string;
  deletedBy: string | null;
  deletedByName?: string | null;
  childSummary?: string;
  canPermanentlyDelete: boolean;
}

export interface TrashSettings {
  retentionDays: number;
}

export interface PageDetail {
  page: NotePage;
  blocks: TextBlock[];
  strokes: InkStroke[];
  attachments: PageAttachment[];
}

export interface SsoProviderPublic {
  id: string;
  name: string;
  providerType: 'oidc' | 'entra' | 'keycloak' | 'authentik' | 'google' | 'github';
  enabled: boolean;
}

export interface SsoProviderAdmin extends SsoProviderPublic {
  issuerUrl: string;
  authorizationUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  clientId: string;
  hasClientSecret: boolean;
  scopes: string;
  autoProvision: boolean;
  defaultGroupId: string | null;
  createdAt: string;
}

export interface DatabaseStatus {
  activeEngine: 'sqlite' | 'mariadb';
  sqlitePath: string;
  sqliteSizeBytes: number;
  counts: {
    users: number;
    groups: number;
    notebooks: number;
    sections: number;
    pages: number;
    blocks: number;
    strokes: number;
    attachments: number;
  };
  mariadbConfig: {
    host: string;
    port: number;
    database: string;
    user: string;
    ssl: boolean;
    hasPassword: boolean;
    configuredViaEnv: boolean;
  };
}

export interface PresenceUser {
  userId: string;
  username: string;
  displayName: string;
  color: string;
  cursorX: number | null;
  cursorY: number | null;
  isDrawing: boolean;
}

export interface SharedNotebookPagePayload {
  page: NotePage;
  blocks: TextBlock[];
  strokes: InkStroke[];
  attachments: PageAttachment[];
}

export interface SharedViewPayload {
  targetType: ShareTargetType;
  notebookName: string;
  notebookColor: string;
  sectionName?: string;
  sections: {
    id: string;
    name: string;
    color: string;
    pages: SharedNotebookPagePayload[];
  }[];
  expiresAt: string | null;
}

export type NotebookVersionTrigger = 'manual' | 'auto' | 'pre_restore';

export interface NotebookVersionSummary {
  sectionCount: number;
  pageCount: number;
  blockCount: number;
  strokeCount: number;
  attachmentCount: number;
}

export interface NotebookVersionMeta {
  id: string;
  notebookId: string;
  versionNumber: number;
  label: string;
  triggerType: NotebookVersionTrigger;
  createdBy: string | null;
  createdByName: string;
  createdAt: string;
  summary: NotebookVersionSummary;
}

export interface NotebookVersionPagePreview {
  id: string;
  title: string;
  paperStyle: PaperStyle;
  backgroundColor: string | null;
  blockCount: number;
  strokeCount: number;
  attachmentCount: number;
  blocks: {
    id: string;
    blockType: TextBlock['blockType'];
    content: string;
  }[];
  attachmentNames: string[];
  statusVsLive: 'same' | 'modified' | 'missing_in_live';
}

export interface NotebookVersionSectionPreview {
  id: string;
  name: string;
  color: string;
  statusVsLive: 'same' | 'modified' | 'missing_in_live';
  pages: NotebookVersionPagePreview[];
}

export interface NotebookVersionDetail extends NotebookVersionMeta {
  notebookName: string;
  notebookColor: string;
  backgroundColor: string | null;
  sections: NotebookVersionSectionPreview[];
  diffSummary: {
    pagesOnlyInVersion: number;
    pagesOnlyInLive: number;
    pagesModified: number;
  };
}

export type StorageDriverType = 'local' | 's3' | 'webdav';

export interface StorageConfigPublic {
  driver: StorageDriverType;
  localSubdir: string;
  s3: {
    endpoint: string;
    region: string;
    bucket: string;
    prefix: string;
    accessKeyId: string;
    hasSecretAccessKey: boolean;
    forcePathStyle: boolean;
  };
  webdav: {
    url: string;
    basePath: string;
    username: string;
    hasPassword: boolean;
  };
}

export interface StorageConfigInput {
  driver: StorageDriverType;
  localSubdir?: string;
  s3?: {
    endpoint: string;
    region: string;
    bucket: string;
    prefix?: string;
    accessKeyId: string;
    secretAccessKey?: string;
    forcePathStyle?: boolean;
  };
  webdav?: {
    url: string;
    basePath?: string;
    username: string;
    password?: string;
  };
  migrateExisting?: boolean;
}

export interface StorageEntryInfo {
  key: string;
  size: number;
  lastModified?: string;
}

export interface StorageEncryptionStatus {
  configured: boolean;
  active: boolean;
  algorithm: 'AES-256-GCM';
  keyFormat: 'hex-256' | 'base64-256' | 'passphrase-scrypt' | 'invalid' | 'none';
  appliesTo: ('s3' | 'webdav')[];
  error?: string;
}

export interface StorageStatus {
  activeDriver: StorageDriverType;
  config: StorageConfigPublic;
  resolvedLocalPath: string;
  stats: {
    objectCount: number;
    totalBytes: number;
    notebookFolderCount: number;
  };
  envControlled: boolean;
  encryption: StorageEncryptionStatus;
}

export interface PasskeyPublic {
  id: string;
  name: string;
  deviceType: string;
  backedUp: boolean;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface UserSecurityStatus {
  totpEnabled: boolean;
  totpEnabledAt: string | null;
  recoveryCodesRemaining: number;
  passkeys: PasskeyPublic[];
}

export type LoginResponse =
  | {
      mfaRequired?: false;
      token: string;
      user: User;
    }
  | {
      mfaRequired: true;
      mfaToken: string;
      username: string;
    };

export interface OsmSearchResult {
  displayName: string;
  lat: number;
  lon: number;
}
