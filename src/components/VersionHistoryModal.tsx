import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Folder,
  History,
  Paperclip,
  PenTool,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { parseOsmMapContent } from '../lib/osmMap.ts';
import type {
  Notebook,
  NotebookVersionDetail,
  NotebookVersionMeta,
  NotebookVersionPagePreview,
  NotebookVersionTrigger,
  PermissionLevel,
} from '../types.ts';

interface VersionHistoryModalProps {
  notebook: Notebook;
  notebookPermission: PermissionLevel | null;
  onClose: () => void;
  onRestored: (result: {
    notebookId: string;
    restoredSectionIds: string[];
    restoredPageIds: string[];
    singlePage: boolean;
  }) => Promise<void> | void;
}

type VersionFilter = 'all' | NotebookVersionTrigger;

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function triggerLabel(trigger: NotebookVersionTrigger): string {
  if (trigger === 'manual') return 'Manuell';
  if (trigger === 'pre_restore') return 'Sicherung';
  return 'Automatisch';
}

function triggerBadgeClass(trigger: NotebookVersionTrigger): string {
  if (trigger === 'manual') {
    return 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200';
  }
  if (trigger === 'pre_restore') {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200';
  }
  return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
}

function defaultVersionTitle(v: NotebookVersionMeta): string {
  if (v.label.trim()) return v.label.trim();
  if (v.triggerType === 'manual') return 'Manuelle Version';
  if (v.triggerType === 'pre_restore') return 'Automatische Sicherung vor Wiederherstellung';
  return 'Automatischer Schnappschuss';
}

function pageStatusBadge(status: NotebookVersionPagePreview['statusVsLive']): {
  label: string;
  className: string;
} {
  if (status === 'same') {
    return {
      label: 'Aktuell',
      className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
    };
  }
  if (status === 'modified') {
    return {
      label: 'Geändert',
      className: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
    };
  }
  return {
    label: 'Nur in dieser Version',
    className: 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  };
}

export function VersionHistoryModal({
  notebook,
  notebookPermission,
  onClose,
  onRestored,
}: VersionHistoryModalProps) {
  const [versions, setVersions] = useState<NotebookVersionMeta[]>([]);
  const [effectivePerm, setEffectivePerm] = useState<PermissionLevel | null>(notebookPermission);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [detail, setDetail] = useState<NotebookVersionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [filter, setFilter] = useState<VersionFilter>('all');
  const [newLabel, setNewLabel] = useState('');
  const [savingVersion, setSavingVersion] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmRestoreAll, setConfirmRestoreAll] = useState(false);
  const [confirmRestorePageId, setConfirmRestorePageId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [expandedPages, setExpandedPages] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canEdit = effectivePerm === 'write' || effectivePerm === 'admin';
  const canDelete = effectivePerm === 'admin';

  const loadVersions = useCallback(
    async (preferSelectId?: string | null) => {
      setLoadingList(true);
      setError(null);
      try {
        const res = await api.listNotebookVersions(notebook.id);
        setVersions(res.versions);
        setEffectivePerm(res.permission);
        setSelectedVersionId((prev) => {
          if (preferSelectId && res.versions.some((v) => v.id === preferSelectId)) {
            return preferSelectId;
          }
          if (prev && res.versions.some((v) => v.id === prev)) {
            return prev;
          }
          return res.versions[0]?.id ?? null;
        });
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoadingList(false);
      }
    },
    [notebook.id]
  );

  const loadDetail = useCallback(
    async (versionId: string) => {
      setLoadingDetail(true);
      setError(null);
      setConfirmRestoreAll(false);
      setConfirmRestorePageId(null);
      setConfirmDeleteId(null);
      try {
        const res = await api.getNotebookVersionDetail(notebook.id, versionId);
        setDetail(res.version);
      } catch (err) {
        setDetail(null);
        setError((err as Error).message);
      } finally {
        setLoadingDetail(false);
      }
    },
    [notebook.id]
  );

  useEffect(() => {
    loadVersions();
  }, [loadVersions]);

  useEffect(() => {
    if (selectedVersionId) {
      loadDetail(selectedVersionId);
    } else {
      setDetail(null);
    }
  }, [selectedVersionId, loadDetail]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const counts = useMemo(
    () => ({
      all: versions.length,
      manual: versions.filter((v) => v.triggerType === 'manual').length,
      auto: versions.filter((v) => v.triggerType === 'auto').length,
      pre_restore: versions.filter((v) => v.triggerType === 'pre_restore').length,
    }),
    [versions]
  );

  const filteredVersions = useMemo(
    () => (filter === 'all' ? versions : versions.filter((v) => v.triggerType === filter)),
    [versions, filter]
  );

  const handleCreateManualVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || savingVersion) return;
    setSavingVersion(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createNotebookVersion(notebook.id, newLabel.trim());
      setNewLabel('');
      setNotice(`Version v${res.version.versionNumber} wurde gespeichert.`);
      await loadVersions(res.version.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingVersion(false);
    }
  };

  const handleRestoreNotebook = async () => {
    if (!detail || !canEdit) return;
    setBusyAction('restore-all');
    setError(null);
    setNotice(null);
    try {
      const res = await api.restoreNotebookVersion(notebook.id, detail.id);
      setConfirmRestoreAll(false);
      await onRestored({
        notebookId: notebook.id,
        restoredSectionIds: res.restoredSectionIds,
        restoredPageIds: res.restoredPageIds,
        singlePage: false,
      });
      const backupNote = res.backupVersion
        ? ` Der vorherige Stand wurde als v${res.backupVersion.versionNumber} gesichert.`
        : '';
      setNotice(`Notizbuch wurde auf Version v${detail.versionNumber} wiederhergestellt.${backupNote}`);
      await loadVersions(detail.id);
      await loadDetail(detail.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreSinglePage = async (page: NotebookVersionPagePreview) => {
    if (!detail || !canEdit) return;
    setBusyAction(`restore-page:${page.id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await api.restoreNotebookVersion(notebook.id, detail.id, page.id);
      setConfirmRestorePageId(null);
      await onRestored({
        notebookId: notebook.id,
        restoredSectionIds: res.restoredSectionIds,
        restoredPageIds: res.restoredPageIds,
        singlePage: true,
      });
      const backupNote = res.backupVersion
        ? ` Sicherung v${res.backupVersion.versionNumber} erstellt.`
        : '';
      setNotice(`Seite „${page.title}“ wurde aus v${detail.versionNumber} wiederhergestellt.${backupNote}`);
      await loadVersions(detail.id);
      await loadDetail(detail.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteVersion = async (versionId: string) => {
    if (!canDelete) return;
    setBusyAction(`delete:${versionId}`);
    setError(null);
    setNotice(null);
    try {
      await api.deleteNotebookVersion(notebook.id, versionId);
      setConfirmDeleteId(null);
      setNotice('Version wurde dauerhaft entfernt.');
      await loadVersions(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const togglePagePreview = (pageId: string) => {
    setExpandedPages((prev) => ({ ...prev, [pageId]: !prev[pageId] }));
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-[86vh] bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-white shadow-xs"
              style={{ backgroundColor: notebook.color || '#6B21A8' }}
            >
              <History className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                Versionsverlauf – {notebook.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Manuelle Meilensteine und automatische Schnappschüsse vergleichen oder wiederherstellen.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => loadVersions(selectedVersionId)}
              title="Aktualisieren"
              className="w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loadingList ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Versionsverlauf schließen"
              className="w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Manual Snapshot Bar + Filter Tabs */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#13161E] flex flex-col gap-2.5 shrink-0">
          {canEdit && (
            <form onSubmit={handleCreateManualVersion} className="flex items-center gap-2">
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                maxLength={160}
                placeholder="Neuen Versionsstand benennen (optional, z. B. „Vor Umbau“ oder „Stand Q2“)..."
                className="flex-1 min-w-0 px-3 py-1.5 rounded-lg text-sm bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500/30 focus:border-purple-500"
              />
              <button
                type="submit"
                disabled={savingVersion}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#6B21A8] hover:bg-[#581C87] text-white disabled:opacity-50 transition-colors shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingVersion ? 'Speichere...' : 'Version speichern'}
              </button>
            </form>
          )}

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'Alle', count: counts.all },
                  { id: 'manual', label: 'Manuell', count: counts.manual },
                  { id: 'auto', label: 'Automatisch', count: counts.auto },
                  { id: 'pre_restore', label: 'Sicherungen', count: counts.pre_restore },
                ] as const
              ).map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`text-[10px] tabular-nums px-1.5 py-0.2 rounded-full ${
                        active
                          ? 'bg-white/20 text-white dark:bg-slate-900/15 dark:text-slate-900'
                          : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {!canEdit && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Nur-Lese-Zugriff – Wiederherstellen erfordert Schreibrechte
              </span>
            )}
          </div>
        </div>

        {/* Feedback Banners */}
        {(error || notice) && (
          <div className="px-5 pt-3 shrink-0 space-y-2">
            {error && (
              <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {notice && (
              <div className="px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{notice}</span>
              </div>
            )}
          </div>
        )}

        {/* Split-Pane Main Area */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left Pane: Timeline List */}
          <div className="w-full md:w-80 lg:w-88 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 overflow-y-auto p-3 space-y-1.5 shrink-0 max-h-56 md:max-h-none bg-[#FAFAFC] dark:bg-[#12151D]">
            {loadingList && versions.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">Lade Versionen...</div>
            ) : filteredVersions.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-2">
                <History className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-600" />
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {versions.length === 0
                    ? 'Noch keine Versionen vorhanden'
                    : 'Keine Versionen in dieser Kategorie'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {versions.length === 0
                    ? 'Speichere oben manuell einen Stand oder bearbeite Notizen für automatische Schnappschüsse.'
                    : 'Wähle oben einen anderen Filter aus.'}
                </p>
              </div>
            ) : (
              filteredVersions.map((v) => {
                const selected = v.id === selectedVersionId;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelectedVersionId(v.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer ${
                      selected
                        ? 'bg-white dark:bg-[#1B202C] border-purple-400 dark:border-purple-500/70 shadow-xs ring-1 ring-purple-500/20'
                        : 'bg-white/70 dark:bg-[#161922]/70 border-slate-200/80 dark:border-slate-800 hover:bg-white dark:hover:bg-[#1A1E29]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-900">
                          v{v.versionNumber}
                        </span>
                        <span
                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${triggerBadgeClass(v.triggerType)}`}
                        >
                          {triggerLabel(v.triggerType)}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {formatDateTime(v.createdAt)}
                      </span>
                    </div>

                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100 line-clamp-2">
                      {defaultVersionTitle(v)}
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate">{v.createdByName}</span>
                      <span className="tabular-nums shrink-0">
                        {v.summary.sectionCount} Abschn. · {v.summary.pageCount} S.
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Right Pane: Selected Version Detail & Diff Inspector */}
          <div className="flex-1 min-w-0 overflow-y-auto p-5">
            {!selectedVersionId ? (
              <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 dark:text-slate-400 gap-2 py-12">
                <BookmarkCheck className="w-8 h-8 text-slate-300 dark:text-slate-600" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  Wähle eine Version zur Vorschau aus
                </p>
                <p className="text-xs max-w-sm">
                  Du kannst Inhalte vergleichen, einzelne Seiten zurückholen oder das gesamte Notizbuch wiederherstellen.
                </p>
              </div>
            ) : loadingDetail ? (
              <div className="py-16 text-center text-xs text-slate-500">Lade Versionsdetails...</div>
            ) : !detail ? (
              <div className="py-16 text-center text-xs text-slate-500">
                Versionsdetails konnten nicht geladen werden.
              </div>
            ) : (
              <div className="space-y-4">
                {/* Selected Version Summary Card */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#13161E] space-y-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-900">
                          v{detail.versionNumber}
                        </span>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded ${triggerBadgeClass(detail.triggerType)}`}
                        >
                          {triggerLabel(detail.triggerType)}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {formatDateTime(detail.createdAt)} · {detail.createdByName}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        {defaultVersionTitle(detail)}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                        Notizbuchname in Version: <span className="font-medium text-slate-800 dark:text-slate-200">{detail.notebookName}</span>
                        {' · '}
                        {detail.summary.sectionCount} Abschnitte · {detail.summary.pageCount} Seiten ·{' '}
                        {detail.summary.blockCount} Blöcke · {detail.summary.strokeCount} Skizzen ·{' '}
                        {detail.summary.attachmentCount} Anhänge
                      </p>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {canEdit && !confirmRestoreAll && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => {
                            setConfirmRestoreAll(true);
                            setConfirmDeleteId(null);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#6B21A8] hover:bg-[#581C87] text-white disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Notizbuch wiederherstellen
                        </button>
                      )}
                      {canDelete && confirmDeleteId !== detail.id && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => {
                            setConfirmDeleteId(detail.id);
                            setConfirmRestoreAll(false);
                          }}
                          title="Diese Version dauerhaft löschen"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Löschen
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Inline Confirmation: Full Notebook Restore */}
                  {confirmRestoreAll && (
                    <div className="p-3 rounded-lg bg-purple-50 dark:bg-purple-950/35 border border-purple-200 dark:border-purple-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-2 text-xs text-purple-950 dark:text-purple-100">
                        <ShieldCheck className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
                        <span>
                          Gesamtes Notizbuch auf <strong>v{detail.versionNumber}</strong> zurücksetzen? Der aktuelle
                          Stand wird zuvor automatisch als Sicherungsversion gespeichert.
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => setConfirmRestoreAll(false)}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Abbrechen
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={handleRestoreNotebook}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#6B21A8] hover:bg-[#581C87] text-white disabled:opacity-50 cursor-pointer"
                        >
                          {busyAction === 'restore-all' ? 'Stelle wieder her...' : 'Jetzt wiederherstellen'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Inline Confirmation: Delete Version */}
                  {confirmDeleteId === detail.id && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <span className="text-xs text-red-800 dark:text-red-200">
                        Version <strong>v{detail.versionNumber}</strong> endgültig aus dem Verlauf löschen? Das aktuelle
                        Notizbuch bleibt unverändert.
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Abbrechen
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleDeleteVersion(detail.id)}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 cursor-pointer"
                        >
                          {busyAction === `delete:${detail.id}` ? 'Lösche...' : 'Endgültig löschen'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Diff Summary vs Live */}
                  <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-2 flex-wrap text-xs">
                    {detail.diffSummary.pagesModified === 0 &&
                    detail.diffSummary.pagesOnlyInVersion === 0 &&
                    detail.diffSummary.pagesOnlyInLive === 0 ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Inhalte entsprechen dem aktuellen Live-Stand.
                      </span>
                    ) : (
                      <>
                        <span className="text-slate-500 dark:text-slate-400 font-medium">
                          Vergleich mit aktuellem Stand:
                        </span>
                        {detail.diffSummary.pagesModified > 0 && (
                          <span className="px-2 py-0.5 rounded bg-amber-100/80 text-amber-800 dark:bg-amber-900/35 dark:text-amber-200 tabular-nums">
                            {detail.diffSummary.pagesModified}{' '}
                            {detail.diffSummary.pagesModified === 1 ? 'geänderte Seite' : 'geänderte Seiten'}
                          </span>
                        )}
                        {detail.diffSummary.pagesOnlyInVersion > 0 && (
                          <span className="px-2 py-0.5 rounded bg-blue-100/80 text-blue-800 dark:bg-blue-900/35 dark:text-blue-200 tabular-nums">
                            {detail.diffSummary.pagesOnlyInVersion} nur in dieser Version
                          </span>
                        )}
                        {detail.diffSummary.pagesOnlyInLive > 0 && (
                          <span className="px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300 tabular-nums">
                            {detail.diffSummary.pagesOnlyInLive} neuer im Live-Stand
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Sections & Pages Inspector */}
                {detail.sections.length === 0 ? (
                  <div className="p-8 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                    Diese Version enthält keine aktiven Abschnitte.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {detail.sections.map((sec) => (
                      <div
                        key={sec.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-[#161922]"
                      >
                        <div className="px-3.5 py-2.5 bg-slate-50/90 dark:bg-slate-900/50 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: sec.color }}
                            />
                            <Folder className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {sec.name}
                            </span>
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              ({sec.pages.length} {sec.pages.length === 1 ? 'Seite' : 'Seiten'})
                            </span>
                          </div>
                          {sec.statusVsLive !== 'same' && (
                            <span
                              className={`text-[10px] font-medium px-2 py-0.5 rounded ${
                                sec.statusVsLive === 'missing_in_live'
                                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                                  : 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                              }`}
                            >
                              {sec.statusVsLive === 'missing_in_live' ? 'Im Live-Stand entfernt' : 'Geändert'}
                            </span>
                          )}
                        </div>

                        {sec.pages.length === 0 ? (
                          <div className="px-4 py-3 text-xs text-slate-400">Keine Seiten in diesem Abschnitt.</div>
                        ) : (
                          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                            {sec.pages.map((pg) => {
                              const badge = pageStatusBadge(pg.statusVsLive);
                              const isExpanded = Boolean(expandedPages[pg.id]);
                              const confirmingThisPage = confirmRestorePageId === pg.id;

                              return (
                                <div key={pg.id} className="px-3.5 py-2.5 space-y-2">
                                  <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <button
                                      type="button"
                                      onClick={() => togglePagePreview(pg.id)}
                                      className="flex items-center gap-2 min-w-0 text-left group cursor-pointer"
                                    >
                                      {isExpanded ? (
                                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      ) : (
                                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      )}
                                      <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                      <span className="text-xs font-medium text-slate-900 dark:text-slate-100 group-hover:text-purple-700 dark:group-hover:text-purple-300 truncate">
                                        {pg.title || 'Unbenannte Seite'}
                                      </span>
                                      <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0 ${badge.className}`}>
                                        {badge.label}
                                      </span>
                                    </button>

                                    <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                                      <span className="inline-flex items-center gap-1 tabular-nums" title="Textblöcke">
                                        <FileText className="w-3 h-3" />
                                        {pg.blockCount}
                                      </span>
                                      <span className="inline-flex items-center gap-1 tabular-nums" title="Skizzen">
                                        <PenTool className="w-3 h-3" />
                                        {pg.strokeCount}
                                      </span>
                                      <span className="inline-flex items-center gap-1 tabular-nums" title="Anhänge">
                                        <Paperclip className="w-3 h-3" />
                                        {pg.attachmentCount}
                                      </span>

                                      {canEdit && !confirmingThisPage && (
                                        <button
                                          type="button"
                                          disabled={busyAction !== null}
                                          onClick={() => setConfirmRestorePageId(pg.id)}
                                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-900/30 hover:bg-purple-100 dark:hover:bg-purple-900/50 disabled:opacity-50 cursor-pointer"
                                        >
                                          <RotateCcw className="w-3 h-3" />
                                          Seite wiederherstellen
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {confirmingThisPage && (
                                    <div className="ml-5 p-2.5 rounded-lg bg-purple-50/90 dark:bg-purple-950/35 border border-purple-200 dark:border-purple-800/60 flex items-center justify-between gap-2 flex-wrap">
                                      <span className="text-[11px] text-purple-950 dark:text-purple-100">
                                        Nur die Seite <strong>„{pg.title}“</strong> aus v{detail.versionNumber}{' '}
                                        wiederherstellen? (Sicherung wird automatisch angelegt.)
                                      </span>
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={busyAction !== null}
                                          onClick={() => setConfirmRestorePageId(null)}
                                          className="px-2 py-1 rounded text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                                        >
                                          Abbrechen
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busyAction !== null}
                                          onClick={() => handleRestoreSinglePage(pg)}
                                          className="px-2.5 py-1 rounded text-[11px] font-semibold bg-[#6B21A8] hover:bg-[#581C87] text-white disabled:opacity-50 cursor-pointer"
                                        >
                                          {busyAction === `restore-page:${pg.id}`
                                            ? 'Stelle wieder her...'
                                            : 'Bestätigen'}
                                        </button>
                                      </div>
                                    </div>
                                  )}

                                  {isExpanded && (
                                    <div className="ml-5 pt-1 space-y-2">
                                      {pg.blocks.length > 0 ? (
                                        <div className="space-y-1.5">
                                          {pg.blocks.map((blk) => {
                                            if (blk.blockType === 'map') {
                                              const mapData = parseOsmMapContent(blk.content);
                                              return (
                                                <div
                                                  key={blk.id}
                                                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 font-sans"
                                                >
                                                  <span className="font-semibold text-purple-700 dark:text-purple-300">
                                                    OpenStreetMap:
                                                  </span>{' '}
                                                  {mapData.label || 'Kartenausschnitt'}{' '}
                                                  <span className="text-slate-500 font-mono tabular-nums">
                                                    ({mapData.lat.toFixed(4)}, {mapData.lon.toFixed(4)} · Zoom {mapData.zoom})
                                                  </span>
                                                </div>
                                              );
                                            }
                                            return (
                                              <div
                                                key={blk.id}
                                                className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words font-sans"
                                              >
                                                {blk.content.trim() || (
                                                  <span className="italic text-slate-400">Leerer Textblock</span>
                                                )}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      ) : (
                                        <p className="text-[11px] text-slate-400 italic">
                                          Keine Textblöcke auf dieser Seite.
                                        </p>
                                      )}

                                      {pg.attachmentNames.length > 0 && (
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="text-[11px] text-slate-500">Anhänge:</span>
                                          {pg.attachmentNames.map((name, idx) => (
                                            <span
                                              key={`${pg.id}-att-${idx}`}
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-700 dark:text-slate-300"
                                            >
                                              <Paperclip className="w-3 h-3 text-slate-400" />
                                              {name}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
