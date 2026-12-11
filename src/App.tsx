import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  FileText,
  FolderPlus,
  History,
  LogOut,
  Menu,
  Moon,
  MoreVertical,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Sun,
  Trash2,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { api, setAuthToken } from './lib/api.ts';
import { useRealtimeSync } from './lib/useRealtimeSync.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { NoteCanvas } from './components/NoteCanvas.tsx';
import { AdminPanel } from './components/AdminPanel.tsx';
import { ShareModal } from './components/ShareModal.tsx';
import { SharedLinkView } from './components/SharedLinkView.tsx';
import { TrashModal } from './components/TrashModal.tsx';
import { VersionHistoryModal } from './components/VersionHistoryModal.tsx';
import { AccountSecurityModal } from './components/AccountSecurityModal.tsx';
import type {
  InkStroke,
  Notebook,
  NotePage,
  PageAttachment,
  PaperStyle,
  PermissionLevel,
  Section,
  ShareTargetType,
  SsoProviderPublic,
  TextBlock,
  TrashEntityType,
  User,
} from './types.ts';

const SWATCH_COLORS = [
  '#6B21A8',
  '#1D4ED8',
  '#0F766E',
  '#15803D',
  '#B45309',
  '#BE123C',
  '#334155',
];

const PERMISSION_SHORT_LABEL: Record<PermissionLevel, string> = {
  read: 'Nur Lesen',
  write: 'Bearbeiten',
  admin: 'Verwalten',
};

export default function App() {
  const shareRouteMatch = window.location.pathname.match(/^\/share\/([a-zA-Z0-9_-]+)\/?$/);
  const publicShareToken = shareRouteMatch ? shareRouteMatch[1] : null;

  const [booting, setBooting] = useState(!publicShareToken);
  const [authStatusError, setAuthStatusError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [ssoProviders, setSsoProviders] = useState<SsoProviderPublic[]>([]);
  const [ssoOnly, setSsoOnly] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('inkfolio_dark_mode');
      if (saved === 'true') return true;
      if (saved === 'false') return false;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });
  const [view, setView] = useState<'workspace' | 'admin'>('workspace');

  // Navigation hierarchy state
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [activeNotebookId, setActiveNotebookId] = useState<string | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [pages, setPages] = useState<NotePage[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);

  // Active page content
  const [activePage, setActivePage] = useState<NotePage | null>(null);
  const [blocks, setBlocks] = useState<TextBlock[]>([]);
  const [strokes, setStrokes] = useState<InkStroke[]>([]);
  const [attachments, setAttachments] = useState<PageAttachment[]>([]);
  const [maxUploadSizeMb, setMaxUploadSizeMb] = useState<number>(25);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [permission, setPermission] = useState<PermissionLevel>('write');
  const [notebookPermission, setNotebookPermission] = useState<PermissionLevel | null>('admin');
  const [sectionPermission, setSectionPermission] = useState<PermissionLevel | null>('admin');
  const [remotePreviews, setRemotePreviews] = useState<Record<string, InkStroke>>({});

  // UI overlays & quick-add drawers
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopSidebarVisible, setDesktopSidebarVisible] = useState(true);
  const [mobileHeaderMenuOpen, setMobileHeaderMenuOpen] = useState(false);
  const [addingNotebook, setAddingNotebook] = useState(false);
  const [newNotebookName, setNewNotebookName] = useState('');
  const [newNotebookColor, setNewNotebookColor] = useState('#6B21A8');
  const [addingSection, setAddingSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState('');
  const [newSectionColor, setNewSectionColor] = useState('#1D4ED8');
  const [shareOpen, setShareOpen] = useState(false);
  const [shareInitialScope, setShareInitialScope] = useState<ShareTargetType>('notebook');
  const [shareTargetOverride, setShareTargetOverride] = useState<{
    notebook: Notebook;
    section: Section | null;
    page: NotePage | null;
    notebookPermission: PermissionLevel | null;
    sectionPermission: PermissionLevel | null;
    pagePermission: PermissionLevel | null;
  } | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [accountSecurityOpen, setAccountSecurityOpen] = useState(false);
  const [trashCount, setTrashCount] = useState(0);
  const [trashRetentionDays, setTrashRetentionDays] = useState(30);
  const [versionHistoryTarget, setVersionHistoryTarget] = useState<{
    notebook: Notebook;
    notebookPermission: PermissionLevel | null;
  } | null>(null);
  const [adminInitialTab, setAdminInitialTab] = useState<'users' | 'database' | 'sso'>('users');
  const [renamingItem, setRenamingItem] = useState<{
    type: TrashEntityType;
    id: string;
    value: string;
    color?: string;
  } | null>(null);
  const [trashToast, setTrashToast] = useState<{
    entityType: TrashEntityType;
    id: string;
    name: string;
  } | null>(null);

  // Search modal
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    {
      pageId: string;
      title: string;
      sectionId: string;
      sectionName: string;
      notebookId: string;
      notebookName: string;
      snippet: string;
    }[]
  >([]);

  // Sync dark mode class on <html>, browser theme-color, and persist preference
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', darkMode ? '#151821' : '#6B21A8');
    }
    try {
      window.localStorage.setItem('inkfolio_dark_mode', darkMode ? 'true' : 'false');
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [darkMode]);

  // Load initial setup / auth status with automatic retry (handles container restarts cleanly)
  const fetchAuthStatus = useCallback(async (withRetries = false) => {
    const maxAttempts = withRetries ? 4 : 1;
    let lastError: string | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const status = await api.getAuthStatus();
        setInitialized(status.initialized);
        setSsoProviders(Array.isArray(status.ssoProviders) ? status.ssoProviders : []);
        setSsoOnly(Boolean(status.ssoOnly));
        setAuthStatusError(null);
        setBooting(false);
        return;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Server nicht erreichbar';
        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, attempt * 800));
        }
      }
    }
    setAuthStatusError(lastError);
    setBooting(false);
  }, []);

  useEffect(() => {
    if (!publicShareToken) {
      fetchAuthStatus(true);
    }
  }, [fetchAuthStatus, publicShareToken]);

  // Refresh SSO & auth policy when returning to an unauthenticated login tab (e.g. after container restart)
  useEffect(() => {
    if (publicShareToken || (user && token)) return;
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        fetchAuthStatus(false);
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [fetchAuthStatus, publicShareToken, user, token]);

  // Load notebooks whenever user logs in
  const loadNotebooks = useCallback(async () => {
    if (!user) return;
    const { notebooks: list } = await api.listNotebooks();
    setNotebooks(list);
    setActiveNotebookId((prev) => {
      if (prev && list.some((n) => n.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, [user]);

  const loadTrashSummary = useCallback(async () => {
    if (!user) return;
    try {
      const res = await api.listTrash();
      setTrashCount(res.items.length);
      setTrashRetentionDays(res.retentionDays);
    } catch {
      // Ignore background trash badge fetch error
    }
  }, [user]);

  const loadUploadSettings = useCallback(async () => {
    if (!user) return;
    try {
      const res = await api.getUploadSettings();
      if (typeof res.maxUploadSizeMb === 'number') {
        setMaxUploadSizeMb(res.maxUploadSizeMb);
      }
    } catch {
      // Ignore background upload limit fetch error
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      loadNotebooks();
      loadTrashSummary();
      loadUploadSettings();
    }
  }, [user, loadNotebooks, loadTrashSummary, loadUploadSettings]);

  useEffect(() => {
    if (!trashToast) return;
    const t = setTimeout(() => setTrashToast(null), 6500);
    return () => clearTimeout(t);
  }, [trashToast]);

  // Load sections when notebook changes
  const loadSections = useCallback(async (nbId: string | null) => {
    if (!nbId) {
      setSections([]);
      setActiveSectionId(null);
      setNotebookPermission(null);
      return;
    }
    const { sections: list, permission: perm, notebookPermission: nbPerm } =
      await api.listSections(nbId);
    setSections(list);
    setNotebookPermission(nbPerm ?? null);
    setPermission(nbPerm ?? perm);
    setActiveSectionId((prev) => {
      if (prev && list.some((s) => s.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, []);

  useEffect(() => {
    if (user) {
      loadSections(activeNotebookId);
    }
  }, [user, activeNotebookId, loadSections]);

  // Load pages when section changes
  const loadPages = useCallback(async (secId: string | null) => {
    if (!secId) {
      setPages([]);
      setActivePageId(null);
      setSectionPermission(null);
      return;
    }
    const { pages: list, sectionPermission: secPerm } = await api.listPages(secId);
    setPages(list);
    setSectionPermission(secPerm ?? null);
    setActivePageId((prev) => {
      if (prev && list.some((p) => p.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, []);

  useEffect(() => {
    if (user) {
      loadPages(activeSectionId);
    }
  }, [user, activeSectionId, loadPages]);

  // Load active page detail (blocks + strokes + attachments)
  const loadPageDetail = useCallback(async (pageId: string | null) => {
    if (!pageId) {
      setActivePage(null);
      setBlocks([]);
      setStrokes([]);
      setAttachments([]);
      return;
    }
    const detail = await api.getPageDetail(pageId);
    setActivePage(detail.page);
    setBlocks(detail.blocks);
    setStrokes(detail.strokes);
    setAttachments(detail.attachments || []);
    if (typeof detail.maxUploadSizeMb === 'number') {
      setMaxUploadSizeMb(detail.maxUploadSizeMb);
    }
    setUploadError(null);
    setPermission(detail.permission);
    setRemotePreviews({});
  }, []);

  useEffect(() => {
    if (user) {
      loadPageDetail(activePageId);
    }
  }, [user, activePageId, loadPageDetail]);

  // Keyboard shortcut Ctrl/Cmd+K for global search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && user) {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user]);

  // Live search effect
  useEffect(() => {
    if (!searchOpen || !searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await api.search(searchQuery);
        setSearchResults(res.results);
      } catch {
        setSearchResults([]);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [searchOpen, searchQuery]);

  // Real-time WebSocket synchronization
  const { connectionState, presence, sendCursor, sendStrokePreview } = useRealtimeSync(
    token,
    activePageId,
    {
      onStrokeAdded: (stroke) => {
        setStrokes((prev) => (prev.some((s) => s.id === stroke.id) ? prev : [...prev, stroke]));
        setRemotePreviews((prev) => {
          const next = { ...prev };
          for (const [uid, st] of Object.entries(next)) {
            if (st.id === stroke.id) delete next[uid];
          }
          return next;
        });
      },
      onStrokePreview: (uid, stroke) => {
        setRemotePreviews((prev) => {
          const next = { ...prev };
          if (!stroke) delete next[uid];
          else next[uid] = stroke;
          return next;
        });
      },
      onStrokesDeleted: (ids) => {
        const idSet = new Set(ids);
        setStrokes((prev) => prev.filter((s) => !idSet.has(s.id)));
      },
      onStrokesCleared: () => {
        setStrokes([]);
      },
      onBlockUpserted: (block) => {
        setBlocks((prev) => {
          const exists = prev.some((b) => b.id === block.id);
          return exists ? prev.map((b) => (b.id === block.id ? block : b)) : [...prev, block];
        });
      },
      onBlockDeleted: (blockId) => {
        setBlocks((prev) => prev.filter((b) => b.id !== blockId));
      },
      onAttachmentAdded: (att) => {
        setAttachments((prev) => (prev.some((a) => a.id === att.id) ? prev : [...prev, att]));
      },
      onAttachmentUpdated: (att) => {
        setAttachments((prev) => prev.map((a) => (a.id === att.id ? att : a)));
      },
      onAttachmentDeleted: (attId) => {
        setAttachments((prev) => prev.filter((a) => a.id !== attId));
      },
      onPageUpdated: (patch) => {
        if (Object.keys(patch).length === 0) {
          if (activePageId) loadPageDetail(activePageId);
          return;
        }
        setActivePage((prev) => (prev ? { ...prev, ...patch } : prev));
        setPages((prev) =>
          prev.map((p) => (p.id === activePageId ? { ...p, ...patch } : p))
        );
      },
      onStructureChanged: () => {
        loadNotebooks();
        loadTrashSummary();
        if (activeNotebookId) loadSections(activeNotebookId);
        if (activeSectionId) loadPages(activeSectionId);
      },
      onReconnected: () => {
        loadNotebooks();
        loadTrashSummary();
        if (activePageId) loadPageDetail(activePageId);
      },
    }
  );

  // --- Workspace mutation handlers (Optimistic UI + Server Authoritative Persistence) ---

  const handleCreateNotebook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNotebookName.trim()) return;
    const { notebook } = await api.createNotebook(newNotebookName.trim(), newNotebookColor);
    setNewNotebookName('');
    setAddingNotebook(false);
    await loadNotebooks();
    setActiveNotebookId(notebook.id);
  };

  const handleDeleteNotebook = async (nb: Notebook) => {
    await api.deleteNotebook(nb.id);
    if (renamingItem?.type === 'notebook' && renamingItem.id === nb.id) {
      setRenamingItem(null);
    }
    setTrashToast({ entityType: 'notebook', id: nb.id, name: nb.name });
    await Promise.all([loadNotebooks(), loadTrashSummary()]);
  };

  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNotebookId || !newSectionName.trim()) return;
    const { section } = await api.createSection(
      activeNotebookId,
      newSectionName.trim(),
      newSectionColor
    );
    setNewSectionName('');
    setAddingSection(false);
    await loadSections(activeNotebookId);
    setActiveSectionId(section.id);
  };

  const handleDeleteSection = async (sec: Section) => {
    await api.deleteSection(sec.id);
    if (renamingItem?.type === 'section' && renamingItem.id === sec.id) {
      setRenamingItem(null);
    }
    setTrashToast({ entityType: 'section', id: sec.id, name: sec.name });
    await Promise.all([
      activeNotebookId ? loadSections(activeNotebookId) : Promise.resolve(),
      loadTrashSummary(),
    ]);
  };

  const handleCreatePage = async () => {
    if (!activeSectionId) return;
    const { page } = await api.createPage(activeSectionId, 'Unbenannte Seite', 'ruled');
    await loadPages(activeSectionId);
    setActivePageId(page.id);
    setSidebarOpen(false);
  };

  const handleDeletePage = async (pg: NotePage) => {
    await api.deletePage(pg.id);
    if (renamingItem?.type === 'page' && renamingItem.id === pg.id) {
      setRenamingItem(null);
    }
    setTrashToast({
      entityType: 'page',
      id: pg.id,
      name: pg.title || 'Unbenannte Seite',
    });
    await Promise.all([
      activeSectionId ? loadPages(activeSectionId) : Promise.resolve(),
      loadTrashSummary(),
    ]);
  };

  const handleCommitRename = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!renamingItem) return;
    const trimmed = renamingItem.value.trim();
    if (!trimmed) {
      setRenamingItem(null);
      return;
    }
    const target = renamingItem;
    setRenamingItem(null);

    if (target.type === 'notebook') {
      const nb = notebooks.find((n) => n.id === target.id);
      const nextColor = target.color || nb?.color || '#6B21A8';
      setNotebooks((prev) =>
        prev.map((n) => (n.id === target.id ? { ...n, name: trimmed, color: nextColor } : n))
      );
      await api.updateNotebook(target.id, trimmed, nextColor);
    } else if (target.type === 'section') {
      const sec = sections.find((s) => s.id === target.id);
      const nextColor = target.color || sec?.color || '#1D4ED8';
      setSections((prev) =>
        prev.map((s) => (s.id === target.id ? { ...s, name: trimmed, color: nextColor } : s))
      );
      await api.updateSection(target.id, trimmed, nextColor);
    } else {
      setPages((prev) => prev.map((p) => (p.id === target.id ? { ...p, title: trimmed } : p)));
      if (activePageId === target.id) {
        setActivePage((prev) => (prev ? { ...prev, title: trimmed } : prev));
      }
      await api.updatePage(target.id, { title: trimmed });
    }
  };

  const handleTrashRestored = async (restored: {
    notebookId: string;
    sectionId?: string;
    pageId?: string;
  }) => {
    await loadNotebooks();
    setActiveNotebookId(restored.notebookId);
    await loadSections(restored.notebookId);
    if (restored.sectionId) {
      setActiveSectionId(restored.sectionId);
      await loadPages(restored.sectionId);
    }
    if (restored.pageId) {
      setActivePageId(restored.pageId);
    }
    await loadTrashSummary();
  };

  const handleVersionRestored = async (result: {
    notebookId: string;
    restoredSectionIds: string[];
    restoredPageIds: string[];
    singlePage: boolean;
  }) => {
    await loadNotebooks();
    if (result.notebookId === activeNotebookId || result.singlePage) {
      setActiveNotebookId(result.notebookId);
      await loadSections(result.notebookId);
      const nextSectionId =
        result.singlePage && result.restoredSectionIds[0]
          ? result.restoredSectionIds[0]
          : activeSectionId && result.restoredSectionIds.includes(activeSectionId)
            ? activeSectionId
            : result.restoredSectionIds[0] ?? null;
      if (nextSectionId) {
        setActiveSectionId(nextSectionId);
        await loadPages(nextSectionId);
      }
      const nextPageId =
        result.singlePage && result.restoredPageIds[0]
          ? result.restoredPageIds[0]
          : activePageId && result.restoredPageIds.includes(activePageId)
            ? activePageId
            : result.restoredPageIds[0] ?? null;
      if (nextPageId) {
        setActivePageId(nextPageId);
        await loadPageDetail(nextPageId);
      } else {
        await loadPageDetail(null);
      }
    }
    await loadTrashSummary();
  };

  const handleUndoTrashToast = async () => {
    if (!trashToast) return;
    const item = trashToast;
    setTrashToast(null);
    const res = await api.restoreTrashItem(item.entityType, item.id);
    await handleTrashRestored(res.restored);
  };

  const handleUpdatePage = async (patch: {
    title?: string;
    paperStyle?: PaperStyle;
    backgroundColor?: string | null;
    inkLayerZIndex?: number | null;
    inkLayerHidden?: boolean;
  }) => {
    if (!activePageId) return;
    setActivePage((prev) => (prev ? { ...prev, ...patch } : prev));
    setPages((prev) => prev.map((p) => (p.id === activePageId ? { ...p, ...patch } : p)));
    await api.updatePage(activePageId, patch);
  };

  const handleApplyNotebookBackground = async (backgroundColor: string | null) => {
    if (!activeNotebookId) return;
    setActivePage((prev) => (prev ? { ...prev, backgroundColor } : prev));
    setPages((prev) => prev.map((p) => ({ ...p, backgroundColor })));
    setNotebooks((prev) =>
      prev.map((nb) => (nb.id === activeNotebookId ? { ...nb, backgroundColor } : nb))
    );
    await api.applyNotebookBackground(activeNotebookId, backgroundColor);
  };

  const handleUpsertBlock = async (block: Omit<TextBlock, 'updatedAt'>) => {
    if (!activePageId) return;
    const optimistic: TextBlock = { ...block, updatedAt: new Date().toISOString() };
    setBlocks((prev) => {
      const exists = prev.some((b) => b.id === block.id);
      return exists ? prev.map((b) => (b.id === block.id ? optimistic : b)) : [...prev, optimistic];
    });
    await api.upsertBlock(activePageId, block);
  };

  const handleDeleteBlock = async (blockId: string) => {
    if (!activePageId) return;
    setBlocks((prev) => prev.filter((b) => b.id !== blockId));
    await api.deleteBlock(activePageId, blockId);
  };

  const handleAddStroke = async (stroke: Omit<InkStroke, 'createdBy' | 'createdAt'>) => {
    if (!activePageId || !user) return;
    const optimistic: InkStroke = {
      ...stroke,
      createdBy: user.id,
      createdAt: new Date().toISOString(),
    };
    setStrokes((prev) => (prev.some((s) => s.id === stroke.id) ? prev : [...prev, optimistic]));
    await api.addStroke(activePageId, stroke);
  };

  const handleDeleteStrokes = async (strokeIds: string[]) => {
    if (!activePageId || strokeIds.length === 0) return;
    const idSet = new Set(strokeIds);
    setStrokes((prev) => prev.filter((s) => !idSet.has(s.id)));
    await api.deleteStrokes(activePageId, strokeIds);
  };

  const handleReplaceStrokes = async (
    deletedIds: string[],
    addedStrokes: Omit<InkStroke, 'createdBy' | 'createdAt'>[]
  ) => {
    if (!activePageId || !user) return;
    if (deletedIds.length === 0 && addedStrokes.length === 0) return;

    const deleteSet = new Set(deletedIds);
    const now = new Date().toISOString();
    const optimisticAdded: InkStroke[] = addedStrokes.map((s) => ({
      ...s,
      createdBy: user.id,
      createdAt: now,
    }));

    setStrokes((prev) => {
      const remaining = deleteSet.size > 0 ? prev.filter((s) => !deleteSet.has(s.id)) : prev;
      if (optimisticAdded.length === 0) return remaining;
      const existingIds = new Set(remaining.map((s) => s.id));
      const fresh = optimisticAdded.filter((s) => !existingIds.has(s.id));
      return [...remaining, ...fresh];
    });

    if (deletedIds.length > 0) {
      await api.deleteStrokes(activePageId, deletedIds);
    }
    if (addedStrokes.length > 0) {
      await Promise.all(addedStrokes.map((s) => api.addStroke(activePageId, s)));
    }
  };

  const handleClearStrokes = async () => {
    if (!activePageId) return;
    setStrokes([]);
    await api.clearStrokes(activePageId);
  };

  const handleUploadFiles = async (files: File[], worldPos?: { x: number; y: number }) => {
    if (!activePageId || files.length === 0) return;
    setUploadError(null);
    const maxBytes = maxUploadSizeMb * 1024 * 1024;
    const baseX = worldPos?.x ?? 64;
    const baseY = worldPos?.y ?? 120;

    setUploading(true);
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.size === 0) {
          setUploadError(`„${file.name}“ ist leer und konnte nicht hochgeladen werden.`);
          continue;
        }
        if (file.size > maxBytes) {
          setUploadError(
            `„${file.name}“ überschreitet das vom Administrator festgelegte Limit von ${maxUploadSizeMb} MB.`
          );
          continue;
        }
        const { attachment } = await api.uploadAttachment(
          activePageId,
          file,
          baseX + i * 28,
          baseY + i * 28
        );
        setAttachments((prev) =>
          prev.some((a) => a.id === attachment.id) ? prev : [...prev, attachment]
        );
      }
    } catch (err) {
      setUploadError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleUpdateAttachment = async (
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
      rotation?: number;
      hidden?: boolean;
    }
  ) => {
    if (!activePageId) return;
    setAttachments((prev) => prev.map((a) => (a.id === attId ? { ...a, ...layout } : a)));
    try {
      await api.updateAttachmentLayout(activePageId, attId, layout);
    } catch (err) {
      setUploadError((err as Error).message);
    }
  };

  const handleDeleteAttachment = async (attId: string) => {
    if (!activePageId) return;
    setAttachments((prev) => prev.filter((a) => a.id !== attId));
    try {
      await api.deleteAttachment(activePageId, attId);
    } catch (err) {
      setUploadError((err as Error).message);
    }
  };

  const handleLogout = () => {
    setAuthToken(null);
    setToken(null);
    setUser(null);
    setView('workspace');
    setShareOpen(false);
    fetchAuthStatus();
  };

  // Public / password-protected read-only share link route
  if (publicShareToken) {
    return (
      <SharedLinkView
        token={publicShareToken}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
      />
    );
  }

  if (booting) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#F8F9FB] dark:bg-[#0E1015] text-sm text-slate-500">
        InkFolio wird geladen…
      </div>
    );
  }

  if (!user || !token) {
    if (authStatusError && !initialized && ssoProviders.length === 0) {
      return (
        <div className="min-h-screen w-full bg-[#F8F9FB] dark:bg-[#0E1015] flex items-center justify-center px-4">
          <div className="w-full max-w-md bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center space-y-4">
            <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Server wird gerade gestartet…
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Der Anmeldestatus konnte noch nicht geladen werden ({authStatusError}).
            </p>
            <button
              type="button"
              onClick={() => {
                setBooting(true);
                fetchAuthStatus(true);
              }}
              className="h-10 px-5 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-sm font-medium cursor-pointer"
            >
              Erneut verbinden
            </button>
          </div>
        </div>
      );
    }

    return (
      <AuthGate
        initialized={initialized}
        ssoProviders={ssoProviders}
        ssoOnly={ssoOnly}
        onAuthenticated={(newToken, authedUser) => {
          setToken(newToken);
          setUser(authedUser);
          setInitialized(true);
        }}
      />
    );
  }

  const activeNotebook = notebooks.find((n) => n.id === activeNotebookId) || null;
  const activeSection = sections.find((s) => s.id === activeSectionId) || null;
  const canEditNotebook = notebookPermission === 'admin' || notebookPermission === 'write';
  const canEditSection = sectionPermission === 'admin' || sectionPermission === 'write';

  const openShareModal = (
    scope: ShareTargetType,
    override?: {
      notebook: Notebook;
      section: Section | null;
      page: NotePage | null;
      notebookPermission: PermissionLevel | null;
      sectionPermission: PermissionLevel | null;
      pagePermission: PermissionLevel | null;
    }
  ) => {
    setShareInitialScope(scope);
    setShareTargetOverride(override ?? null);
    setShareOpen(true);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#F8F9FB] dark:bg-[#151821] border-r border-slate-200 dark:border-slate-800 select-none">
      {/* Notebooks Switcher */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Notizbücher
          </span>
          <button
            type="button"
            onClick={() => setAddingNotebook((v) => !v)}
            title="Neues Notizbuch"
            className="w-7 h-7 rounded-lg hover:bg-slate-200/80 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {addingNotebook && (
          <form onSubmit={handleCreateNotebook} className="mb-2.5 space-y-2">
            <input
              type="text"
              autoFocus
              placeholder="Name des Notizbuchs"
              value={newNotebookName}
              onChange={(e) => setNewNotebookName(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100"
            />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                {SWATCH_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewNotebookColor(c)}
                    className={`w-4 h-4 rounded-full cursor-pointer ${
                      newNotebookColor === c ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white' : ''
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <button
                type="submit"
                className="h-7 px-2.5 rounded-md bg-[#6B21A8] text-white text-xs font-medium cursor-pointer"
              >
                Erstellen
              </button>
            </div>
          </form>
        )}

        {(() => {
          const ownNotebooks = notebooks.filter((nb) => nb.ownerId === user.id);
          const sharedWithMeNotebooks = notebooks.filter((nb) => nb.isSharedWithMe);
          const showGroupHeaders = sharedWithMeNotebooks.length > 0;

          const renderNotebookItem = (nb: Notebook) => {
            const active = nb.id === activeNotebookId;
            const isRenaming = renamingItem?.type === 'notebook' && renamingItem.id === nb.id;
            const hasFullNbPerm =
              nb.ownerId === user.id || !nb.isSharedWithMe || nb.sharedScope === 'notebook';
            const effectiveNbPerm: PermissionLevel | null = active
              ? notebookPermission
              : hasFullNbPerm
                ? (nb.myPermission ?? 'read')
                : null;
            const effectiveDisplayPerm: PermissionLevel =
              (active ? permission : nb.myPermission) ?? 'read';
            const canManageNb = nb.ownerId === user.id || effectiveNbPerm === 'admin';
            const canRenameNb = canManageNb || effectiveNbPerm === 'write';
            const sharedRecipientsTotal = nb.sharedUserCount ?? 0;

            if (isRenaming) {
              return (
                <form
                  key={nb.id}
                  onSubmit={handleCommitRename}
                  onClick={(e) => e.stopPropagation()}
                  className="p-2 rounded-lg bg-white dark:bg-[#202431] border border-[#6B21A8] space-y-2"
                >
                  <input
                    type="text"
                    autoFocus
                    value={renamingItem.value}
                    onChange={(e) =>
                      setRenamingItem((prev) => (prev ? { ...prev, value: e.target.value } : prev))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setRenamingItem(null);
                    }}
                    className="w-full h-8 px-2 rounded-md bg-slate-50 dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#6B21A8]"
                  />
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      {SWATCH_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() =>
                            setRenamingItem((prev) => (prev ? { ...prev, color: c } : prev))
                          }
                          className={`w-3.5 h-3.5 rounded-full cursor-pointer ${
                            (renamingItem.color || nb.color) === c
                              ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white'
                              : ''
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="submit"
                        title="Speichern"
                        className="w-6 h-6 rounded-md bg-[#6B21A8] text-white flex items-center justify-center cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingItem(null)}
                        title="Abbrechen"
                        className="w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </form>
              );
            }

            const scopePrefix =
              nb.sharedScope === 'page'
                ? 'Geteilte Seite'
                : nb.sharedScope === 'section'
                  ? 'Geteilter Abschnitt'
                  : 'Geteilt';

            const sharedSubtitle = nb.isSharedWithMe
              ? [
                  `${scopePrefix} von ${nb.ownerName || 'Benutzer'}`,
                  PERMISSION_SHORT_LABEL[effectiveDisplayPerm],
                ]
                  .filter(Boolean)
                  .join(' · ')
              : nb.ownerId !== user.id && nb.ownerName
                ? `Eigentümer: ${nb.ownerName}`
                : null;

            return (
              <div
                key={nb.id}
                onClick={() => {
                  setActiveNotebookId(nb.id);
                  setView('workspace');
                }}
                onDoubleClick={(e) => {
                  if (!canRenameNb) return;
                  e.stopPropagation();
                  setRenamingItem({ type: 'notebook', id: nb.id, value: nb.name, color: nb.color });
                }}
                title={
                  nb.isSharedWithMe
                    ? `${nb.name} – ${sharedSubtitle}`
                    : nb.isSharedByMe
                      ? `${nb.name} – Freigaben aktiv`
                      : nb.name
                }
                className={`group min-h-[38px] px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                  active
                    ? 'bg-white dark:bg-[#202431] text-slate-900 dark:text-white font-medium border border-slate-200 dark:border-slate-700'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 mt-[5px]"
                    style={{ backgroundColor: nb.color }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm truncate">{nb.name}</span>
                      {nb.isSharedWithMe && (
                        <Users
                          className="w-3.5 h-3.5 text-[#6B21A8] dark:text-purple-400 shrink-0"
                          aria-label="Geteiltes Notizbuch"
                        />
                      )}
                      {nb.isSharedByMe && (
                        <span
                          title={`Geteilt (${sharedRecipientsTotal} ${sharedRecipientsTotal === 1 ? 'Freigabe' : 'Freigaben'})`}
                          className="inline-flex items-center text-slate-400 dark:text-slate-500 shrink-0"
                        >
                          <Users className="w-3 h-3" />
                        </span>
                      )}
                    </div>
                    {sharedSubtitle && (
                      <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400 truncate leading-tight mt-0.5">
                        {sharedSubtitle}
                      </div>
                    )}
                  </div>
                </div>
                {(hasFullNbPerm || canRenameNb || canManageNb) && (
                  <div
                    className={`flex items-center gap-0.5 shrink-0 transition-opacity ${
                      active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    {hasFullNbPerm && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setVersionHistoryTarget({
                            notebook: nb,
                            notebookPermission: effectiveNbPerm ?? 'read',
                          });
                        }}
                        title="Versionsverlauf"
                        aria-label="Versionsverlauf"
                        className="p-1 text-slate-400 hover:text-[#6B21A8] dark:hover:text-purple-400 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {hasFullNbPerm && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openShareModal('notebook', {
                            notebook: nb,
                            section: active ? activeSection : null,
                            page: active ? activePage : null,
                            notebookPermission: effectiveNbPerm ?? 'read',
                            sectionPermission: active ? sectionPermission : effectiveNbPerm,
                            pagePermission: active ? permission : effectiveNbPerm,
                          });
                        }}
                        title="Notizbuch teilen"
                        aria-label="Notizbuch teilen"
                        className="p-1 text-slate-400 hover:text-[#6B21A8] dark:hover:text-purple-400 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canRenameNb && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenamingItem({
                            type: 'notebook',
                            id: nb.id,
                            value: nb.name,
                            color: nb.color,
                          });
                        }}
                        title="Notizbuch umbenennen"
                        aria-label="Notizbuch umbenennen"
                        className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canManageNb && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteNotebook(nb);
                        }}
                        title="Notizbuch in den Papierkorb"
                        aria-label="Notizbuch in den Papierkorb"
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          };

          return (
            <div className="space-y-2 max-h-56 overflow-y-auto pane-scroll">
              {ownNotebooks.length > 0 && (
                <div className="space-y-0.5">
                  {showGroupHeaders && (
                    <div className="px-2 pt-0.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Meine Notizbücher
                    </div>
                  )}
                  {ownNotebooks.map(renderNotebookItem)}
                </div>
              )}

              {sharedWithMeNotebooks.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 pt-1 pb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#6B21A8] dark:text-purple-400">
                    <Users className="w-3 h-3" />
                    <span>Mit mir geteilt ({sharedWithMeNotebooks.length})</span>
                  </div>
                  {sharedWithMeNotebooks.map(renderNotebookItem)}
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Sections & Pages Two-Part Hierarchy */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {/* Sections */}
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 max-h-[38%] flex flex-col">
          <div className="flex items-center justify-between mb-2 shrink-0">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Abschnitte
            </span>
            {canEditNotebook && activeNotebookId && (
              <button
                type="button"
                onClick={() => setAddingSection((v) => !v)}
                title="Neuer Abschnitt"
                className="w-7 h-7 rounded-lg hover:bg-slate-200/80 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                <FolderPlus className="w-4 h-4" />
              </button>
            )}
          </div>

          {addingSection && (
            <form onSubmit={handleCreateSection} className="mb-2 space-y-2 shrink-0">
              <input
                type="text"
                autoFocus
                placeholder="Abschnittsname"
                value={newSectionName}
                onChange={(e) => setNewSectionName(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100"
              />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  {SWATCH_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewSectionColor(c)}
                      className={`w-4 h-4 rounded-full cursor-pointer ${
                        newSectionColor === c ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white' : ''
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
                <button
                  type="submit"
                  className="h-7 px-2.5 rounded-md bg-[#6B21A8] text-white text-xs font-medium cursor-pointer"
                >
                  OK
                </button>
              </div>
            </form>
          )}

          <div className="space-y-0.5 overflow-y-auto pane-scroll">
            {sections.map((sec) => {
              const active = sec.id === activeSectionId;
              const isRenaming = renamingItem?.type === 'section' && renamingItem.id === sec.id;
              const secPerm = sec.myPermission ?? (active ? sectionPermission : null);
              const canEditThisSec = secPerm === 'admin' || secPerm === 'write';
              const canDeleteThisSec = canEditNotebook || secPerm === 'admin';
              const canShareThisSec = secPerm !== null;

              if (isRenaming) {
                return (
                  <form
                    key={sec.id}
                    onSubmit={handleCommitRename}
                    onClick={(e) => e.stopPropagation()}
                    className="p-2 rounded-lg bg-white dark:bg-[#202431] border border-[#6B21A8] space-y-2"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={renamingItem.value}
                      onChange={(e) =>
                        setRenamingItem((prev) => (prev ? { ...prev, value: e.target.value } : prev))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setRenamingItem(null);
                      }}
                      className="w-full h-8 px-2 rounded-md bg-slate-50 dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#6B21A8]"
                    />
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        {SWATCH_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() =>
                              setRenamingItem((prev) => (prev ? { ...prev, color: c } : prev))
                            }
                            className={`w-3.5 h-3.5 rounded-full cursor-pointer ${
                              (renamingItem.color || sec.color) === c
                                ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white'
                                : ''
                            }`}
                            style={{ backgroundColor: c }}
                          />
                        ))}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="submit"
                          title="Speichern"
                          className="w-6 h-6 rounded-md bg-[#6B21A8] text-white flex items-center justify-center cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingItem(null)}
                          title="Abbrechen"
                          className="w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </form>
                );
              }

              return (
                <div
                  key={sec.id}
                  onClick={() => {
                    setActiveSectionId(sec.id);
                    setView('workspace');
                  }}
                  onDoubleClick={(e) => {
                    if (!canEditThisSec) return;
                    e.stopPropagation();
                    setRenamingItem({
                      type: 'section',
                      id: sec.id,
                      value: sec.name,
                      color: sec.color,
                    });
                  }}
                  className={`group min-h-[38px] px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-slate-200/80 dark:bg-[#232735] text-slate-900 dark:text-white font-medium'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-xs shrink-0"
                      style={{ backgroundColor: sec.color }}
                    />
                    <span className="text-sm truncate">{sec.name}</span>
                    {sec.isSharedWithMe && sec.sharedScope === 'section' && (
                      <span
                        title={`Geteilter Abschnitt von ${sec.ownerName || 'Team'}`}
                        className="inline-flex items-center text-[#6B21A8] dark:text-purple-400 shrink-0"
                      >
                        <Users className="w-3 h-3" />
                      </span>
                    )}
                    {sec.isSharedByMe && (
                      <span
                        title={`Abschnitt direkt geteilt (${sec.sharedUserCount ?? 1})`}
                        className="inline-flex items-center text-slate-400 dark:text-slate-500 shrink-0"
                      >
                        <Users className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  {(canShareThisSec || canEditThisSec || canDeleteThisSec) && (
                    <div
                      className={`flex items-center gap-0.5 shrink-0 transition-opacity ${
                        active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      {canShareThisSec && activeNotebook && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openShareModal('section', {
                              notebook: activeNotebook,
                              section: sec,
                              page: active ? activePage : null,
                              notebookPermission,
                              sectionPermission: secPerm,
                              pagePermission: active ? permission : secPerm,
                            });
                          }}
                          title="Abschnitt teilen"
                          aria-label="Abschnitt teilen"
                          className="p-1 text-slate-400 hover:text-[#6B21A8] dark:hover:text-purple-400 cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canEditThisSec && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingItem({
                              type: 'section',
                              id: sec.id,
                              value: sec.name,
                              color: sec.color,
                            });
                          }}
                          title="Abschnitt umbenennen"
                          aria-label="Abschnitt umbenennen"
                          className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDeleteThisSec && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSection(sec);
                          }}
                          title="Abschnitt in den Papierkorb"
                          aria-label="Abschnitt in den Papierkorb"
                          className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Pages List */}
        <div className="p-3 flex-1 flex flex-col min-h-0">
          <div className="flex items-center justify-between mb-2 shrink-0">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Seiten
            </span>
            {canEditSection && activeSectionId && (
              <button
                type="button"
                onClick={handleCreatePage}
                className="h-7 px-2 rounded-lg hover:bg-slate-200/80 dark:hover:bg-slate-800 text-xs font-medium text-[#6B21A8] dark:text-purple-400 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Seite</span>
              </button>
            )}
          </div>

          <div className="space-y-0.5 overflow-y-auto pane-scroll flex-1">
            {pages.map((pg) => {
              const active = pg.id === activePageId && view === 'workspace';
              const isRenaming = renamingItem?.type === 'page' && renamingItem.id === pg.id;
              const pgPerm = pg.myPermission ?? (active ? permission : sectionPermission) ?? 'read';
              const canEditThisPage = pgPerm === 'admin' || pgPerm === 'write';
              const canDeleteThisPage = canEditSection || pgPerm === 'admin';
              const shortDate = new Intl.DateTimeFormat('de-DE', {
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              }).format(new Date(pg.updatedAt));

              if (isRenaming) {
                return (
                  <form
                    key={pg.id}
                    onSubmit={handleCommitRename}
                    onClick={(e) => e.stopPropagation()}
                    className="p-2 rounded-lg bg-white dark:bg-[#202431] border border-[#6B21A8] flex items-center gap-1"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={renamingItem.value}
                      onChange={(e) =>
                        setRenamingItem((prev) => (prev ? { ...prev, value: e.target.value } : prev))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setRenamingItem(null);
                      }}
                      className="flex-1 min-w-0 h-8 px-2 rounded-md bg-slate-50 dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#6B21A8]"
                    />
                    <button
                      type="submit"
                      title="Speichern"
                      className="w-7 h-7 rounded-md bg-[#6B21A8] text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingItem(null)}
                      title="Abbrechen"
                      className="w-7 h-7 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                );
              }

              return (
                <div
                  key={pg.id}
                  onClick={() => {
                    setActivePageId(pg.id);
                    setView('workspace');
                    setSidebarOpen(false);
                  }}
                  onDoubleClick={(e) => {
                    if (!canEditThisPage) return;
                    e.stopPropagation();
                    setRenamingItem({
                      type: 'page',
                      id: pg.id,
                      value: pg.title || 'Unbenannte Seite',
                    });
                  }}
                  className={`group min-h-[46px] px-2.5 py-2 rounded-lg flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-white dark:bg-[#202431] text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-medium truncate">
                        {pg.title || 'Unbenannte Seite'}
                      </span>
                      {pg.isSharedWithMe && pg.sharedScope === 'page' && (
                        <span
                          title={`Geteilte Seite von ${pg.ownerName || 'Team'}`}
                          className="inline-flex items-center text-[#6B21A8] dark:text-purple-400 shrink-0"
                        >
                          <Users className="w-3 h-3" />
                        </span>
                      )}
                      {pg.isSharedByMe && (
                        <span
                          title={`Seite direkt geteilt (${pg.sharedUserCount ?? 1})`}
                          className="inline-flex items-center text-slate-400 dark:text-slate-500 shrink-0"
                        >
                          <Users className="w-3 h-3" />
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                      {shortDate}
                    </div>
                  </div>
                  <div
                    className={`flex items-center gap-0.5 shrink-0 transition-opacity ${
                      active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    {activeNotebook && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openShareModal('page', {
                            notebook: activeNotebook,
                            section: activeSection,
                            page: pg,
                            notebookPermission,
                            sectionPermission,
                            pagePermission: pgPerm,
                          });
                        }}
                        title="Nur diese Seite teilen"
                        aria-label="Nur diese Seite teilen"
                        className="p-1 text-slate-400 hover:text-[#6B21A8] dark:hover:text-purple-400 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canEditThisPage && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenamingItem({
                            type: 'page',
                            id: pg.id,
                            value: pg.title || 'Unbenannte Seite',
                          });
                        }}
                        title="Seite umbenennen"
                        aria-label="Seite umbenennen"
                        className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canDeleteThisPage && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeletePage(pg);
                        }}
                        title="Seite in den Papierkorb"
                        aria-label="Seite in den Papierkorb"
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Trash Bin Trigger */}
      <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => {
            setTrashOpen(true);
            setSidebarOpen(false);
          }}
          className="w-full h-9 px-2.5 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-xs font-medium transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span>Papierkorb</span>
          </span>
          {trashCount > 0 && (
            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {trashCount}
            </span>
          )}
        </button>
      </div>

      {/* Sidebar User Footer */}
      <div className="p-3 pb-safe border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {user.displayName}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {user.role === 'admin' ? 'Administrator' : 'Mitglied'}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {user.authProvider === 'local' && (
            <button
              type="button"
              onClick={() => {
                setAccountSecurityOpen(true);
                setSidebarOpen(false);
              }}
              title="Konto & Sicherheit (Passwort, 2FA, Passkeys)"
              aria-label="Konto & Sicherheit"
              className="w-9 h-9 rounded-lg text-slate-500 hover:text-[#6B21A8] dark:hover:text-purple-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            title="Abmelden"
            aria-label="Abmelden"
            className="w-9 h-9 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-dvh w-full flex flex-col overflow-hidden bg-white dark:bg-[#111318]">
      {/* Compact 3-Zone Workspace Top Bar (<= 52px on mobile) */}
      <header className="h-[52px] shrink-0 px-2.5 sm:px-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#151821] flex items-center justify-between gap-2 sm:gap-4 z-30 relative">
        {/* Zone 1: Menu toggle + Single-element Brand */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
          <button
            type="button"
            aria-label="Seitenleiste umschalten"
            onClick={() => {
              setMobileHeaderMenuOpen(false);
              if (window.innerWidth < 1024) setSidebarOpen((v) => !v);
              else setDesktopSidebarVisible((v) => !v);
            }}
            className="w-10 h-10 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileHeaderMenuOpen(false);
              setView('workspace');
            }}
            className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/icon-192.png?v=2"
              alt="InkFolio"
              referrerPolicy="no-referrer"
              className="w-7 h-7 rounded-lg bg-[#6B21A8] object-cover shrink-0 shadow-xs"
            />
            <span>InkFolio</span>
          </button>
        </div>

        {/* Zone 2: Contextual Breadcrumb (Desktop/Tablet) */}
        <div className="hidden md:flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 min-w-0">
          {view === 'admin' ? (
            <span className="font-medium text-slate-900 dark:text-white">Administration</span>
          ) : (
            <>
              <span className="truncate">{activeNotebook?.name || 'Notizbuch'}</span>
              <span aria-hidden="true">/</span>
              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                {activeSection?.name || 'Abschnitt'}
              </span>
              {activeNotebook?.isSharedWithMe && (
                <button
                  type="button"
                  onClick={() => openShareModal(activeNotebook.sharedScope ?? 'notebook')}
                  title={`${
                    activeNotebook.sharedScope === 'page'
                      ? 'Geteilte Seite'
                      : activeNotebook.sharedScope === 'section'
                        ? 'Geteilter Abschnitt'
                        : 'Geteiltes Notizbuch'
                  } von ${activeNotebook.ownerName || 'Benutzer'} (${PERMISSION_SHORT_LABEL[permission]})`}
                  className="ml-1 px-2 py-0.5 rounded-md bg-purple-50 dark:bg-purple-950/50 border border-purple-200 dark:border-purple-800/80 text-[11px] font-medium text-[#6B21A8] dark:text-purple-300 flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-purple-100/80 dark:hover:bg-purple-900/50 transition-colors cursor-pointer"
                >
                  <Users className="w-3 h-3 shrink-0" />
                  <span>
                    {activeNotebook.sharedScope === 'page'
                      ? 'Geteilte Seite'
                      : activeNotebook.sharedScope === 'section'
                        ? 'Geteilter Abschnitt'
                        : 'Geteilt'}{' '}
                    von {activeNotebook.ownerName || 'Benutzer'} · {PERMISSION_SHORT_LABEL[permission]}
                  </span>
                </button>
              )}
            </>
          )}
        </div>

        {/* Mobile compact shared notebook badge */}
        {view === 'workspace' && activeNotebook?.isSharedWithMe && (
          <button
            type="button"
            onClick={() => openShareModal(activeNotebook.sharedScope ?? 'notebook')}
            title={`Geteilt von ${activeNotebook.ownerName || 'Team'} · ${PERMISSION_SHORT_LABEL[permission]}`}
            className="md:hidden px-2 py-1 rounded-md bg-purple-50 dark:bg-purple-950/50 border border-purple-200 dark:border-purple-800/80 text-[11px] font-medium text-[#6B21A8] dark:text-purple-300 flex items-center gap-1 min-w-0 truncate cursor-pointer"
          >
            <Users className="w-3 h-3 shrink-0" />
            <span className="truncate">Geteilt</span>
          </button>
        )}

        {/* Zone 3: Functional Actions */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <div
            title={
              connectionState === 'connected'
                ? 'Echtzeit-Synchronisierung aktiv'
                : 'Verbindung wird wiederhergestellt…'
            }
            className="hidden sm:flex items-center gap-1.5 px-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap"
          >
            {connectionState === 'connected' ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            )}
            <span className="hidden lg:inline">
              {connectionState === 'connected' ? 'Synchronisiert' : 'Verbinde…'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setMobileHeaderMenuOpen(false);
              setSearchOpen(true);
            }}
            title="Suchen (Strg+K)"
            aria-label="Suchen"
            className="w-10 h-10 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
          >
            <Search className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            title={darkMode ? 'Heller Modus' : 'Dunkelmodus'}
            aria-label={darkMode ? 'Heller Modus' : 'Dunkelmodus'}
            className="hidden sm:flex w-10 h-10 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 items-center justify-center cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {view === 'workspace' && activeNotebook && notebookPermission !== null && (
            <button
              type="button"
              onClick={() =>
                setVersionHistoryTarget({
                  notebook: activeNotebook,
                  notebookPermission,
                })
              }
              title="Versionsverlauf dieses Notizbuchs"
              className="hidden sm:flex h-9 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              <span>Verlauf</span>
            </button>
          )}

          {view === 'workspace' && activeNotebook && (
            <button
              type="button"
              onClick={() => {
                setMobileHeaderMenuOpen(false);
                openShareModal(
                  notebookPermission !== null
                    ? 'notebook'
                    : sectionPermission !== null
                      ? 'section'
                      : 'page'
                );
              }}
              title="Notizbuch, Abschnitt oder Seite teilen"
              aria-label="Teilen"
              className="h-9 px-2.5 sm:px-3 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Teilen</span>
            </button>
          )}

          {user.role === 'admin' && (
            <button
              type="button"
              onClick={() => setView((v) => (v === 'admin' ? 'workspace' : 'admin'))}
              className={`hidden sm:flex h-9 px-3 rounded-lg text-xs font-medium items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === 'admin'
                  ? 'bg-[#6B21A8] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Settings className="w-4 h-4" />
              <span>Admin</span>
            </button>
          )}

          {/* Mobile compact overflow menu (< sm) */}
          <div className="sm:hidden relative">
            <button
              type="button"
              onClick={() => setMobileHeaderMenuOpen((v) => !v)}
              aria-label="Weitere Optionen"
              aria-expanded={mobileHeaderMenuOpen}
              className={`w-10 h-10 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                mobileHeaderMenuOpen
                  ? 'bg-purple-100 dark:bg-purple-950/60 text-[#6B21A8] dark:text-purple-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <MoreVertical className="w-5 h-5" />
            </button>

            {mobileHeaderMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setMobileHeaderMenuOpen(false)}
                />
                <div className="absolute right-0 top-12 z-50 w-56 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#171A24] shadow-2xl p-1.5 space-y-0.5">
                  <div className="px-3 py-2 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 mb-1">
                    <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                      {activeNotebook?.name || 'InkFolio'}
                    </span>
                    <span className="flex items-center gap-1 shrink-0 ml-2">
                      {connectionState === 'connected' ? (
                        <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      )}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setDarkMode((d) => !d);
                      setMobileHeaderMenuOpen(false);
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 cursor-pointer"
                  >
                    {darkMode ? <Sun className="w-4 h-4 text-amber-500" /> : <Moon className="w-4 h-4 text-slate-500" />}
                    <span>{darkMode ? 'Heller Modus' : 'Dunkelmodus'}</span>
                  </button>

                  {view === 'workspace' && activeNotebook && notebookPermission !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileHeaderMenuOpen(false);
                        setVersionHistoryTarget({
                          notebook: activeNotebook,
                          notebookPermission,
                        });
                      }}
                      className="w-full min-h-[42px] px-3 rounded-xl text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 cursor-pointer"
                    >
                      <History className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                      <span>Versionsverlauf</span>
                    </button>
                  )}

                  {user.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileHeaderMenuOpen(false);
                        setView((v) => (v === 'admin' ? 'workspace' : 'admin'));
                      }}
                      className={`w-full min-h-[42px] px-3 rounded-xl text-left text-sm flex items-center gap-2.5 cursor-pointer ${
                        view === 'admin'
                          ? 'bg-purple-50 dark:bg-purple-950/50 text-[#6B21A8] dark:text-purple-300 font-medium'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Settings className="w-4 h-4" />
                      <span>{view === 'admin' ? 'Zurück zu Notizen' : 'Administration'}</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace Body */}
      <div className="flex-1 flex min-h-0 relative">
        {/* Desktop Sidebar */}
        {desktopSidebarVisible && view === 'workspace' && (
          <aside className="hidden lg:block w-[272px] shrink-0 h-full">{sidebarContent}</aside>
        )}

        {/* Mobile / Tablet Slide-Over Drawer */}
        {sidebarOpen && (
          <div
            className="lg:hidden fixed inset-0 z-40 bg-black/45 backdrop-blur-xs flex"
            onClick={() => setSidebarOpen(false)}
          >
            <div
              className="w-[300px] max-w-[85vw] h-full shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {sidebarContent}
            </div>
          </div>
        )}

        {/* Active Viewport */}
        {view === 'admin' && user.role === 'admin' ? (
          <AdminPanel
            currentUser={user}
            initialTab={adminInitialTab}
            onUploadSettingsChanged={(mb) => setMaxUploadSizeMb(mb)}
            onTrashSettingsChanged={(days) => {
              setTrashRetentionDays(days);
              loadTrashSummary();
            }}
            onAuthConfigChanged={() => {
              fetchAuthStatus(false);
            }}
            onClose={() => {
              setAdminInitialTab('users');
              setView('workspace');
              fetchAuthStatus(false);
            }}
          />
        ) : activePage ? (
          <NoteCanvas
            page={activePage}
            blocks={blocks}
            strokes={strokes}
            attachments={attachments}
            maxUploadSizeMb={maxUploadSizeMb}
            uploading={uploading}
            uploadError={uploadError}
            remotePreviews={remotePreviews}
            presence={presence}
            currentUserId={user.id}
            permission={permission}
            darkMode={darkMode}
            onUpdatePage={handleUpdatePage}
            onApplyNotebookBackground={handleApplyNotebookBackground}
            onUpsertBlock={handleUpsertBlock}
            onDeleteBlock={handleDeleteBlock}
            onAddStroke={handleAddStroke}
            onDeleteStrokes={handleDeleteStrokes}
            onReplaceStrokes={handleReplaceStrokes}
            onClearStrokes={handleClearStrokes}
            onUploadFiles={handleUploadFiles}
            onUpdateAttachment={handleUpdateAttachment}
            onDeleteAttachment={handleDeleteAttachment}
            onDismissUploadError={() => setUploadError(null)}
            onSendCursor={sendCursor}
            onSendStrokePreview={sendStrokePreview}
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <FileText className="w-10 h-10 text-slate-300 dark:text-slate-700 mb-3" />
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Keine Seite ausgewählt
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
              Wähle links eine Seite aus, erstelle ein neues Element oder stelle gelöschte Inhalte
              aus dem Papierkorb wieder her.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {activeSectionId && canEditSection ? (
                <button
                  type="button"
                  onClick={handleCreatePage}
                  className="h-10 px-4 rounded-lg bg-[#6B21A8] text-white text-sm font-medium cursor-pointer"
                >
                  Neue Seite erstellen
                </button>
              ) : activeNotebookId && canEditNotebook ? (
                <button
                  type="button"
                  onClick={() => {
                    setDesktopSidebarVisible(true);
                    setSidebarOpen(true);
                    setAddingSection(true);
                  }}
                  className="h-10 px-4 rounded-lg bg-[#6B21A8] text-white text-sm font-medium cursor-pointer"
                >
                  Neuen Abschnitt erstellen
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setDesktopSidebarVisible(true);
                    setSidebarOpen(true);
                    setAddingNotebook(true);
                  }}
                  className="h-10 px-4 rounded-lg bg-[#6B21A8] text-white text-sm font-medium cursor-pointer"
                >
                  Neues Notizbuch erstellen
                </button>
              )}
              {trashCount > 0 && (
                <button
                  type="button"
                  onClick={() => setTrashOpen(true)}
                  className="h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Papierkorb öffnen ({trashCount})</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Global Search Modal */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-start justify-center pt-[12vh] px-4"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 px-4 h-12 border-b border-slate-200 dark:border-slate-800">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Notizen und Seitentitel durchsuchen…"
                className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {searchQuery.trim() === '' ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  Tippe einen Suchbegriff ein, um alle freigegebenen Notizbücher zu durchsuchen.
                </div>
              ) : searchResults.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Keine passenden Seiten für „{searchQuery}“ gefunden.
                </div>
              ) : (
                searchResults.map((r) => (
                  <button
                    key={r.pageId}
                    type="button"
                    onClick={() => {
                      setActiveNotebookId(r.notebookId);
                      setActiveSectionId(r.sectionId);
                      setActivePageId(r.pageId);
                      setView('workspace');
                      setSearchOpen(false);
                    }}
                    className="w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                  >
                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                      {r.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                      <span className="truncate">
                        {r.notebookName} / {r.sectionName}
                      </span>
                      {notebooks.find((n) => n.id === r.notebookId)?.isSharedWithMe && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-950/50 text-[10px] font-medium text-[#6B21A8] dark:text-purple-300 shrink-0">
                          <Users className="w-2.5 h-2.5" />
                          Geteilt
                        </span>
                      )}
                    </div>
                    {r.snippet && (
                      <div className="text-xs text-slate-400 truncate mt-1">{r.snippet}</div>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Share Modal (Users + Shareable Links across Notebook / Section / Page) */}
      {shareOpen && (shareTargetOverride?.notebook || activeNotebook) && (
        <ShareModal
          notebook={shareTargetOverride?.notebook || activeNotebook!}
          section={shareTargetOverride ? shareTargetOverride.section : activeSection}
          page={shareTargetOverride ? shareTargetOverride.page : activePage}
          initialScope={shareInitialScope}
          notebookPermission={
            shareTargetOverride ? shareTargetOverride.notebookPermission : notebookPermission
          }
          sectionPermission={
            shareTargetOverride ? shareTargetOverride.sectionPermission : sectionPermission
          }
          pagePermission={
            shareTargetOverride
              ? shareTargetOverride.pagePermission
              : activePage
                ? permission
                : null
          }
          currentUser={user}
          onClose={() => {
            setShareOpen(false);
            setShareTargetOverride(null);
          }}
          onChanged={() => {
            loadNotebooks();
            if (activeNotebookId) loadSections(activeNotebookId);
            if (activeSectionId) loadPages(activeSectionId);
          }}
        />
      )}

      {/* Notebook Version History Modal */}
      {versionHistoryTarget && (
        <VersionHistoryModal
          notebook={versionHistoryTarget.notebook}
          notebookPermission={versionHistoryTarget.notebookPermission}
          onClose={() => setVersionHistoryTarget(null)}
          onRestored={handleVersionRestored}
        />
      )}

      {/* Trash Bin Modal */}
      {trashOpen && (
        <TrashModal
          isAdmin={user.role === 'admin'}
          onClose={() => setTrashOpen(false)}
          onRestored={handleTrashRestored}
          onTrashChanged={(count, days) => {
            setTrashCount(count);
            setTrashRetentionDays(days);
          }}
          onOpenAdminRetention={
            user.role === 'admin'
              ? () => {
                  setTrashOpen(false);
                  setAdminInitialTab('database');
                  setView('admin');
                }
              : undefined
          }
        />
      )}

      {/* Account Security Modal (Password, 2FA, Passkeys — local accounts only) */}
      {accountSecurityOpen && user.authProvider === 'local' && (
        <AccountSecurityModal
          user={user}
          onClose={() => setAccountSecurityOpen(false)}
          onUserUpdated={(nextUser, nextToken) => {
            if (nextToken) setToken(nextToken);
            setUser(nextUser);
          }}
        />
      )}

      {/* Undo Soft-Delete Toast */}
      {trashToast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-40 max-w-md bg-slate-900 dark:bg-[#202431] text-white border border-slate-700 rounded-xl shadow-xl px-4 py-3 flex items-center gap-3 text-xs"
        >
          <Trash2 className="w-4 h-4 text-slate-300 shrink-0" />
          <div className="min-w-0">
            <span className="font-medium truncate">„{trashToast.name}“</span>{' '}
            <span className="text-slate-300">
              in den Papierkorb verschoben ({trashRetentionDays} Tage).
            </span>
          </div>
          <button
            type="button"
            onClick={handleUndoTrashToast}
            className="h-7 px-2.5 rounded-lg bg-[#6B21A8] hover:bg-[#7E22CE] text-white font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Rückgängig</span>
          </button>
          <button
            type="button"
            onClick={() => setTrashToast(null)}
            aria-label="Hinweis schließen"
            className="text-slate-400 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
