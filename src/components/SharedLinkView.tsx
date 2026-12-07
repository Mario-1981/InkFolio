import React, { useEffect, useState } from 'react';
import { BookOpen, Lock, Menu, Moon, Sun } from 'lucide-react';
import { api } from '../lib/api.ts';
import { NoteCanvas } from './NoteCanvas.tsx';
import type { SharedNotebookPagePayload, SharedViewPayload } from '../types.ts';

interface SharedLinkViewProps {
  token: string;
  darkMode: boolean;
  onToggleDark: () => void;
}

const noop = () => {
  // Read-only view
};

export function SharedLinkView({ token, darkMode, onToggleDark }: SharedLinkViewProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requiresPassword, setRequiresPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [data, setData] = useState<SharedViewPayload | null>(null);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getPublicShare(token)
      .then((res) => {
        if (!active) return;
        if (res.requiresPassword) {
          setRequiresPassword(true);
        } else if (res.data) {
          setData(res.data);
          const firstPage = res.data.sections.flatMap((s) => s.pages)[0];
          setActivePageId(firstPage?.page.id ?? null);
        }
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlocking(true);
    setError(null);
    try {
      const res = await api.unlockPublicShare(token, password);
      setRequiresPassword(false);
      setData(res.data);
      const firstPage = res.data.sections.flatMap((s) => s.pages)[0];
      setActivePageId(firstPage?.page.id ?? null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUnlocking(false);
    }
  };

  if (loading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#F8F9FB] dark:bg-[#0E1015] text-sm text-slate-500">
        Geteilte Notiz wird geladen…
      </div>
    );
  }

  if (requiresPassword) {
    return (
      <div className="min-h-screen w-full bg-[#F8F9FB] dark:bg-[#0E1015] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="flex items-center gap-2.5 mb-5">
            <span className="w-9 h-9 rounded-xl bg-[#6B21A8] text-white flex items-center justify-center">
              <Lock className="w-4 h-4" />
            </span>
            <div>
              <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Passwortgeschützte Freigabe
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Bitte gib das Passwort ein, um den geteilten Inhalt anzusehen.
              </p>
            </div>
          </div>

          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-200">
              {error}
            </div>
          )}

          <form onSubmit={handleUnlock} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Freigabe-Passwort
              </label>
              <input
                type="password"
                required
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Passwort eingeben"
                className="w-full h-11 px-3.5 rounded-xl bg-white dark:bg-[#111318] border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#6B21A8]"
              />
            </div>
            <button
              type="submit"
              disabled={unlocking}
              className="w-full h-11 rounded-xl bg-[#6B21A8] hover:bg-[#581C87] disabled:opacity-50 text-white text-sm font-medium cursor-pointer"
            >
              {unlocking ? 'Wird geprüft…' : 'Freigabe öffnen'}
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 text-center">
            <a
              href="/"
              className="text-xs font-medium text-slate-500 hover:text-[#6B21A8] dark:text-slate-400 dark:hover:text-purple-400"
            >
              Zur InkFolio-Anmeldung
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen w-full bg-[#F8F9FB] dark:bg-[#0E1015] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center">
          <div className="w-10 h-10 rounded-xl bg-[#6B21A8]/10 text-[#6B21A8] dark:text-purple-400 flex items-center justify-center mx-auto mb-3">
            <BookOpen className="w-5 h-5" />
          </div>
          <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Freigabe nicht verfügbar
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
            {error || 'Dieser Freigabelink existiert nicht mehr.'}
          </p>
          <a
            href="/"
            className="mt-5 inline-flex items-center justify-center h-10 px-4 rounded-xl bg-[#6B21A8] text-white text-sm font-medium"
          >
            Zu InkFolio wechseln
          </a>
        </div>
      </div>
    );
  }

  const allPages: SharedNotebookPagePayload[] = data.sections.flatMap((s) => s.pages);
  const currentPagePayload =
    allPages.find((p) => p.page.id === activePageId) || allPages[0] || null;
  const showSidebar =
    data.targetType === 'notebook' || data.targetType === 'section' || allPages.length > 1;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#F8F9FB] dark:bg-[#151821] border-r border-slate-200 dark:border-slate-800 overflow-y-auto pane-scroll p-3 space-y-4">
      <div className="flex items-center gap-2 px-1">
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ backgroundColor: data.notebookColor }}
        />
        <span className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
          {data.notebookName}
        </span>
      </div>

      {data.sections.map((sec) => (
        <div key={sec.id} className="space-y-1">
          <div className="px-2 flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span
              className="w-2 h-2 rounded-xs shrink-0"
              style={{ backgroundColor: sec.color }}
            />
            <span className="truncate">{sec.name}</span>
          </div>
          <div className="space-y-0.5">
            {sec.pages.map((item) => {
              const active = item.page.id === currentPagePayload?.page.id;
              return (
                <button
                  key={item.page.id}
                  type="button"
                  onClick={() => {
                    setActivePageId(item.page.id);
                    setSidebarOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-sm truncate transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#202431] text-slate-900 dark:text-white font-medium border border-slate-200 dark:border-slate-700'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {item.page.title || 'Unbenannte Seite'}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-white dark:bg-[#111318]">
      <header className="h-[52px] shrink-0 px-3 sm:px-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#151821] flex items-center justify-between gap-4 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          {showSidebar && (
            <button
              type="button"
              aria-label="Seitenübersicht öffnen"
              onClick={() => setSidebarOpen((v) => !v)}
              className="lg:hidden w-10 h-10 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}
          <a
            href="/"
            className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-lg bg-[#6B21A8] text-white flex items-center justify-center">
              <BookOpen className="w-4 h-4" />
            </span>
            <span>InkFolio</span>
          </a>
        </div>

        <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
          <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
            {data.targetType === 'section' && data.sectionName
              ? `${data.notebookName} / ${data.sectionName}`
              : data.notebookName}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {data.targetType === 'page'
              ? 'Geteilte Seite'
              : data.targetType === 'section'
                ? 'Geteilter Abschnitt'
                : 'Geteiltes Notizbuch'}{' '}
            · Nur Lesezugriff
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleDark}
            title={darkMode ? 'Heller Modus' : 'Dunkelmodus'}
            className="w-10 h-10 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <a
            href="/"
            className="h-9 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center whitespace-nowrap"
          >
            Anmelden
          </a>
        </div>
      </header>

      <div className="flex-1 flex min-h-0 relative">
        {showSidebar && (
          <aside className="hidden lg:block w-[260px] shrink-0 h-full">{sidebarContent}</aside>
        )}

        {showSidebar && sidebarOpen && (
          <div
            className="lg:hidden fixed inset-0 z-40 bg-black/45 backdrop-blur-xs flex"
            onClick={() => setSidebarOpen(false)}
          >
            <div
              className="w-[280px] max-w-[85vw] h-full shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {sidebarContent}
            </div>
          </div>
        )}

        {currentPagePayload ? (
          <NoteCanvas
            page={currentPagePayload.page}
            blocks={currentPagePayload.blocks}
            strokes={currentPagePayload.strokes}
            attachments={currentPagePayload.attachments}
            remotePreviews={{}}
            presence={[]}
            currentUserId="guest"
            permission="read"
            darkMode={darkMode}
            onUpdatePage={noop}
            onUpsertBlock={noop}
            onDeleteBlock={noop}
            onAddStroke={noop}
            onDeleteStrokes={noop}
            onClearStrokes={noop}
            onSendCursor={noop}
            onSendStrokePreview={noop}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
            Dieses geteilte Notizbuch enthält noch keine Seiten.
          </div>
        )}
      </div>
    </div>
  );
}
