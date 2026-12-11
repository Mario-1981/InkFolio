import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Check,
  CheckSquare,
  Code2,
  Eye,
  EyeOff,
  File as FileIcon,
  FileCode2,
  FileText,
  Film,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Lock,
  MapPin,
  PenTool,
  Type,
  X,
} from 'lucide-react';

export type CanvasLayerKind = 'ink' | 'block' | 'attachment';

export interface CanvasLayerDescriptor {
  key: string;
  kind: CanvasLayerKind;
  id: string;
  title: string;
  subtitle: string;
  blockType?: 'note' | 'checklist' | 'code' | 'markdown' | 'map';
  attachmentKind?: 'image' | 'video' | 'pdf' | 'file';
  hidden: boolean;
  locked?: boolean;
  isFixed?: boolean;
  isDefaultTopInk?: boolean;
  strokeCount?: number;
}

interface LayersPanelProps {
  /** Layers ordered from bottom (index 0) to top (index length - 1). */
  layersBottomToTop: CanvasLayerDescriptor[];
  canEdit: boolean;
  selectedWindowKey: string | null;
  onSelectWindow: (key: string | null) => void;
  onToggleVisibility: (key: string) => void;
  onSetVisibilityBulk: (keys: string[], hidden: boolean) => void;
  onSoloLayers: (keys: string[]) => void;
  onShowAll: () => void;
  onHideAll: () => void;
  onMoveKeysStep: (keys: string[], direction: 'up' | 'down') => void;
  onReorderByDrop: (
    draggedKeys: string[],
    targetKey: string,
    position: 'above' | 'below'
  ) => void;
  onResetInkToTop: () => void;
  onClose: () => void;
}

function LayerTypeIcon({ layer }: { layer: CanvasLayerDescriptor }) {
  if (layer.kind === 'ink') {
    return (
      <span className="w-7 h-7 rounded-lg bg-purple-100 dark:bg-purple-900/50 text-[#6B21A8] dark:text-purple-300 flex items-center justify-center shrink-0">
        <PenTool className="w-3.5 h-3.5" />
      </span>
    );
  }
  if (layer.kind === 'block') {
    const Icon =
      layer.blockType === 'checklist'
        ? CheckSquare
        : layer.blockType === 'code'
          ? Code2
          : layer.blockType === 'markdown'
            ? FileCode2
            : layer.blockType === 'map'
              ? MapPin
              : Type;
    return (
      <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
        <Icon className="w-3.5 h-3.5" />
      </span>
    );
  }
  const Icon =
    layer.attachmentKind === 'image'
      ? ImageIcon
      : layer.attachmentKind === 'video'
        ? Film
        : layer.attachmentKind === 'pdf'
          ? FileText
          : FileIcon;
  return (
    <span className="w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
      <Icon className="w-3.5 h-3.5" />
    </span>
  );
}

export function LayersPanel({
  layersBottomToTop,
  canEdit,
  selectedWindowKey,
  onSelectWindow,
  onToggleVisibility,
  onSetVisibilityBulk,
  onSoloLayers,
  onShowAll,
  onHideAll,
  onMoveKeysStep,
  onReorderByDrop,
  onResetInkToTop,
  onClose,
}: LayersPanelProps) {
  // Visual list is topmost first (Vordergrund -> Hintergrund)
  const layersTopToBottom = useMemo(
    () => [...layersBottomToTop].reverse(),
    [layersBottomToTop]
  );

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const lastClickedIdxRef = useRef<number | null>(null);
  const [draggingKeys, setDraggingKeys] = useState<string[]>([]);
  const [dropIndicator, setDropIndicator] = useState<{
    targetKey: string;
    position: 'above' | 'below';
  } | null>(null);

  const validSelectedKeys = useMemo(() => {
    const existing = new Set(layersTopToBottom.map((l) => l.key));
    return Array.from(selectedKeys).filter((k) => existing.has(k));
  }, [layersTopToBottom, selectedKeys]);

  const hiddenCount = useMemo(
    () => layersTopToBottom.filter((l) => l.hidden).length,
    [layersTopToBottom]
  );

  const inkLayer = useMemo(
    () => layersTopToBottom.find((l) => l.kind === 'ink') ?? null,
    [layersTopToBottom]
  );
  const inkIsAtTop =
    layersTopToBottom.length > 0 && layersTopToBottom[0].kind === 'ink';
  const showResetInkBanner =
    canEdit && inkLayer !== null && (!inkIsAtTop || !inkLayer.isDefaultTopInk);

  const allSelected =
    layersTopToBottom.length > 0 &&
    validSelectedKeys.length === layersTopToBottom.length;

  const selectedHasVisible = validSelectedKeys.some(
    (k) => !layersTopToBottom.find((l) => l.key === k)?.hidden
  );
  const selectedHasHidden = validSelectedKeys.some(
    (k) => layersTopToBottom.find((l) => l.key === k)?.hidden
  );

  const toggleMultiSelect = (key: string, visualIdx: number, shiftKey: boolean) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedIdxRef.current !== null) {
        const start = Math.min(lastClickedIdxRef.current, visualIdx);
        const end = Math.max(lastClickedIdxRef.current, visualIdx);
        for (let i = start; i <= end; i++) {
          const item = layersTopToBottom[i];
          if (item) next.add(item.key);
        }
      } else if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
    lastClickedIdxRef.current = visualIdx;
  };

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(layersTopToBottom.map((l) => l.key)));
    }
  };

  const canMoveSelectedUp = useMemo(() => {
    if (!canEdit || validSelectedKeys.length === 0) return false;
    const sel = new Set(validSelectedKeys);
    // In top-to-bottom list, moving "up" (toward Vordergrund) is possible if any selected item has an unselected item above it
    for (let i = 1; i < layersTopToBottom.length; i++) {
      if (sel.has(layersTopToBottom[i].key) && !sel.has(layersTopToBottom[i - 1].key)) {
        return true;
      }
    }
    return false;
  }, [canEdit, layersTopToBottom, validSelectedKeys]);

  const canMoveSelectedDown = useMemo(() => {
    if (!canEdit || validSelectedKeys.length === 0) return false;
    const sel = new Set(validSelectedKeys);
    for (let i = 0; i < layersTopToBottom.length - 1; i++) {
      if (sel.has(layersTopToBottom[i].key) && !sel.has(layersTopToBottom[i + 1].key)) {
        return true;
      }
    }
    return false;
  }, [canEdit, layersTopToBottom, validSelectedKeys]);

  return (
    <>
      {/* Mobile backdrop overlay */}
      <div
        aria-hidden="true"
        onClick={onClose}
        onPointerDown={(e) => e.stopPropagation()}
        className="md:hidden fixed inset-0 z-40 bg-black/45 backdrop-blur-xs"
      />
      <aside
        aria-label="Ebenen-Verwaltung"
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        onDragOver={(e) => e.stopPropagation()}
        onDrop={(e) => e.stopPropagation()}
        className="fixed inset-x-0 bottom-0 z-50 max-h-[78dvh] rounded-t-3xl pb-safe md:pb-0 md:inset-x-auto md:absolute md:top-3 md:right-3 md:bottom-3 md:z-[35] md:w-80 md:max-w-[calc(100%-1.5rem)] md:max-h-none md:rounded-2xl border-t md:border border-slate-200 dark:border-slate-700 bg-white/98 dark:bg-[#161922]/98 backdrop-blur-md shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Mobile grab handle */}
        <div className="md:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>
        {/* Header */}
        <div className="px-3.5 py-2.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
            Ebenen
          </h3>
          <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
            {layersTopToBottom.length}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={onShowAll}
              title="Alle Ebenen einblenden"
              className="h-7 px-2 rounded-lg text-[11px] font-medium text-[#6B21A8] dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950/50 flex items-center gap-1 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Alle</span>
            </button>
          )}
          {hiddenCount < layersTopToBottom.length && (
            <button
              type="button"
              onClick={onHideAll}
              title="Alle Ebenen ausblenden"
              aria-label="Alle Ebenen ausblenden"
              className="w-7 h-7 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <EyeOff className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Ebenen schließen"
            aria-label="Ebenen schließen"
            className="w-7 h-7 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Restore Default Topmost Handwriting Banner */}
      {showResetInkBanner && (
        <div className="px-3 py-2 border-b border-purple-200/70 dark:border-purple-900/60 bg-purple-50/75 dark:bg-purple-950/35 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-purple-900 dark:text-purple-200 leading-tight">
            Handschrift verschoben
          </span>
          <button
            type="button"
            onClick={onResetInkToTop}
            className="h-7 px-2 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
          >
            <ArrowUpToLine className="w-3 h-3" />
            <span>Ganz nach vorne</span>
          </button>
        </div>
      )}

      {/* Multi-Select Bulk Action Bar */}
      <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/80 dark:bg-[#12151d] flex flex-wrap items-center justify-between gap-1.5 shrink-0">
        <button
          type="button"
          onClick={handleToggleSelectAll}
          className="h-7 px-2 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
        >
          <span
            className={`w-3.5 h-3.5 rounded border flex items-center justify-center transition-colors ${
              allSelected
                ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                : validSelectedKeys.length > 0
                  ? 'bg-purple-100 dark:bg-purple-950/60 border-[#6B21A8] text-[#6B21A8] dark:text-purple-300'
                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#161922]'
            }`}
          >
            {allSelected ? (
              <Check className="w-2.5 h-2.5 stroke-[3]" />
            ) : validSelectedKeys.length > 0 ? (
              <span className="w-1.5 h-0.5 bg-current rounded-full" />
            ) : null}
          </span>
          <span>
            {validSelectedKeys.length > 0
              ? `${validSelectedKeys.length} gewählt`
              : 'Mehrfachauswahl'}
          </span>
        </button>

        {validSelectedKeys.length > 0 && (
          <div className="flex items-center gap-1">
            {selectedHasVisible && (
              <button
                type="button"
                onClick={() => onSetVisibilityBulk(validSelectedKeys, true)}
                title="Ausgewählte Ebenen ausblenden"
                className="h-7 px-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#6B21A8] text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                <EyeOff className="w-3 h-3" />
                <span>Aus</span>
              </button>
            )}
            {selectedHasHidden && (
              <button
                type="button"
                onClick={() => onSetVisibilityBulk(validSelectedKeys, false)}
                title="Ausgewählte Ebenen einblenden"
                className="h-7 px-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#6B21A8] text-[11px] font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                <Eye className="w-3 h-3" />
                <span>Ein</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onSoloLayers(validSelectedKeys)}
              title="Nur ausgewählte Ebenen anzeigen"
              className="h-7 px-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#6B21A8] text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Solo
            </button>
            {canEdit && (
              <>
                <button
                  type="button"
                  disabled={!canMoveSelectedUp}
                  onClick={() => onMoveKeysStep(validSelectedKeys, 'up')}
                  title="Ausgewählte eine Ebene nach vorne"
                  aria-label="Ausgewählte nach vorne"
                  className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#6B21A8] disabled:opacity-35 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canMoveSelectedDown}
                  onClick={() => onMoveKeysStep(validSelectedKeys, 'down')}
                  title="Ausgewählte eine Ebene nach hinten"
                  aria-label="Ausgewählte nach hinten"
                  className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#6B21A8] disabled:opacity-35 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Layer Stack */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
        <div className="px-1.5 pb-0.5 flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
          <span>Vordergrund (vorne)</span>
          {hiddenCount > 0 && (
            <span className="text-amber-600 dark:text-amber-400 normal-case tracking-normal">
              {hiddenCount} ausgeblendet
            </span>
          )}
        </div>

        {layersTopToBottom.map((layer, visualIdx) => {
          const isChecked = selectedKeys.has(layer.key);
          const isCanvasSelected = selectedWindowKey === layer.key;
          const isDraggingThis = draggingKeys.includes(layer.key);
          const isDropAbove =
            dropIndicator?.targetKey === layer.key &&
            dropIndicator.position === 'above';
          const isDropBelow =
            dropIndicator?.targetKey === layer.key &&
            dropIndicator.position === 'below';
          const isTopmost = visualIdx === 0;
          const isBottommost = visualIdx === layersTopToBottom.length - 1;

          return (
            <div
              key={layer.key}
              draggable={canEdit}
              onDragStart={(e) => {
                if (!canEdit) return;
                const keysToDrag =
                  selectedKeys.has(layer.key) && validSelectedKeys.length > 0
                    ? validSelectedKeys
                    : [layer.key];
                setDraggingKeys(keysToDrag);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', keysToDrag.join(','));
              }}
              onDragOver={(e) => {
                if (!canEdit || draggingKeys.length === 0) return;
                e.preventDefault();
                e.stopPropagation();
                if (draggingKeys.includes(layer.key)) {
                  setDropIndicator(null);
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                const position =
                  e.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
                setDropIndicator({ targetKey: layer.key, position });
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDropIndicator((prev) =>
                    prev?.targetKey === layer.key ? null : prev
                  );
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!canEdit || draggingKeys.length === 0) return;
                if (!draggingKeys.includes(layer.key)) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const position =
                    e.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
                  onReorderByDrop(draggingKeys, layer.key, position);
                }
                setDraggingKeys([]);
                setDropIndicator(null);
              }}
              onDragEnd={() => {
                setDraggingKeys([]);
                setDropIndicator(null);
              }}
              onClick={(e) => {
                if (e.shiftKey || e.ctrlKey || e.metaKey) {
                  toggleMultiSelect(layer.key, visualIdx, e.shiftKey);
                  return;
                }
                if (layer.kind !== 'ink' && !layer.hidden) {
                  onSelectWindow(layer.key);
                }
              }}
              className={`relative group rounded-xl border px-2 py-2 flex items-center gap-2 transition-colors select-none ${
                layer.kind === 'ink'
                  ? isChecked
                    ? 'border-[#6B21A8] bg-purple-50/90 dark:bg-purple-950/50'
                    : 'border-purple-200/90 dark:border-purple-800/70 bg-purple-50/45 dark:bg-purple-950/20 hover:bg-purple-50/80 dark:hover:bg-purple-950/35'
                  : isChecked
                    ? 'border-[#6B21A8] bg-purple-50/70 dark:bg-purple-950/35'
                    : isCanvasSelected
                      ? 'border-purple-300 dark:border-purple-700 bg-slate-50 dark:bg-slate-800/75'
                      : 'border-slate-200/70 dark:border-slate-800 bg-white dark:bg-[#1a1e29]/80 hover:border-slate-300 dark:hover:border-slate-700'
              } ${layer.hidden ? 'opacity-55' : ''} ${
                isDraggingThis ? 'opacity-40 scale-[0.98]' : ''
              } ${canEdit ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
            >
              {/* Crisp drop indicator bar */}
              {isDropAbove && (
                <div className="pointer-events-none absolute -top-1 left-2 right-2 h-0.5 rounded-full bg-[#6B21A8] dark:bg-purple-400 shadow-xs" />
              )}
              {isDropBelow && (
                <div className="pointer-events-none absolute -bottom-1 left-2 right-2 h-0.5 rounded-full bg-[#6B21A8] dark:bg-purple-400 shadow-xs" />
              )}

              {/* Multi-select checkbox */}
              <button
                type="button"
                aria-label={`${layer.title} für Mehrfachauswahl markieren`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleMultiSelect(layer.key, visualIdx, e.shiftKey);
                }}
                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  isChecked
                    ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111318] hover:border-[#6B21A8]'
                }`}
              >
                {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
              </button>

              {canEdit && (
                <GripVertical className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
              )}

              <LayerTypeIcon layer={layer} />

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`text-xs font-medium truncate ${
                      layer.hidden
                        ? 'line-through text-slate-500 dark:text-slate-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {layer.title}
                  </span>
                  {layer.isFixed && (
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide bg-[#6B21A8]/12 dark:bg-purple-400/20 text-[#6B21A8] dark:text-purple-300 shrink-0">
                      Fest
                    </span>
                  )}
                  {layer.locked && (
                    <Lock className="w-3 h-3 text-amber-500 shrink-0" aria-label="Gesperrt" />
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {layer.subtitle}
                </p>
              </div>

              {/* Quick Reorder + Visibility Toggle */}
              <div
                className="flex items-center gap-1 md:gap-0.5 shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                {canEdit && (
                  <div className="flex md:flex-col items-center gap-0.5 md:gap-0">
                    <button
                      type="button"
                      disabled={isTopmost}
                      onClick={() => onMoveKeysStep([layer.key], 'up')}
                      title="Eine Ebene nach vorne"
                      aria-label={`${layer.title} eine Ebene nach vorne`}
                      className="w-8 h-8 md:w-5 md:h-4 rounded-lg md:rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 disabled:opacity-25 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowUp className="w-3.5 h-3.5 md:w-3 md:h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={isBottommost}
                      onClick={() => onMoveKeysStep([layer.key], 'down')}
                      title="Eine Ebene nach hinten"
                      aria-label={`${layer.title} eine Ebene nach hinten`}
                      className="w-8 h-8 md:w-5 md:h-4 rounded-lg md:rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 disabled:opacity-25 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowDown className="w-3.5 h-3.5 md:w-3 md:h-3" />
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => onToggleVisibility(layer.key)}
                  title={layer.hidden ? 'Ebene einblenden' : 'Ebene ausblenden'}
                  aria-label={
                    layer.hidden
                      ? `${layer.title} einblenden`
                      : `${layer.title} ausblenden`
                  }
                  className={`w-9 h-9 md:w-7 md:h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                    layer.hidden
                      ? 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  {layer.hidden ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          );
        })}

        <div className="px-1.5 pt-1 text-[10px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
          Hintergrund (hinten)
        </div>
      </div>

      {/* Footer Hint */}
      <div className="px-3.5 py-2 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-[#12151d] text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
        {canEdit
          ? 'Pfeile oder Ziehen zum Verschieben · Checkbox für Mehrfachauswahl'
          : 'Nur Lesezugriff: Sichtbarkeit wird lokal für diese Ansicht umgeschaltet'}
      </div>
      </aside>
    </>
  );
}
