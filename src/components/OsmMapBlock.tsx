import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ExternalLink,
  Loader2,
  LocateFixed,
  MapPin,
  Minus,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  buildOsmEmbedUrl,
  buildOsmViewUrl,
  normalizeOsmMapData,
  OSM_LAYER_OPTIONS,
  panOsmCenter,
  parseOsmInputCoordsOrUrl,
  parseOsmMapContent,
  requestDeviceGpsLocation,
  saveLastGpsLocation,
  serializeOsmMapContent,
  type OsmMapBlockData,
  type OsmMapLayer,
} from '../lib/osmMap.ts';
import type { OsmSearchResult } from '../types.ts';

interface OsmMapBlockProps {
  content: string;
  width: number;
  canEdit: boolean;
  interactive: boolean;
  disableIframePointer?: boolean;
  autoLocate?: boolean;
  onAutoLocateHandled?: () => void;
  onChange: (nextContent: string, immediate?: boolean) => void;
}

export function OsmMapBlock({
  content,
  width,
  canEdit,
  interactive,
  disableIframePointer = false,
  autoLocate = false,
  onAutoLocateHandled,
  onChange,
}: OsmMapBlockProps) {
  const data = useMemo(() => parseOsmMapContent(content), [content]);
  const dataRef = useRef(data);
  dataRef.current = data;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<OsmSearchResult[]>([]);
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsFeedback, setGpsFeedback] = useState<{
    kind: 'info' | 'error';
    text: string;
  } | null>(null);
  const [isResizingHeight, setIsResizingHeight] = useState(false);
  const [draftHeight, setDraftHeight] = useState<number | null>(null);
  const autoLocatedOnceRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const effectiveData: OsmMapBlockData = useMemo(
    () =>
      draftHeight !== null
        ? normalizeOsmMapData({ ...data, height: draftHeight })
        : data,
    [data, draftHeight]
  );

  const embedUrl = useMemo(
    () => buildOsmEmbedUrl(effectiveData, Math.max(260, Math.round(width))),
    [effectiveData, width]
  );
  const viewUrl = useMemo(() => buildOsmViewUrl(effectiveData), [effectiveData]);

  const commitData = useCallback(
    (patch: Partial<OsmMapBlockData>, immediate = true) => {
      if (!canEdit) return;
      const next = normalizeOsmMapData({ ...dataRef.current, ...patch });
      dataRef.current = next;
      onChangeRef.current(serializeOsmMapContent(next), immediate);
    },
    [canEdit]
  );

  const handleLocateMe = useCallback(
    async (isAutomatic = false) => {
      if (!canEdit || locatingGps) return;
      setLocatingGps(true);
      setGpsFeedback({ kind: 'info', text: 'GPS-Position wird ermittelt…' });
      setSearchError(null);

      try {
        const pos = await requestDeviceGpsLocation(isAutomatic ? 9000 : 12000);
        if (!mountedRef.current) return;

        const coordFallback = `${pos.lat.toFixed(4)}, ${pos.lon.toFixed(4)}`;
        commitData(
          {
            lat: pos.lat,
            lon: pos.lon,
            zoom: 16,
            label: coordFallback,
            showMarker: true,
          },
          true
        );
        saveLastGpsLocation(pos.lat, pos.lon, coordFallback);

        // Try to resolve a human-readable street/city name via backend Nominatim proxy
        try {
          const rev = await api.reverseOsmLocation(pos.lat, pos.lon);
          if (!mountedRef.current) return;
          if (rev.label) {
            commitData(
              {
                lat: pos.lat,
                lon: pos.lon,
                zoom: 16,
                label: rev.label,
                showMarker: true,
              },
              true
            );
            saveLastGpsLocation(pos.lat, pos.lon, rev.label);
          }
        } catch {
          // Keep coordinates if reverse geocoding is unavailable
        }

        if (mountedRef.current) {
          const accText =
            pos.accuracyMeters !== null && pos.accuracyMeters > 0
              ? ` (±${pos.accuracyMeters} m)`
              : '';
          setGpsFeedback({
            kind: 'info',
            text: `Aktuelle GPS-Position übernommen${accText}`,
          });
          setTimeout(() => {
            if (mountedRef.current) {
              setGpsFeedback((prev) => (prev?.kind === 'info' ? null : prev));
            }
          }, 4000);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        const message =
          (err as Error).message || 'GPS-Position konnte nicht ermittelt werden.';
        setGpsFeedback({
          kind: 'error',
          text: isAutomatic
            ? `${message} Du kannst den Ort auch unter „Ort & Optionen“ suchen.`
            : message,
        });
      } finally {
        if (mountedRef.current) {
          setLocatingGps(false);
        }
      }
    },
    [canEdit, commitData, locatingGps]
  );

  // Automatically locate via GPS when a brand-new map block is inserted
  useEffect(() => {
    if (!autoLocate || !canEdit || autoLocatedOnceRef.current) return;
    autoLocatedOnceRef.current = true;
    onAutoLocateHandled?.();
    void handleLocateMe(true);
  }, [autoLocate, canEdit, handleLocateMe, onAutoLocateHandled]);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const q = searchQuery.trim();
    if (!q) return;

    setSearchError(null);
    const direct = parseOsmInputCoordsOrUrl(q);
    if (direct) {
      setSearchResults([]);
      commitData(
        {
          lat: direct.lat,
          lon: direct.lon,
          zoom: direct.zoom ?? Math.max(data.zoom, 14),
          label:
            data.label && data.label !== 'Berlin'
              ? data.label
              : `${direct.lat.toFixed(4)}, ${direct.lon.toFixed(4)}`,
        },
        true
      );
      return;
    }

    if (q.length < 2) {
      setSearchError('Bitte mindestens 2 Zeichen eingeben.');
      return;
    }

    setSearching(true);
    try {
      const res = await api.searchOsmPlaces(q);
      setSearchResults(res.results);
      if (res.results.length === 0) {
        setSearchError(
          'Kein passender Ort gefunden. Tipp: Auch Koordinaten (z. B. 48.137, 11.575) funktionieren.'
        );
      }
    } catch (err) {
      setSearchError((err as Error).message || 'Ortssuche fehlgeschlagen.');
    } finally {
      setSearching(false);
    }
  };

  const handleSelectResult = (item: OsmSearchResult) => {
    const shortLabel = item.displayName.split(',')[0]?.trim() || item.displayName.slice(0, 80);
    commitData(
      {
        lat: item.lat,
        lon: item.lon,
        zoom: Math.max(data.zoom, 14),
        label: shortLabel.slice(0, 140),
        showMarker: true,
      },
      true
    );
    setSearchResults([]);
    setSearchError(null);
    setGpsFeedback(null);
  };

  const handlePan = (dxFraction: number, dyFraction: number) => {
    if (!canEdit) return;
    const moved = panOsmCenter(data, dxFraction, dyFraction, width);
    onChange(serializeOsmMapContent(moved), true);
  };

  const handleHeightResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEdit || !interactive) return;
    e.stopPropagation();
    e.preventDefault();
    const startY = e.clientY;
    const origHeight = data.height;
    setIsResizingHeight(true);

    const onMove = (me: PointerEvent) => {
      const nextH = Math.max(200, Math.min(640, Math.round(origHeight + (me.clientY - startY))));
      setDraftHeight(nextH);
    };
    const onUp = (me: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const finalH = Math.max(200, Math.min(640, Math.round(origHeight + (me.clientY - startY))));
      setIsResizingHeight(false);
      setDraftHeight(null);
      commitData({ height: finalH }, true);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const iframeBlocked = !interactive || disableIframePointer || isResizingHeight;
  const currentLayerLabel =
    OSM_LAYER_OPTIONS.find((opt) => opt.id === effectiveData.layer)?.label ?? 'Standard';

  return (
    <div className="p-2.5 space-y-2 select-none">
      {/* Map Header Bar */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <MapPin className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold truncate">
              {effectiveData.label || 'OpenStreetMap-Ausschnitt'}
            </div>
            <div className="text-[10px] opacity-65 font-mono tabular-nums truncate">
              {effectiveData.lat.toFixed(5)}, {effectiveData.lon.toFixed(5)} · Zoom{' '}
              {effectiveData.zoom}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {canEdit && interactive && (
            <>
              <button
                type="button"
                onClick={() => void handleLocateMe(false)}
                disabled={locatingGps}
                title="Aktuelle GPS-Position verwenden"
                aria-label="Aktuelle GPS-Position verwenden"
                className="h-6 px-2 rounded-lg text-[11px] font-medium flex items-center gap-1 border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:text-[#6B21A8] dark:hover:text-purple-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {locatingGps ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[#6B21A8] dark:text-purple-400" />
                ) : (
                  <LocateFixed className="w-3 h-3" />
                )}
                <span className="hidden sm:inline">GPS</span>
              </button>

              <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-white/80 dark:bg-slate-900/70">
                <button
                  type="button"
                  onClick={() => commitData({ zoom: Math.max(2, data.zoom - 1) }, true)}
                  disabled={data.zoom <= 2}
                  title="Herauszoomen"
                  aria-label="Herauszoomen"
                  className="w-6 h-6 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => commitData({ zoom: Math.min(19, data.zoom + 1) }, true)}
                  disabled={data.zoom >= 19}
                  title="Hineinzoomen"
                  aria-label="Hineinzoomen"
                  className="w-6 h-6 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 border-l border-slate-200 dark:border-slate-700 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSettingsOpen((prev) => !prev)}
                title="Ort suchen & Kartenausschnitt anpassen"
                className={`h-6 px-2 rounded-lg text-[11px] font-medium flex items-center gap-1 border transition-colors cursor-pointer ${
                  settingsOpen
                    ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                    : 'bg-white/80 dark:bg-slate-900/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>Ort & Optionen</span>
              </button>
            </>
          )}

          <a
            href={viewUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="In OpenStreetMap öffnen"
            className="h-6 px-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 hover:text-[#6B21A8] dark:hover:text-purple-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 text-[11px]"
          >
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* Inline GPS status or error banner */}
      {gpsFeedback && (
        <div
          className={`flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11px] border ${
            gpsFeedback.kind === 'error'
              ? 'bg-amber-50/90 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200'
              : 'bg-purple-50/90 dark:bg-purple-950/30 border-purple-200 dark:border-purple-900/60 text-purple-900 dark:text-purple-200'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {locatingGps ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <LocateFixed className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="leading-snug">{gpsFeedback.text}</span>
          </div>
          {!locatingGps && (
            <button
              type="button"
              onClick={() => setGpsFeedback(null)}
              aria-label="Hinweis schließen"
              className="opacity-60 hover:opacity-100 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Collapsible Search & Map Options Panel */}
      {canEdit && interactive && settingsOpen && (
        <div className="p-2.5 rounded-xl bg-slate-50/95 dark:bg-[#111318]/95 border border-slate-200 dark:border-slate-700/80 space-y-2.5 text-slate-800 dark:text-slate-100 select-text">
          {/* Place / Coords / OSM URL Search + One-Tap GPS */}
          <form onSubmit={handleSearchSubmit} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Ort suchen, Koordinaten (Breite, Länge) oder OpenStreetMap-Link
              </label>
              <button
                type="button"
                disabled={locatingGps}
                onClick={() => void handleLocateMe(false)}
                className="h-6 px-2 rounded-md border border-purple-200 dark:border-purple-800/70 bg-purple-50 dark:bg-purple-950/40 text-[11px] font-medium text-[#6B21A8] dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-950/70 disabled:opacity-50 flex items-center gap-1 cursor-pointer"
              >
                {locatingGps ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <LocateFixed className="w-3 h-3" />
                )}
                <span>Mein Standort (GPS)</span>
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="z. B. Brandenburger Tor, 48.137, 11.575 oder OSM-URL"
                  className="w-full h-8 pl-8 pr-7 rounded-lg bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-purple-500/30 focus:border-purple-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults([]);
                      setSearchError(null);
                    }}
                    aria-label="Eingabe löschen"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={searching || !searchQuery.trim()}
                className="h-8 px-3 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-xs font-medium disabled:opacity-50 flex items-center gap-1 shrink-0 cursor-pointer"
              >
                {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Suchen'}
              </button>
            </div>
            {searchError && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">{searchError}</p>
            )}
            {searchResults.length > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161922] divide-y divide-slate-100 dark:divide-slate-800 max-h-40 overflow-y-auto">
                {searchResults.map((item, idx) => (
                  <button
                    key={`${item.lat}-${item.lon}-${idx}`}
                    type="button"
                    onClick={() => handleSelectResult(item)}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-purple-50 dark:hover:bg-purple-950/35 flex items-start gap-2 cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5 text-[#6B21A8] dark:text-purple-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs text-slate-800 dark:text-slate-100 truncate">
                        {item.displayName}
                      </div>
                      <div className="text-[10px] font-mono tabular-nums text-slate-400">
                        {item.lat.toFixed(5)}, {item.lon.toFixed(5)}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </form>

          {/* Label + Map Style */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Beschriftung
              </label>
              <input
                type="text"
                value={data.label}
                maxLength={140}
                onChange={(e) => commitData({ label: e.target.value }, false)}
                placeholder="z. B. Treffpunkt oder Projektstandort"
                className="w-full h-7 px-2 rounded-lg bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-purple-500/30 focus:border-purple-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Kartenstil
              </label>
              <div className="grid grid-cols-4 gap-1">
                {OSM_LAYER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => commitData({ layer: opt.id as OsmMapLayer }, true)}
                    className={`h-7 px-1 rounded-md text-[10px] font-medium truncate border transition-colors cursor-pointer ${
                      data.layer === opt.id
                        ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                        : 'bg-white dark:bg-[#161922] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Fine-tune Pan, Zoom, Height & Marker */}
          <div className="flex items-center justify-between gap-3 flex-wrap pt-0.5">
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                Ausschnitt:
              </span>
              <button
                type="button"
                onClick={() => handlePan(-0.25, 0)}
                title="Nach Westen verschieben"
                aria-label="Nach Westen verschieben"
                className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161922] hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => handlePan(0, -0.25)}
                title="Nach Norden verschieben"
                aria-label="Nach Norden verschieben"
                className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161922] hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => handlePan(0, 0.25)}
                title="Nach Süden verschieben"
                aria-label="Nach Süden verschieben"
                className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161922] hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => handlePan(0.25, 0)}
                title="Nach Osten verschieben"
                aria-label="Nach Osten verschieben"
                className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161922] hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
              >
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <span>Zoom</span>
                <input
                  type="range"
                  min={2}
                  max={19}
                  step={1}
                  value={data.zoom}
                  onChange={(e) => commitData({ zoom: Number(e.target.value) }, false)}
                  className="w-20 accent-[#6B21A8]"
                />
                <span className="font-mono tabular-nums w-5 text-right">{data.zoom}</span>
              </label>

              <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={data.showMarker}
                  onChange={(e) => commitData({ showMarker: e.target.checked }, true)}
                  className="rounded accent-[#6B21A8]"
                />
                <span>Marker</span>
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Embedded OpenStreetMap Viewport */}
      <div
        className="relative w-full rounded-lg overflow-hidden border border-slate-200/90 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-900"
        style={{ height: `${effectiveData.height}px` }}
      >
        <iframe
          src={embedUrl}
          title={`OpenStreetMap: ${effectiveData.label || 'Kartenausschnitt'}`}
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          sandbox="allow-scripts allow-same-origin allow-popups"
          className={`w-full h-full border-0 block ${iframeBlocked ? 'pointer-events-none' : ''}`}
        />
      </div>

      {/* Footer Attribution + Bottom Height Resize Handle */}
      <div className="flex items-center justify-between gap-2 text-[10px] opacity-70">
        <div className="flex items-center gap-1.5 truncate">
          <span>{currentLayerLabel}</span>
          <span>·</span>
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-[#6B21A8] dark:hover:text-purple-400"
          >
            © OpenStreetMap-Mitwirkende
          </a>
        </div>
        {canEdit && interactive && (
          <div
            onPointerDown={handleHeightResizeStart}
            title="Kartenhöhe per Ziehen anpassen"
            className="px-2 py-0.5 rounded cursor-ns-resize hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center gap-1 font-mono tabular-nums"
          >
            <span>{effectiveData.height} px</span>
            <span className="inline-block w-4 h-1 rounded-full bg-slate-400/70" />
          </div>
        )}
      </div>
    </div>
  );
}
