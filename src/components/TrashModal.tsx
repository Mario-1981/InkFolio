import React, { useEffect, useState, useCallback } from 'react';
import {
  BookOpen,
  Clock,
  FileText,
  Folder,
  RefreshCw,
  RotateCcw,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { TrashEntityType, TrashItem } from '../types.ts';

interface TrashModalProps {
  isAdmin: boolean;
  onClose: () => void;
  onRestored: (restored: { notebookId: string; sectionId?: string; pageId?: string }) => Promise<void> | void;
  onTrashChanged: (count: number, retentionDays: number) => void;
  onOpenAdminRetention?: () => void;
}

type TrashFilter = 'all' | TrashEntityType;

function formatRemainingTime(expiresAtIso: string): { label: string; urgent: boolean } {
  const diffMs = Date.parse(expiresAtIso) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    return { label: 'Läuft heute ab', urgent: true };
  }
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  if (days <= 1) {
    return { label: 'Noch 1 Tag', urgent: true };
  }
  return { label: `Noch ${days} Tage`, urgent: days <= 3 };
}

function formatDeletedAt(iso: string): string {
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

export function TrashModal({
  isAdmin,
  onClose,
  onRestored,
  onTrashChanged,
  onOpenAdminRetention,
}: TrashModalProps) {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [retentionDays, setRetentionDays] = useState<number>(30);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [filter, setFilter] = useState<TrashFilter>('all');
  const [error, setError] = useState<string | null>(null);

  const loadTrash = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listTrash();
      setItems(res.items);
      setRetentionDays(res.retentionDays);
      onTrashChanged(res.items.length, res.retentionDays);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onTrashChanged]);

  useEffect(() => {
    loadTrash();
  }, [loadTrash]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleRestore = async (item: TrashItem) => {
    const key = `${item.entityType}:${item.id}`;
    setBusyKey(key);
    setError(null);
    try {
      const res = await api.restoreTrashItem(item.entityType, item.id);
      const next = items.filter((i) => !(i.entityType === item.entityType && i.id === item.id));
      setItems(next);
      onTrashChanged(next.length, retentionDays);
      await onRestored(res.restored);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const handlePermanentDelete = async (item: TrashItem) => {
    const key = `${item.entityType}:${item.id}`;
    setBusyKey(key);
    setError(null);
    try {
      await api.permanentlyDeleteTrashItem(item.entityType, item.id);
      const next = items.filter((i) => !(i.entityType === item.entityType && i.id === item.id));
      setItems(next);
      setConfirmDeleteKey(null);
      onTrashChanged(next.length, retentionDays);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleEmptyTrash = async () => {
    setBusyKey('empty');
    setError(null);
    try {
      await api.emptyTrash();
      setItems([]);
      setConfirmEmpty(false);
      onTrashChanged(0, retentionDays);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const counts = {
    all: items.length,
    notebook: items.filter((i) => i.entityType === 'notebook').length,
    section: items.filter((i) => i.entityType === 'section').length,
    page: items.filter((i) => i.entityType === 'page').length,
  };

  const filteredItems = filter === 'all' ? items : items.filter((i) => i.entityType === filter);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[84vh] bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Papierkorb
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Gelöschte Elemente werden nach{' '}
                <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                  {retentionDays} {retentionDays === 1 ? 'Tag' : 'Tagen'}
                </span>{' '}
                automatisch endgültig entfernt.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={loadTrash}
              title="Aktualisieren"
              className="w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Papierkorb schließen"
              className="w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="px-5 py-2.5 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 flex-wrap shrink-0 bg-[#F8F9FB] dark:bg-[#13161E]">
          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: 'all', label: 'Alle', count: counts.all },
                { id: 'notebook', label: 'Notizbücher', count: counts.notebook },
                { id: 'section', label: 'Abschnitte', count: counts.section },
                { id: 'page', label: 'Seiten', count: counts.page },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#6B21A8] text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      active ? 'text-purple-100' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="mx-5 mt-3 px-3.5 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Item List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 pane-scroll">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-400">Papierkorb wird geladen…</div>
          ) : filteredItems.length === 0 ? (
            <div className="py-14 px-6 text-center">
              <Trash2 className="w-9 h-9 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {items.length === 0
                  ? 'Der Papierkorb ist leer'
                  : 'Keine gelöschten Elemente in dieser Kategorie'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Gelöschte Notizbücher, Abschnitte und Seiten erscheinen hier und können jederzeit
                wiederhergestellt werden.
              </p>
            </div>
          ) : (
            filteredItems.map((item) => {
              const key = `${item.entityType}:${item.id}`;
              const isBusy = busyKey === key || busyKey === 'empty';
              const isConfirming = confirmDeleteKey === key;
              const remaining = formatRemainingTime(item.expiresAt);
              const TypeIcon =
                item.entityType === 'notebook'
                  ? BookOpen
                  : item.entityType === 'section'
                    ? Folder
                    : FileText;
              const typeLabel =
                item.entityType === 'notebook'
                  ? 'Notizbuch'
                  : item.entityType === 'section'
                    ? 'Abschnitt'
                    : 'Seite';

              const contextPath =
                item.entityType === 'notebook'
                  ? item.childSummary || 'Notizbuch'
                  : item.entityType === 'section'
                    ? `In „${item.notebookName}“${item.childSummary ? ` · ${item.childSummary}` : ''}`
                    : `In „${item.notebookName} / ${item.sectionName || 'Abschnitt'}“`;

              return (
                <div
                  key={key}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5 relative">
                      <TypeIcon className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                      {item.color && (
                        <span
                          className="w-2 h-2 rounded-full absolute -top-0.5 -right-0.5 border border-white dark:border-[#161922]"
                          style={{ backgroundColor: item.color }}
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                          {item.name}
                        </span>
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                          {typeLabel}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {contextPath}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                        <span>
                          Gelöscht am {formatDeletedAt(item.deletedAt)}
                          {item.deletedByName ? ` von ${item.deletedByName}` : ''}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            remaining.urgent
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          <span>{remaining.label}</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                    {isConfirming ? (
                      <>
                        <span className="text-xs text-red-600 dark:text-red-400 font-medium mr-1">
                          Endgültig löschen?
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handlePermanentDelete(item)}
                          className="h-8 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                        >
                          Ja
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteKey(null)}
                          className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Abbrechen
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRestore(item)}
                          className="h-8 px-3 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Wiederherstellen</span>
                        </button>
                        {item.canPermanentlyDelete && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmDeleteKey(key);
                              setConfirmEmpty(false);
                            }}
                            title="Endgültig löschen"
                            className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:border-red-300 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#13161E] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div>
            {isAdmin && onOpenAdminRetention ? (
              <button
                type="button"
                onClick={onOpenAdminRetention}
                className="text-xs font-medium text-[#6B21A8] dark:text-purple-400 hover:underline flex items-center gap-1.5 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>Aufbewahrungszeit im Admin-Bereich anpassen ({retentionDays} Tage)</span>
              </button>
            ) : (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Aufbewahrungszeit: {retentionDays} {retentionDays === 1 ? 'Tag' : 'Tage'}
              </span>
            )}
          </div>

          {items.length > 0 && (
            <div className="flex items-center gap-2">
              {confirmEmpty ? (
                <>
                  <span className="text-xs text-red-600 dark:text-red-400 font-medium">
                    Alle {items.length} Elemente endgültig löschen?
                  </span>
                  <button
                    type="button"
                    disabled={busyKey === 'empty'}
                    onClick={handleEmptyTrash}
                    className="h-8 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                  >
                    {busyKey === 'empty' ? 'Leere…' : 'Endgültig leeren'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmEmpty(false)}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Abbrechen
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmEmpty(true);
                    setConfirmDeleteKey(null);
                  }}
                  className="h-8 px-3 rounded-lg border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Papierkorb leeren</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
