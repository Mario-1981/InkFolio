import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/browser';
import type {
  DatabaseStatus,
  DirectoryUser,
  Group,
  InkStroke,
  LoginResponse,
  Notebook,
  NotebookUserPermission,
  NotebookVersionDetail,
  NotebookVersionMeta,
  NotePage,
  OsmSearchResult,
  PageAttachment,
  PaperStyle,
  PasskeyPublic,
  PermissionLevel,
  Section,
  SharedViewPayload,
  ShareLink,
  ShareTargetType,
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
  UserSecurityStatus,
  UserSharePermission,
} from '../types.ts';

// Session token lives strictly in JS memory (never localStorage or sessionStorage)
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { error: text };
    }
  }
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Fehler (HTTP ${res.status})`);
  }
  return data as T;
}

export const api = {
  // Auth & Setup
  getAuthStatus: () =>
    request<{ initialized: boolean; ssoProviders: SsoProviderPublic[]; callbackUrl: string }>(
      '/api/auth/status'
    ),

  setupInitialAdmin: (username: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  login: (username: string, password: string) =>
    request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  verifyLogin2fa: (mfaToken: string, code: string) =>
    request<{
      token: string;
      user: User;
      usedRecoveryCode?: boolean;
      remainingRecoveryCodes?: number;
    }>('/api/auth/login/2fa', {
      method: 'POST',
      body: JSON.stringify({ mfaToken, code }),
    }),

  getMe: () => request<{ user: User }>('/api/auth/me'),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean; token: string; user: User }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  getSecurityStatus: () => request<UserSecurityStatus>('/api/auth/security'),

  setup2fa: () =>
    request<{ qrDataUrl: string; manualSecret: string; otpauthUrl: string }>(
      '/api/auth/2fa/setup',
      { method: 'POST' }
    ),

  verify2faSetup: (code: string) =>
    request<{ ok: boolean; recoveryCodes: string[] }>('/api/auth/2fa/verify-setup', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  disable2fa: (payload: { currentPassword?: string; code: string }) =>
    request<{ ok: boolean }>('/api/auth/2fa/disable', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  regenerateRecoveryCodes: (code: string) =>
    request<{ ok: boolean; recoveryCodes: string[] }>('/api/auth/2fa/recovery-codes/regenerate', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  getPasskeyRegisterOptions: () =>
    request<{ options: PublicKeyCredentialCreationOptionsJSON }>(
      '/api/auth/passkeys/register/options',
      { method: 'POST' }
    ),

  verifyPasskeyRegister: (response: RegistrationResponseJSON, name: string) =>
    request<{ ok: boolean; passkey: PasskeyPublic }>('/api/auth/passkeys/register/verify', {
      method: 'POST',
      body: JSON.stringify({ response, name }),
    }),

  deletePasskey: (id: string) =>
    request<{ ok: boolean }>(`/api/auth/passkeys/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getPasskeyLoginOptions: (username?: string) =>
    request<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON }>(
      '/api/auth/passkeys/login/options',
      {
        method: 'POST',
        body: JSON.stringify({ username: username || '' }),
      }
    ),

  verifyPasskeyLogin: (challengeId: string, response: AuthenticationResponseJSON) =>
    request<{ token: string; user: User }>('/api/auth/passkeys/login/verify', {
      method: 'POST',
      body: JSON.stringify({ challengeId, response }),
    }),

  getSsoAuthUrl: (providerId: string) =>
    request<{ url: string }>(`/api/auth/sso/${encodeURIComponent(providerId)}/url`),

  // Notebooks / Sections / Pages
  listNotebooks: () => request<{ notebooks: Notebook[] }>('/api/notebooks'),

  createNotebook: (name: string, color: string) =>
    request<{ notebook: Notebook }>('/api/notebooks', {
      method: 'POST',
      body: JSON.stringify({ name, color }),
    }),

  updateNotebook: (id: string, name: string, color: string) =>
    request<{ ok: boolean }>(`/api/notebooks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name, color }),
    }),

  applyNotebookBackground: (id: string, backgroundColor: string | null) =>
    request<{ ok: boolean; updatedPageIds: string[] }>(
      `/api/notebooks/${encodeURIComponent(id)}/background`,
      {
        method: 'PATCH',
        body: JSON.stringify({ backgroundColor }),
      }
    ),

  deleteNotebook: (id: string) =>
    request<{ ok: boolean }>(`/api/notebooks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listSections: (notebookId: string) =>
    request<{
      sections: Section[];
      permission: PermissionLevel;
      notebookPermission: PermissionLevel | null;
    }>(`/api/notebooks/${encodeURIComponent(notebookId)}/sections`),

  createSection: (notebookId: string, name: string, color: string) =>
    request<{ section: Section }>(`/api/notebooks/${encodeURIComponent(notebookId)}/sections`, {
      method: 'POST',
      body: JSON.stringify({ name, color }),
    }),

  updateSection: (id: string, name: string, color: string) =>
    request<{ ok: boolean }>(`/api/sections/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name, color }),
    }),

  deleteSection: (id: string) =>
    request<{ ok: boolean }>(`/api/sections/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listPages: (sectionId: string) =>
    request<{ pages: NotePage[]; sectionPermission: PermissionLevel | null }>(
      `/api/sections/${encodeURIComponent(sectionId)}/pages`
    ),

  createPage: (sectionId: string, title: string, paperStyle: PaperStyle = 'ruled') =>
    request<{ page: NotePage }>(`/api/sections/${encodeURIComponent(sectionId)}/pages`, {
      method: 'POST',
      body: JSON.stringify({ title, paperStyle }),
    }),

  getPageDetail: (pageId: string) =>
    request<{
      page: NotePage;
      blocks: TextBlock[];
      strokes: InkStroke[];
      attachments: PageAttachment[];
      permission: PermissionLevel;
      maxUploadSizeMb: number;
    }>(`/api/pages/${encodeURIComponent(pageId)}`),

  updatePage: (
    pageId: string,
    patch: { title?: string; paperStyle?: PaperStyle; backgroundColor?: string | null }
  ) =>
    request<{ page: NotePage }>(`/api/pages/${encodeURIComponent(pageId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deletePage: (pageId: string) =>
    request<{ ok: boolean }>(`/api/pages/${encodeURIComponent(pageId)}`, {
      method: 'DELETE',
    }),

  upsertBlock: (pageId: string, block: Omit<TextBlock, 'updatedAt'>) =>
    request<{ block: TextBlock }>(
      `/api/pages/${encodeURIComponent(pageId)}/blocks/${encodeURIComponent(block.id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(block),
      }
    ),

  deleteBlock: (pageId: string, blockId: string) =>
    request<{ ok: boolean }>(
      `/api/pages/${encodeURIComponent(pageId)}/blocks/${encodeURIComponent(blockId)}`,
      { method: 'DELETE' }
    ),

  addStroke: (pageId: string, stroke: Omit<InkStroke, 'createdBy' | 'createdAt'>) =>
    request<{ stroke: InkStroke }>(`/api/pages/${encodeURIComponent(pageId)}/strokes`, {
      method: 'POST',
      body: JSON.stringify(stroke),
    }),

  deleteStrokes: (pageId: string, strokeIds: string[]) =>
    request<{ ok: boolean }>(`/api/pages/${encodeURIComponent(pageId)}/strokes/delete`, {
      method: 'POST',
      body: JSON.stringify({ strokeIds }),
    }),

  clearStrokes: (pageId: string) =>
    request<{ ok: boolean }>(`/api/pages/${encodeURIComponent(pageId)}/strokes`, {
      method: 'DELETE',
    }),

  search: (q: string) =>
    request<{
      results: {
        pageId: string;
        title: string;
        sectionId: string;
        sectionName: string;
        notebookId: string;
        notebookName: string;
        snippet: string;
      }[];
    }>(`/api/search?q=${encodeURIComponent(q)}`),

  // Trash Bin & Retention Settings
  listTrash: () =>
    request<{ items: TrashItem[]; retentionDays: number }>('/api/trash'),

  restoreTrashItem: (entityType: TrashEntityType, id: string) =>
    request<{
      ok: boolean;
      restored: { notebookId: string; sectionId?: string; pageId?: string };
    }>(`/api/trash/${encodeURIComponent(entityType)}/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    }),

  permanentlyDeleteTrashItem: (entityType: TrashEntityType, id: string) =>
    request<{ ok: boolean }>(
      `/api/trash/${encodeURIComponent(entityType)}/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  emptyTrash: () =>
    request<{ ok: boolean; deletedCount: number }>('/api/trash/empty', {
      method: 'POST',
    }),

  getTrashSettings: () => request<TrashSettings>('/api/settings/trash'),

  adminSetTrashSettings: (retentionDays: number) =>
    request<TrashSettings>('/api/admin/settings/trash', {
      method: 'PUT',
      body: JSON.stringify({ retentionDays }),
    }),

  // Attachments & Upload Limits
  getUploadSettings: () => request<UploadSettings>('/api/settings/upload'),

  adminSetUploadSettings: (maxUploadSizeMb: number) =>
    request<UploadSettings>('/api/admin/settings/upload', {
      method: 'PUT',
      body: JSON.stringify({ maxUploadSizeMb }),
    }),

  uploadAttachment: async (
    pageId: string,
    file: File,
    x: number,
    y: number
  ): Promise<{ attachment: PageAttachment }> => {
    const headers = new Headers({
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name || 'datei'),
      'X-File-Mime': file.type || 'application/octet-stream',
      'X-Pos-X': String(Math.round(x)),
      'X-Pos-Y': String(Math.round(y)),
    });
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}/attachments`, {
      method: 'POST',
      headers,
      body: file,
    });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        data = { error: text };
      }
    }
    if (!res.ok) {
      throw new Error(typeof data.error === 'string' ? data.error : `Upload fehlgeschlagen (HTTP ${res.status})`);
    }
    return data as { attachment: PageAttachment };
  },

  updateAttachmentLayout: (
    pageId: string,
    attId: string,
    layout: {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      bgColor?: string | null;
      bgOpacity?: number;
      locked?: boolean;
      zIndex?: number;
    }
  ) =>
    request<{ attachment: PageAttachment }>(
      `/api/pages/${encodeURIComponent(pageId)}/attachments/${encodeURIComponent(attId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(layout),
      }
    ),

  deleteAttachment: (pageId: string, attId: string) =>
    request<{ ok: boolean }>(
      `/api/pages/${encodeURIComponent(pageId)}/attachments/${encodeURIComponent(attId)}`,
      { method: 'DELETE' }
    ),

  // Sharing with Users & Shareable Links
  listUserDirectory: () => request<{ users: DirectoryUser[] }>('/api/users/directory'),

  getNotebookUserPermissions: (notebookId: string) =>
    request<{ userPermissions: NotebookUserPermission[]; canManage: boolean }>(
      `/api/notebooks/${encodeURIComponent(notebookId)}/user-permissions`
    ),

  setNotebookUserPermission: (
    notebookId: string,
    userId: string,
    permission: PermissionLevel
  ) =>
    request<{ userPermissions: NotebookUserPermission[] }>(
      `/api/notebooks/${encodeURIComponent(notebookId)}/user-permissions`,
      {
        method: 'PUT',
        body: JSON.stringify({ userId, permission }),
      }
    ),

  removeNotebookUserPermission: (notebookId: string, userId: string) =>
    request<{ ok: boolean }>(
      `/api/notebooks/${encodeURIComponent(notebookId)}/user-permissions/${encodeURIComponent(userId)}`,
      { method: 'DELETE' }
    ),

  getUserShares: (targetType: ShareTargetType, targetId: string) =>
    request<{ userPermissions: UserSharePermission[]; canManage: boolean; ownerId: string }>(
      `/api/shares/users?targetType=${encodeURIComponent(targetType)}&targetId=${encodeURIComponent(targetId)}`
    ),

  setUserShare: (
    targetType: ShareTargetType,
    targetId: string,
    userId: string,
    permission: PermissionLevel
  ) =>
    request<{ userPermissions: UserSharePermission[] }>('/api/shares/users', {
      method: 'PUT',
      body: JSON.stringify({ targetType, targetId, userId, permission }),
    }),

  removeUserShare: (targetType: ShareTargetType, targetId: string, userId: string) =>
    request<{ ok: boolean }>(
      `/api/shares/users/${encodeURIComponent(targetType)}/${encodeURIComponent(targetId)}/${encodeURIComponent(userId)}`,
      { method: 'DELETE' }
    ),

  listShareLinks: (targetType: ShareTargetType, targetId: string) =>
    request<{ links: ShareLink[] }>(
      `/api/share-links?targetType=${encodeURIComponent(targetType)}&targetId=${encodeURIComponent(targetId)}`
    ),

  createShareLink: (payload: {
    targetType: ShareTargetType;
    targetId: string;
    password?: string;
    expiresInHours?: number;
  }) =>
    request<{ link: ShareLink }>('/api/share-links', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteShareLink: (id: string) =>
    request<{ ok: boolean }>(`/api/share-links/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getPublicShare: (token: string) =>
    request<{
      requiresPassword: boolean;
      targetType?: ShareTargetType;
      data?: SharedViewPayload;
    }>(`/api/public/share/${encodeURIComponent(token)}`),

  unlockPublicShare: (token: string, password: string) =>
    request<{ requiresPassword: false; data: SharedViewPayload }>(
      `/api/public/share/${encodeURIComponent(token)}/unlock`,
      {
        method: 'POST',
        body: JSON.stringify({ password }),
      }
    ),

  // Notebook Version History
  listNotebookVersions: (notebookId: string) =>
    request<{ versions: NotebookVersionMeta[]; permission: PermissionLevel }>(
      `/api/notebooks/${encodeURIComponent(notebookId)}/versions`
    ),

  getNotebookVersionDetail: (notebookId: string, versionId: string) =>
    request<{ version: NotebookVersionDetail }>(
      `/api/notebooks/${encodeURIComponent(notebookId)}/versions/${encodeURIComponent(versionId)}`
    ),

  createNotebookVersion: (notebookId: string, label?: string) =>
    request<{ version: NotebookVersionMeta }>(
      `/api/notebooks/${encodeURIComponent(notebookId)}/versions`,
      {
        method: 'POST',
        body: JSON.stringify({ label: label ?? '' }),
      }
    ),

  restoreNotebookVersion: (notebookId: string, versionId: string, pageId?: string) =>
    request<{
      ok: boolean;
      restoredSectionIds: string[];
      restoredPageIds: string[];
      backupVersion: NotebookVersionMeta | null;
    }>(
      `/api/notebooks/${encodeURIComponent(notebookId)}/versions/${encodeURIComponent(versionId)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify(pageId ? { pageId } : {}),
      }
    ),

  deleteNotebookVersion: (notebookId: string, versionId: string) =>
    request<{ ok: boolean }>(
      `/api/notebooks/${encodeURIComponent(notebookId)}/versions/${encodeURIComponent(versionId)}`,
      {
        method: 'DELETE',
      }
    ),

  // Admin: Users
  adminListUsers: () => request<{ users: User[] }>('/api/admin/users'),

  adminCreateUser: (payload: {
    username: string;
    displayName: string;
    email?: string;
    password: string;
    role: UserRole;
  }) =>
    request<{ user: User }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateUser: (
    id: string,
    patch: { displayName?: string; email?: string | null; role?: UserRole; active?: boolean; password?: string }
  ) =>
    request<{ user: User }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  adminDeleteUser: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  adminResetUser2fa: (id: string) =>
    request<{ ok: boolean; user: User }>(`/api/admin/users/${encodeURIComponent(id)}/reset-2fa`, {
      method: 'POST',
    }),

  // Admin: Groups & Permissions
  adminListGroups: () => request<{ groups: Group[] }>('/api/admin/groups'),

  adminCreateGroup: (name: string, description: string) =>
    request<{ group: Group }>('/api/admin/groups', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    }),

  adminUpdateGroup: (id: string, name: string, description: string) =>
    request<{ group: Group }>(`/api/admin/groups/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name, description }),
    }),

  adminSetGroupMembers: (groupId: string, userIds: string[]) =>
    request<{ ok: boolean }>(`/api/admin/groups/${encodeURIComponent(groupId)}/members`, {
      method: 'PUT',
      body: JSON.stringify({ userIds }),
    }),

  adminDeleteGroup: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/groups/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  adminSetNotebookPermissions: (
    notebookId: string,
    permissions: { groupId: string; permission: PermissionLevel }[]
  ) =>
    request<{ ok: boolean }>(
      `/api/admin/notebooks/${encodeURIComponent(notebookId)}/permissions`,
      {
        method: 'PUT',
        body: JSON.stringify({ permissions }),
      }
    ),

  // Admin: SSO
  adminListSso: () =>
    request<{ providers: SsoProviderAdmin[]; callbackUrl: string }>('/api/admin/sso'),

  adminDiscoverOidc: (issuerUrl: string) =>
    request<{
      issuerUrl: string;
      authorizationUrl: string;
      tokenUrl: string;
      userInfoUrl: string;
    }>('/api/admin/sso/discover', {
      method: 'POST',
      body: JSON.stringify({ issuerUrl }),
    }),

  adminSaveSso: (payload: {
    id?: string;
    name: string;
    providerType: SsoProviderAdmin['providerType'];
    issuerUrl: string;
    authorizationUrl: string;
    tokenUrl: string;
    userInfoUrl: string;
    clientId: string;
    clientSecret?: string;
    scopes: string;
    autoProvision: boolean;
    defaultGroupId: string | null;
    enabled: boolean;
  }) =>
    request<{ provider: SsoProviderAdmin }>('/api/admin/sso', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminDeleteSso: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/sso/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Admin: Database & MariaDB Migration
  adminGetDatabaseStatus: () => request<{ status: DatabaseStatus }>('/api/admin/database'),

  adminTestMariaDb: (creds: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    ssl: boolean;
  }) =>
    request<{ ok: boolean; version: string }>('/api/admin/database/test-mariadb', {
      method: 'POST',
      body: JSON.stringify(creds),
    }),

  adminMigrateToMariaDb: (creds: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    ssl: boolean;
  }) =>
    request<{
      ok: boolean;
      migratedRows: Record<string, number>;
      serverVersion: string;
      status: DatabaseStatus;
    }>('/api/admin/database/migrate-mariadb', {
      method: 'POST',
      body: JSON.stringify(creds),
    }),

  adminSwitchToSqlite: () =>
    request<{ ok: boolean; status: DatabaseStatus }>('/api/admin/database/switch-sqlite', {
      method: 'POST',
    }),

  adminExportMariaDbSql: async (): Promise<string> => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/admin/database/export-mariadb-sql', { headers });
    if (!res.ok) throw new Error('Export fehlgeschlagen');
    return res.text();
  },

  // Admin: Pluggable Folder Storage (Local / S3 / WebDAV)
  adminGetStorageStatus: () => request<{ status: StorageStatus }>('/api/admin/storage'),

  adminListStorageTree: (prefix = 'notebooks') =>
    request<{ entries: StorageEntryInfo[] }>(
      `/api/admin/storage/tree?prefix=${encodeURIComponent(prefix)}`
    ),

  adminTestStorage: (input: StorageConfigInput) =>
    request<{ ok: boolean; details: string }>('/api/admin/storage/test', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  adminConfigureStorage: (input: StorageConfigInput) =>
    request<{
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
    }>('/api/admin/storage/configure', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  adminSyncStorage: () =>
    request<{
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
    }>('/api/admin/storage/sync', {
      method: 'POST',
    }),

  // OpenStreetMap Place Search
  searchOsmPlaces: (query: string) =>
    request<{ results: OsmSearchResult[] }>(
      `/api/osm/search?q=${encodeURIComponent(query)}`
    ),
};
