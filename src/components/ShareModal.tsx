import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  FileText,
  Folder,
  Link2,
  Lock,
  Plus,
  Share2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  DirectoryUser,
  Notebook,
  NotePage,
  PermissionLevel,
  Section,
  ShareLink,
  ShareTargetType,
  User,
  UserSharePermission,
} from '../types.ts';

interface ShareModalProps {
  notebook: Notebook;
  section: Section | null;
  page: NotePage | null;
  initialScope?: ShareTargetType;
  notebookPermission: PermissionLevel | null;
  sectionPermission: PermissionLevel | null;
  pagePermission: PermissionLevel | null;
  currentUser: User;
  onClose: () => void;
  onChanged?: () => void;
}

const PERMISSION_LABELS: Record<PermissionLevel, string> = {
  read: 'Lesen',
  write: 'Schreiben',
  admin: 'Verwalten',
};

const SCOPE_LABELS: Record<ShareTargetType, string> = {
  notebook: 'Notizbuch',
  section: 'Abschnitt',
  page: 'Seite',
};

export function ShareModal({
  notebook,
  section,
  page,
  initialScope,
  notebookPermission,
  sectionPermission,
  pagePermission,
  currentUser,
  onClose,
  onChanged,
}: ShareModalProps) {
  const canAccessNotebookScope = notebookPermission !== null;
  const canAccessSectionScope = Boolean(section) && sectionPermission !== null;
  const canAccessPageScope = Boolean(page) && pagePermission !== null;

  const resolveInitialScope = (): ShareTargetType => {
    if (initialScope === 'page' && canAccessPageScope) return 'page';
    if (initialScope === 'section' && canAccessSectionScope) return 'section';
    if (initialScope === 'notebook' && canAccessNotebookScope) return 'notebook';
    if (canAccessNotebookScope) return 'notebook';
    if (canAccessSectionScope) return 'section';
    if (canAccessPageScope) return 'page';
    return 'notebook';
  };

  const [scope, setScope] = useState<ShareTargetType>(resolveInitialScope);
  const [tab, setTab] = useState<'users' | 'link'>('users');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // User sharing state
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [userPerms, setUserPerms] = useState<UserSharePermission[]>([]);
  const [canManageUsers, setCanManageUsers] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedPerm, setSelectedPerm] = useState<PermissionLevel>('write');
  const [loadingUsers, setLoadingUsers] = useState(true);

  // Link sharing state
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [expiresInHours, setExpiresInHours] = useState<number>(0);
  const [linkPassword, setLinkPassword] = useState('');
  const [creatingLink, setCreatingLink] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeTargetType: ShareTargetType =
    scope === 'page' && canAccessPageScope
      ? 'page'
      : scope === 'section' && canAccessSectionScope
        ? 'section'
        : canAccessNotebookScope
          ? 'notebook'
          : canAccessSectionScope
            ? 'section'
            : 'page';

  const activeTargetId =
    activeTargetType === 'page' && page
      ? page.id
      : activeTargetType === 'section' && section
        ? section.id
        : notebook.id;

  const activeTargetName =
    activeTargetType === 'page' && page
      ? page.title || 'Unbenannte Seite'
      : activeTargetType === 'section' && section
        ? section.name
        : notebook.name;

  const activeScopePermission: PermissionLevel | null =
    activeTargetType === 'page'
      ? pagePermission
      : activeTargetType === 'section'
        ? sectionPermission
        : notebookPermission;

  const canCreateLink = activeScopePermission === 'admin' || activeScopePermission === 'write';

  const loadUserShares = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const [dirRes, permRes] = await Promise.all([
        api.listUserDirectory(),
        api.getUserShares(activeTargetType, activeTargetId),
      ]);
      setDirectory(dirRes.users);
      setUserPerms(permRes.userPermissions);
      setCanManageUsers(permRes.canManage);
    } catch (err) {
      setUserPerms([]);
      setCanManageUsers(false);
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setLoadingUsers(false);
    }
  }, [activeTargetType, activeTargetId]);

  const loadLinks = useCallback(async () => {
    setLoadingLinks(true);
    try {
      const res = await api.listShareLinks(activeTargetType, activeTargetId);
      setLinks(res.links);
    } catch (err) {
      setLinks([]);
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setLoadingLinks(false);
    }
  }, [activeTargetId, activeTargetType]);

  useEffect(() => {
    setNotice(null);
    setSelectedUserId('');
    loadUserShares();
  }, [loadUserShares]);

  useEffect(() => {
    if (tab === 'link') {
      loadLinks();
    }
  }, [tab, loadLinks]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const availableUsers = directory.filter(
    (u) =>
      u.id !== currentUser.id &&
      u.id !== notebook.ownerId &&
      !userPerms.some((p) => p.userId === u.id)
  );

  const handleAddUserShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUserId) return;
    setNotice(null);
    try {
      const res = await api.setUserShare(
        activeTargetType,
        activeTargetId,
        selectedUserId,
        selectedPerm
      );
      setUserPerms(res.userPermissions);
      setSelectedUserId('');
      setNotice({
        kind: 'ok',
        text: `Freigabe für ${SCOPE_LABELS[activeTargetType]} wurde hinzugefügt.`,
      });
      onChanged?.();
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    }
  };

  const handleUpdateUserPerm = async (userId: string, perm: PermissionLevel) => {
    setNotice(null);
    try {
      const res = await api.setUserShare(activeTargetType, activeTargetId, userId, perm);
      setUserPerms(res.userPermissions);
      setNotice({ kind: 'ok', text: 'Berechtigung aktualisiert.' });
      onChanged?.();
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    }
  };

  const handleRemoveUserShare = async (userId: string) => {
    setNotice(null);
    try {
      await api.removeUserShare(activeTargetType, activeTargetId, userId);
      setUserPerms((prev) => prev.filter((p) => p.userId !== userId));
      setNotice({ kind: 'ok', text: 'Freigabe entfernt.' });
      onChanged?.();
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    }
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingLink(true);
    setNotice(null);
    try {
      const res = await api.createShareLink({
        targetType: activeTargetType,
        targetId: activeTargetId,
        password: linkPassword.trim() || undefined,
        expiresInHours: expiresInHours > 0 ? expiresInHours : undefined,
      });
      setLinks((prev) => [res.link, ...prev]);
      setLinkPassword('');
      setNotice({ kind: 'ok', text: 'Freigabelink wurde erstellt.' });
      try {
        await navigator.clipboard.writeText(res.link.url);
        setCopiedId(res.link.id);
        setTimeout(() => setCopiedId((id) => (id === res.link.id ? null : id)), 2000);
      } catch {
        // Clipboard permission might be unavailable inside some iframes
      }
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    } finally {
      setCreatingLink(false);
    }
  };

  const handleCopyLink = async (link: ShareLink) => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopiedId(link.id);
      setTimeout(() => setCopiedId((id) => (id === link.id ? null : id)), 2000);
    } catch {
      setNotice({ kind: 'err', text: 'Kopieren fehlgeschlagen. Bitte Link manuell markieren.' });
    }
  };

  const handleDeleteLink = async (id: string) => {
    setNotice(null);
    try {
      await api.deleteShareLink(id);
      setLinks((prev) => prev.filter((l) => l.id !== id));
      setNotice({ kind: 'ok', text: 'Freigabelink wurde widerrufen.' });
    } catch (err) {
      setNotice({ kind: 'err', text: (err as Error).message });
    }
  };

  const formatExpiry = (iso: string | null) => {
    if (!iso) return 'Kein Ablauf';
    const d = new Date(iso);
    if (d.getTime() < Date.now()) return 'Abgelaufen';
    return `Gültig bis ${new Intl.DateTimeFormat('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d)}`;
  };

  const scopeDescription =
    activeTargetType === 'notebook'
      ? `Alle Abschnitte und Seiten in „${notebook.name}“ werden freigegeben.`
      : activeTargetType === 'section'
        ? `Nur der Abschnitt „${activeTargetName}“ und seine Seiten werden freigegeben – andere Abschnitte bleiben privat.`
        : `Nur die Seite „${activeTargetName}“ wird freigegeben – alle anderen Seiten und Abschnitte bleiben privat.`;

  const sharedScopeBannerTitle =
    notebook.sharedScope === 'page'
      ? 'Geteilte Seite'
      : notebook.sharedScope === 'section'
        ? 'Geteilter Abschnitt'
        : 'Geteiltes Notizbuch';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xl max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#6B21A8]/10 text-[#6B21A8] dark:text-purple-400 flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                Teilen · {SCOPE_LABELS[activeTargetType]}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {notebook.name}
                {section ? ` / ${section.name}` : ''}
                {page ? ` / ${page.title}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Fine-Grained Scope Selector (Notebook / Section / Page) + Mode Switcher */}
        <div className="px-5 pt-4 space-y-3 shrink-0">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-1.5">
              Was möchtest du teilen?
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={!canAccessNotebookScope}
                onClick={() => setScope('notebook')}
                className={`px-2.5 py-2 rounded-xl border text-left transition-colors ${
                  !canAccessNotebookScope
                    ? 'opacity-40 cursor-not-allowed border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111318]'
                    : activeTargetType === 'notebook'
                      ? 'border-[#6B21A8] bg-purple-50/70 dark:bg-purple-950/40 text-slate-900 dark:text-white cursor-pointer'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-600 dark:text-slate-300 cursor-pointer'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <BookOpen className="w-3.5 h-3.5 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                  <span className="truncate">Notizbuch</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {notebook.name}
                </div>
              </button>

              <button
                type="button"
                disabled={!canAccessSectionScope}
                onClick={() => setScope('section')}
                className={`px-2.5 py-2 rounded-xl border text-left transition-colors ${
                  !canAccessSectionScope
                    ? 'opacity-40 cursor-not-allowed border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111318]'
                    : activeTargetType === 'section'
                      ? 'border-[#6B21A8] bg-purple-50/70 dark:bg-purple-950/40 text-slate-900 dark:text-white cursor-pointer'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-600 dark:text-slate-300 cursor-pointer'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Folder className="w-3.5 h-3.5 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                  <span className="truncate">Abschnitt</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {section ? section.name : 'Nicht verfügbar'}
                </div>
              </button>

              <button
                type="button"
                disabled={!canAccessPageScope}
                onClick={() => setScope('page')}
                className={`px-2.5 py-2 rounded-xl border text-left transition-colors ${
                  !canAccessPageScope
                    ? 'opacity-40 cursor-not-allowed border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111318]'
                    : activeTargetType === 'page'
                      ? 'border-[#6B21A8] bg-purple-50/70 dark:bg-purple-950/40 text-slate-900 dark:text-white cursor-pointer'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-600 dark:text-slate-300 cursor-pointer'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <FileText className="w-3.5 h-3.5 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                  <span className="truncate">Nur Seite</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {page ? page.title || 'Unbenannte Seite' : 'Keine Seite'}
                </div>
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
              {scopeDescription}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-[#111318] rounded-xl">
            <button
              type="button"
              onClick={() => {
                setTab('users');
                setNotice(null);
              }}
              className={`h-9 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                tab === 'users'
                  ? 'bg-white dark:bg-[#232735] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Mit Nutzern teilen</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('link');
                setNotice(null);
              }}
              className={`h-9 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                tab === 'link'
                  ? 'bg-white dark:bg-[#232735] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Link2 className="w-4 h-4" />
              <span>Als Link teilen</span>
            </button>
          </div>

          {notice && (
            <div
              role="status"
              className={`px-3.5 py-2.5 rounded-xl border text-xs ${
                notice.kind === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
              }`}
            >
              {notice.text}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto pane-scroll flex-1 space-y-5">
          {tab === 'users' ? (
            <>
              {notebook.isSharedWithMe && (
                <div className="px-3.5 py-2.5 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800/80 text-xs text-purple-900 dark:text-purple-200 flex items-start gap-2.5">
                  <Users className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-medium">
                      {sharedScopeBannerTitle} von {notebook.ownerName || 'einem anderen Benutzer'}
                    </div>
                    <div className="text-purple-700/90 dark:text-purple-300/90 mt-0.5">
                      Deine Berechtigung:{' '}
                      {PERMISSION_LABELS[activeScopePermission ?? notebook.myPermission ?? 'read']}
                      {notebook.sharedGroupNames && notebook.sharedGroupNames.length > 0
                        ? ` · Freigegeben über Gruppe: ${notebook.sharedGroupNames.join(', ')}`
                        : ''}
                    </div>
                  </div>
                </div>
              )}

              {canManageUsers ? (
                <form onSubmit={handleAddUserShare} className="space-y-2.5">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    {SCOPE_LABELS[activeTargetType]} „{activeTargetName}“ für Benutzer freigeben
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={selectedUserId}
                      onChange={(e) => setSelectedUserId(e.target.value)}
                      className="flex-1 h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Benutzer auswählen…</option>
                      {availableUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName} (@{u.username})
                        </option>
                      ))}
                    </select>
                    <select
                      value={selectedPerm}
                      onChange={(e) => setSelectedPerm(e.target.value as PermissionLevel)}
                      className="h-10 px-3 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                    >
                      <option value="read">Lesen</option>
                      <option value="write">Schreiben</option>
                      <option value="admin">Verwalten</option>
                    </select>
                    <button
                      type="submit"
                      disabled={!selectedUserId}
                      className="h-10 px-4 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] disabled:opacity-40 text-white text-sm font-medium flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Teilen</span>
                    </button>
                  </div>
                  {availableUsers.length === 0 && !loadingUsers && (
                    <p className="text-xs text-slate-400">
                      Alle aktiven Benutzer haben für diesen Bereich bereits eine direkte Freigabe
                      oder es wurden noch keine weiteren Benutzer im Admin-Bereich angelegt.
                    </p>
                  )}
                </form>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Nur Eigentümer oder Nutzer mit Verwaltungsrechten können Benutzer-Freigaben für{' '}
                  {activeTargetType === 'page'
                    ? 'diese Seite'
                    : activeTargetType === 'section'
                      ? 'diesen Abschnitt'
                      : 'dieses Notizbuch'}{' '}
                  bearbeiten.
                </p>
              )}

              {/* Current direct user shares for selected scope */}
              <div>
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  Direkte Benutzer-Freigaben ({SCOPE_LABELS[activeTargetType]})
                </h3>
                {loadingUsers ? (
                  <p className="text-xs text-slate-400 py-3">Freigaben werden geladen…</p>
                ) : userPerms.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-3 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5">
                    {activeTargetType === 'page'
                      ? 'Diese Seite ist derzeit nicht separat für einzelne Benutzer freigegeben.'
                      : activeTargetType === 'section'
                        ? 'Dieser Abschnitt ist derzeit nicht separat für einzelne Benutzer freigegeben.'
                        : 'Dieses Notizbuch ist derzeit nicht direkt für einzelne Benutzer freigegeben.'}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    {userPerms.map((p) => (
                      <div
                        key={p.userId}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white dark:bg-[#111318]"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                            {p.displayName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                            @{p.username}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {canManageUsers ? (
                            <>
                              <select
                                value={p.permission}
                                onChange={(e) =>
                                  handleUpdateUserPerm(
                                    p.userId,
                                    e.target.value as PermissionLevel
                                  )
                                }
                                className="h-8 px-2 rounded-lg bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
                              >
                                <option value="read">Lesen</option>
                                <option value="write">Schreiben</option>
                                <option value="admin">Verwalten</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => handleRemoveUserShare(p.userId)}
                                title="Freigabe entfernen"
                                className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <span className="text-xs text-slate-600 dark:text-slate-400">
                              {PERMISSION_LABELS[p.permission]}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Group permissions summary (notebook scope) */}
              {activeTargetType === 'notebook' &&
                notebook.permissions &&
                notebook.permissions.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                      Gruppen-Freigaben (über Administration verwaltet)
                    </h3>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                      {notebook.permissions.map((gp) => (
                        <div
                          key={gp.groupId}
                          className="px-3.5 py-2.5 flex items-center justify-between text-xs bg-white dark:bg-[#111318]"
                        >
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {gp.groupName || gp.groupId}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {PERMISSION_LABELS[gp.permission]}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </>
          ) : (
            <>
              {canCreateLink ? (
                <form
                  onSubmit={handleCreateLink}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#111318] space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Gültigkeitsdauer
                      </label>
                      <select
                        value={expiresInHours}
                        onChange={(e) => setExpiresInHours(Number(e.target.value))}
                        className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#161922] border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100"
                      >
                        <option value={0}>Kein Ablauf</option>
                        <option value={24}>24 Stunden</option>
                        <option value={168}>7 Tage</option>
                        <option value={720}>30 Tage</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Passwortschutz (optional)
                      </label>
                      <input
                        type="password"
                        value={linkPassword}
                        onChange={(e) => setLinkPassword(e.target.value)}
                        placeholder="Ohne Passwort leer lassen"
                        className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#161922] border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={creatingLink}
                    className="w-full h-10 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Link2 className="w-4 h-4" />
                    <span>
                      {creatingLink
                        ? 'Link wird erstellt…'
                        : activeTargetType === 'page'
                          ? 'Leselink für diese Seite erstellen'
                          : activeTargetType === 'section'
                            ? 'Leselink für diesen Abschnitt erstellen'
                            : 'Leselink für gesamtes Notizbuch erstellen'}
                    </span>
                  </button>
                </form>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Zum Erstellen von Freigabelinks sind Schreib- oder Verwaltungsrechte erforderlich.
                </p>
              )}

              {/* Active links list */}
              <div>
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  Aktive Freigabelinks ({SCOPE_LABELS[activeTargetType]})
                </h3>
                {loadingLinks ? (
                  <p className="text-xs text-slate-400 py-3">Links werden geladen…</p>
                ) : links.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-3 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5">
                    Noch kein Freigabelink für{' '}
                    {activeTargetType === 'page'
                      ? 'diese Seite'
                      : activeTargetType === 'section'
                        ? 'diesen Abschnitt'
                        : 'dieses Notizbuch'}{' '}
                    vorhanden.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {links.map((link) => (
                      <div
                        key={link.id}
                        className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111318] space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            readOnly
                            value={link.url}
                            onFocus={(e) => e.currentTarget.select()}
                            className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-slate-50 dark:bg-[#161922] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-700 dark:text-slate-200 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleCopyLink(link)}
                            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
                          >
                            {copiedId === link.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Kopiert</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Kopieren</span>
                              </>
                            )}
                          </button>
                          {canCreateLink && (
                            <button
                              type="button"
                              onClick={() => handleDeleteLink(link.id)}
                              title="Link widerrufen"
                              className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center justify-center cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>Nur Lesezugriff</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatExpiry(link.expiresAt)}</span>
                          {link.hasPassword && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300">
                                <Lock className="w-3 h-3" />
                                Passwortgeschützt
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
