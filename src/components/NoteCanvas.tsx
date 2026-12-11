import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Bold,
  Camera,
  CheckSquare,
  ChevronDown,
  Code2,
  Download,
  Edit3,
  Eraser,
  Eye,
  File as FileIcon,
  FileCode2,
  FileText,
  Film,
  GripHorizontal,
  Hand,
  Heading1,
  Heading2,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Lasso,
  Layers,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Lock,
  MapPin,
  Maximize2,
  MousePointer2,
  Palette,
  Paperclip,
  Pen,
  PenTool,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
  RotateCcw,
  RotateCw,
  SquareDashed,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  Unlock,
  ZoomIn,
  ZoomOut,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  isShapeTool,
  type InkPoint,
  type InkStroke,
  type InkToolType,
  type NotePage,
  type PageAttachment,
  type PaperStyle,
  type PermissionLevel,
  type PresenceUser,
  type ShapeToolType,
  type TextBlock,
} from '../types.ts';
import { inkWasmEngine } from '../engine/inkWasm.ts';
import {
  getInitialOsmMapData,
  parseOsmMapContent,
  serializeOsmMapContent,
} from '../lib/osmMap.ts';
import { OsmMapBlock } from './OsmMapBlock.tsx';
import { CameraCaptureModal } from './CameraCaptureModal.tsx';
import { LayersPanel, type CanvasLayerDescriptor } from './LayersPanel.tsx';
import { InkSurfaceRenderer, type CameraTransform, type GraphicsBackend } from '../engine/webGpuRenderer.ts';
import {
  TEXT_FONTS,
  TEXT_SIZES,
  isRichHtmlEmpty,
  sanitizeRichTextHtml,
  toInitialEditorHtml,
} from '../lib/richText.ts';
import { htmlToBasicMarkdown, renderSafeMarkdown } from '../lib/markdown.ts';
import { eraseStrokesWithCapsule } from '../lib/strokeEraser.ts';

export type ActiveCanvasTool =
  | 'select'
  | 'pan'
  | 'precision_eraser'
  | 'eraser'
  | 'lasso'
  | 'rect_select'
  | InkToolType;

interface PaintShapeMeta {
  id: ShapeToolType;
  label: string;
}

interface PaintShapeGroup {
  title: string;
  shapes: PaintShapeMeta[];
}

const PAINT_SHAPE_GROUPS: PaintShapeGroup[] = [
  {
    title: 'Linien & Pfeile',
    shapes: [
      { id: 'line', label: 'Linie' },
      { id: 'arrow', label: 'Pfeil' },
      { id: 'double_arrow', label: 'Doppelpfeil' },
      { id: 'arrow_right', label: 'Blockpfeil rechts' },
      { id: 'arrow_left', label: 'Blockpfeil links' },
      { id: 'arrow_up', label: 'Blockpfeil hoch' },
      { id: 'arrow_down', label: 'Blockpfeil runter' },
    ],
  },
  {
    title: 'Grundformen',
    shapes: [
      { id: 'rect', label: 'Rechteck' },
      { id: 'rounded_rect', label: 'Abgerundetes Rechteck' },
      { id: 'ellipse', label: 'Kreis / Ellipse' },
      { id: 'triangle', label: 'Dreieck' },
      { id: 'right_triangle', label: 'Rechtwinkliges Dreieck' },
      { id: 'diamond', label: 'Raute' },
      { id: 'pentagon', label: 'Fünfeck' },
      { id: 'hexagon', label: 'Sechseck' },
    ],
  },
  {
    title: 'Sterne & Symbole',
    shapes: [
      { id: 'star_4', label: '4-Zacken-Stern' },
      { id: 'star_5', label: '5-Zacken-Stern' },
      { id: 'star_6', label: '6-Zacken-Stern' },
      { id: 'heart', label: 'Herz' },
      { id: 'lightning', label: 'Blitz' },
    ],
  },
  {
    title: 'Sprechblasen',
    shapes: [
      { id: 'callout_rect', label: 'Sprechblase eckig' },
      { id: 'callout_oval', label: 'Sprechblase oval' },
      { id: 'callout_cloud', label: 'Gedankenblase / Wolke' },
    ],
  },
];

const PAINT_SHAPES_FLAT: PaintShapeMeta[] = PAINT_SHAPE_GROUPS.flatMap((g) => g.shapes);

function ShapeIcon({ shape, className = 'w-4 h-4' }: { shape: ShapeToolType; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {shape === 'line' && <line x1="4" y1="20" x2="20" y2="4" />}
      {shape === 'arrow' && (
        <>
          <line x1="4" y1="20" x2="19" y2="5" />
          <polyline points="11 5 19 5 19 13" />
        </>
      )}
      {shape === 'double_arrow' && (
        <>
          <line x1="5" y1="19" x2="19" y2="5" />
          <polyline points="12 5 19 5 19 12" />
          <polyline points="12 19 5 19 5 12" />
        </>
      )}
      {shape === 'arrow_right' && <polygon points="3 9 13 9 13 5 21 12 13 19 13 15 3 15" />}
      {shape === 'arrow_left' && <polygon points="21 9 11 9 11 5 3 12 11 19 11 15 21 15" />}
      {shape === 'arrow_up' && <polygon points="9 21 9 11 5 11 12 3 19 11 15 11 15 21" />}
      {shape === 'arrow_down' && <polygon points="9 3 9 13 5 13 12 21 19 13 15 13 15 3" />}
      {shape === 'rect' && <rect x="3.5" y="5.5" width="17" height="13" />}
      {shape === 'rounded_rect' && <rect x="3.5" y="5.5" width="17" height="13" rx="3.5" ry="3.5" />}
      {shape === 'ellipse' && <ellipse cx="12" cy="12" rx="8.5" ry="6.5" />}
      {shape === 'triangle' && <polygon points="12 4 21 19.5 3 19.5" />}
      {shape === 'right_triangle' && <polygon points="4 4.5 4 19.5 20 19.5" />}
      {shape === 'diamond' && <polygon points="12 3.5 20.5 12 12 20.5 3.5 12" />}
      {shape === 'pentagon' && <polygon points="12 3.5 20.5 9.8 17.2 19.8 6.8 19.8 3.5 9.8" />}
      {shape === 'hexagon' && <polygon points="12 3.5 19.5 7.75 19.5 16.25 12 20.5 4.5 16.25 4.5 7.75" />}
      {shape === 'star_4' && <polygon points="12 3 14.7 9.3 21 12 14.7 14.7 12 21 9.3 14.7 3 12 9.3 9.3" />}
      {shape === 'star_5' && (
        <polygon points="12 3 14.7 8.9 21 9.6 16.3 14 17.6 20.3 12 17.1 6.4 20.3 7.7 14 3 9.6 9.3 8.9" />
      )}
      {shape === 'star_6' && (
        <polygon points="12 2.8 14.4 7.4 19.6 7.4 17 12 19.6 16.6 14.4 16.6 12 21.2 9.6 16.6 4.4 16.6 7 12 4.4 7.4 9.6 7.4" />
      )}
      {shape === 'heart' && (
        <path d="M12 20.2C12 20.2 3.8 14.8 3.8 9.2A4.4 4.4 0 0 1 12 6.8a4.4 4.4 0 0 1 8.2 2.4c0 5.6-8.2 11-8.2 11z" />
      )}
      {shape === 'lightning' && <polygon points="13.5 3 5.5 13 11.5 13 9.5 21 18.5 10.5 12.5 10.5" />}
      {shape === 'callout_rect' && (
        <path d="M4.5 4.5h15a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H11l-4 4v-4H4.5a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1z" />
      )}
      {shape === 'callout_oval' && (
        <path d="M12 4.2c4.9 0 8.8 2.8 8.8 6.3s-3.9 6.3-8.8 6.3c-.9 0-1.8-.1-2.6-.3L5 19.8l1.2-4.2C4.3 14.4 3.2 12.6 3.2 10.5c0-3.5 3.9-6.3 8.8-6.3z" />
      )}
      {shape === 'callout_cloud' && (
        <>
          <path d="M7.2 16.4H6.5a3.5 3.5 0 0 1-.4-6.95A4.6 4.6 0 0 1 15 7.4a3.6 3.6 0 0 1 5.2 3.2 3.4 3.4 0 0 1-2.7 5.8h-8.5z" />
          <circle cx="6.2" cy="19.3" r="1.1" />
          <circle cx="3.8" cy="21" r="0.6" />
        </>
      )}
    </svg>
  );
}

function StrokeEraserIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="m7 17-3.5-3.5a2 2 0 0 1 0-2.8l7.2-7.2a2 2 0 0 1 2.8 0l4.6 4.6a2 2 0 0 1 0 2.8L12 17Z" />
      <path d="M2 21h9" strokeDasharray="2.5 2.5" />
      <path d="m16 16 5 5" />
      <path d="m21 16-5 5" />
    </svg>
  );
}

interface StrokeHistoryEntry {
  deletedStrokes: InkStroke[];
  addedStrokes: InkStroke[];
}

interface PrecisionEraseSession {
  originalStrokesById: Map<string, InkStroke>;
  workingStrokes: InkStroke[];
  touchedOriginIds: Set<string>;
  lastWorld: { x: number; y: number };
}

interface NoteCanvasProps {
  page: NotePage;
  blocks: TextBlock[];
  strokes: InkStroke[];
  attachments?: PageAttachment[];
  maxUploadSizeMb?: number;
  uploading?: boolean;
  uploadError?: string | null;
  remotePreviews: Record<string, InkStroke>;
  presence: PresenceUser[];
  currentUserId: string;
  permission: PermissionLevel;
  darkMode: boolean;
  onUpdatePage: (patch: {
    title?: string;
    paperStyle?: PaperStyle;
    backgroundColor?: string | null;
    inkLayerZIndex?: number | null;
    inkLayerHidden?: boolean;
  }) => void;
  onApplyNotebookBackground?: (backgroundColor: string | null) => void;
  onUpsertBlock: (block: Omit<TextBlock, 'updatedAt'>) => void;
  onDeleteBlock: (blockId: string) => void;
  onAddStroke: (stroke: Omit<InkStroke, 'createdBy' | 'createdAt'>) => void;
  onDeleteStrokes: (strokeIds: string[]) => void;
  onReplaceStrokes?: (
    deletedIds: string[],
    addedStrokes: Omit<InkStroke, 'createdBy' | 'createdAt'>[]
  ) => void;
  onClearStrokes?: () => void;
  onUploadFiles?: (files: File[], worldPos?: { x: number; y: number }) => void;
  onUpdateAttachment?: (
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
  ) => void;
  onDeleteAttachment?: (attId: string) => void;
  onDismissUploadError?: () => void;
  onSendCursor: (x: number | null, y: number | null, isDrawing: boolean) => void;
  onSendStrokePreview: (stroke: InkStroke | null) => void;
}

const PEN_COLORS = [
  { label: 'Tinte Schwarz', value: '#111827' },
  { label: 'Kobaltblau', value: '#1D4ED8' },
  { label: 'InkFolio Violett', value: '#6B21A8' },
  { label: 'Karmesinrot', value: '#BE123C' },
  { label: 'Waldgrün', value: '#15803D' },
  { label: 'Ocker', value: '#B45309' },
  { label: 'Weiß (Dunkelmodus)', value: '#F8FAFC' },
];

const HIGHLIGHTER_COLORS = [
  { label: 'Gelb', value: '#FACC15' },
  { label: 'Mintgrün', value: '#4ADE80' },
  { label: 'Rosa', value: '#F472B6' },
  { label: 'Himmelblau', value: '#38BDF8' },
  { label: 'Orange', value: '#FB923C' },
  { label: 'Lavendel', value: '#C084FC' },
];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function loadSavedColors(storageKey: string, legacyKey?: string): string[] {
  try {
    const raw =
      window.localStorage.getItem(storageKey) ??
      (legacyKey ? window.localStorage.getItem(legacyKey) : null);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c): c is string => typeof c === 'string' && HEX_COLOR_RE.test(c))
      .slice(0, 6);
  } catch {
    return [];
  }
}

function saveCustomColors(storageKey: string, colors: string[]): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(colors.slice(0, 6)));
  } catch {
    // Ignore storage quota or private mode restrictions
  }
}

const PAPER_STYLES: { id: PaperStyle; label: string }[] = [
  { id: 'blank', label: 'Blanko' },
  { id: 'ruled', label: 'Liniert' },
  { id: 'grid', label: 'Kariert' },
  { id: 'dotted', label: 'Gepunktet' },
];

const PAGE_BG_PRESETS = [
  { label: 'Reinweiß', value: '#FFFFFF' },
  { label: 'Warmes Papier', value: '#FAF6EE' },
  { label: 'Pastellgelb', value: '#FEF9C3' },
  { label: 'Salbei', value: '#ECFDF5' },
  { label: 'Eisblau', value: '#EFF6FF' },
  { label: 'Lavendel', value: '#F5F3FF' },
  { label: 'Rosé', value: '#FFF1F2' },
  { label: 'Schiefer', value: '#1E293B' },
  { label: 'Mitternacht', value: '#0F172A' },
];

const WINDOW_BG_PRESETS = [
  { label: 'Weiß', value: '#FFFFFF' },
  { label: 'Creme', value: '#FEFCE8' },
  { label: 'Gelb', value: '#FEF08A' },
  { label: 'Mint', value: '#DCFCE7' },
  { label: 'Eisblau', value: '#DBEAFE' },
  { label: 'Lavendel', value: '#EDE9FE' },
  { label: 'Rosé', value: '#FFE4E6' },
  { label: 'Hellgrau', value: '#F1F5F9' },
  { label: 'Schiefer', value: '#1E293B' },
  { label: 'Tiefdunkel', value: '#0F172A' },
];

function hexToRgba(hex: string, opacityPercent: number): string {
  const clean = HEX_COLOR_RE.test(hex) ? hex : '#FFFFFF';
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  const alpha = Math.max(0, Math.min(1, opacityPercent / 100));
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
}

function isDarkHex(hex: string): boolean {
  if (!HEX_COLOR_RE.test(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 145;
}

function createClientId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function pointInPolygon(x: number, y: number, poly: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-6) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const checks: [number, number][] = [
    [-dx, x1 - minX],
    [dx, maxX - x1],
    [-dy, y1 - minY],
    [dy, maxY - y1],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function extractBlockLayerMeta(block: TextBlock): { title: string; subtitle: string } {
  const truncate = (text: string, fallback: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return fallback;
    return clean.length > 36 ? `${clean.slice(0, 35)}…` : clean;
  };

  if (block.blockType === 'map') {
    const mapData = parseOsmMapContent(block.content);
    return {
      title: truncate(mapData.label, 'Kartenansicht'),
      subtitle: 'Karte (OpenStreetMap)',
    };
  }
  if (block.blockType === 'checklist') {
    const lines = block.content
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const doneCount = lines.filter((l) => /^\[[xX]\]/.test(l)).length;
    const firstLabel = (lines[0] || '').replace(/^\[[ xX]\]\s*/, '');
    return {
      title: truncate(firstLabel, 'Checkliste'),
      subtitle:
        lines.length > 0
          ? `Checkliste · ${doneCount}/${lines.length} erledigt`
          : 'Checkliste',
    };
  }
  if (block.blockType === 'code') {
    const firstLine = block.content
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean);
    return {
      title: truncate(firstLine || '', 'Codeblock'),
      subtitle: 'Codeblock',
    };
  }
  if (block.blockType === 'markdown') {
    const firstLine = block.content
      .split('\n')
      .map((l) => l.replace(/^#+\s*/, '').replace(/^[-*+]\s*(\[[ xX]\]\s*)?/, '').trim())
      .find(Boolean);
    return {
      title: truncate(firstLine || '', 'Markdown'),
      subtitle: 'Markdown',
    };
  }
  // Rich-text note: strip HTML tags safely for plain preview
  const stripped = block.content
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6])>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"');
  return {
    title: truncate(stripped, 'Textfeld'),
    subtitle: 'Textfeld',
  };
}

export function NoteCanvas({
  page,
  blocks,
  strokes,
  attachments = [],
  maxUploadSizeMb = 25,
  uploading = false,
  uploadError = null,
  remotePreviews,
  presence,
  currentUserId,
  permission,
  darkMode,
  onUpdatePage,
  onApplyNotebookBackground,
  onUpsertBlock,
  onDeleteBlock,
  onAddStroke,
  onDeleteStrokes,
  onReplaceStrokes,
  onUploadFiles,
  onUpdateAttachment,
  onDeleteAttachment,
  onDismissUploadError,
  onSendCursor,
  onSendStrokePreview,
}: NoteCanvasProps) {
  const canEdit = permission === 'admin' || permission === 'write';

  const [tool, setTool] = useState<ActiveCanvasTool>(() => {
    if (!canEdit) return 'select';
    if (typeof window !== 'undefined' && window.innerWidth < 768) return 'select';
    return 'pen';
  });
  const [penColor, setPenColor] = useState('#111827');
  const [highlighterColor, setHighlighterColor] = useState('#FACC15');
  const [customPenColors, setCustomPenColors] = useState<string[]>(() =>
    loadSavedColors('inkfolio_custom_pen_colors', 'onenode_custom_pen_colors')
  );
  const [customHighlighterColors, setCustomHighlighterColors] = useState<string[]>(() =>
    loadSavedColors('inkfolio_custom_highlighter_colors', 'onenode_custom_highlighter_colors')
  );
  const [penSize, setPenSize] = useState(3);
  const [highlighterSize, setHighlighterSize] = useState(6);
  const [eraserSize, setEraserSize] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('inkfolio_precision_eraser_size'));
      if (Number.isFinite(saved) && saved >= 4 && saved <= 64) return saved;
    } catch {
      // Ignore storage access errors
    }
    return 16;
  });
  const [eraserCursorPos, setEraserCursorPos] = useState<{ x: number; y: number } | null>(null);
  const [stylusOnly, setStylusOnly] = useState(false);
  const [camera, setCamera] = useState<CameraTransform>({ panX: 0, panY: 0, zoom: 1 });
  const [titleDraft, setTitleDraft] = useState(page.title);
  const [selectedStrokeIds, setSelectedStrokeIds] = useState<Set<string>>(new Set());
  const [selectedWindowKey, setSelectedWindowKey] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<StrokeHistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<StrokeHistoryEntry[]>([]);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileInsertOpen, setMobileInsertOpen] = useState(false);
  const [activeRibbonMenu, setActiveRibbonMenu] = useState<
    'eraser' | 'selection' | 'shapes' | 'ink' | 'insert' | 'page' | null
  >(null);
  const [notebookBgAppliedNotice, setNotebookBgAppliedNotice] = useState(false);
  const [gpuBackend, setGpuBackend] = useState<GraphicsBackend>('canvas2d');
  const [dragOverFiles, setDragOverFiles] = useState(false);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [autoLocateMapBlockId, setAutoLocateMapBlockId] = useState<string | null>(null);
  const [layersPanelOpen, setLayersPanelOpen] = useState(false);
  const [localVisibilityOverrides, setLocalVisibilityOverrides] = useState<Record<string, boolean>>({});
  const ribbonRef = useRef<HTMLDivElement | null>(null);
  const autoFittedPageRef = useRef<string | null>(null);

  const isLayerHidden = useCallback(
    (key: string, persistedHidden?: boolean) => {
      if (!canEdit && key in localVisibilityOverrides) {
        return localVisibilityOverrides[key];
      }
      return Boolean(persistedHidden);
    },
    [canEdit, localVisibilityOverrides]
  );

  const isInkHidden = isLayerHidden('ink', page.inkLayerHidden);

  const updateEraserSize = useCallback((next: number) => {
    const clamped = Math.max(4, Math.min(64, Math.round(next)));
    setEraserSize(clamped);
    try {
      window.localStorage.setItem('inkfolio_precision_eraser_size', String(clamped));
    } catch {
      // Ignore storage quota restrictions
    }
  }, []);

  useEffect(() => {
    if (!activeRibbonMenu) return;
    const onOutside = (e: PointerEvent) => {
      if (ribbonRef.current && !ribbonRef.current.contains(e.target as Node | null)) {
        setActiveRibbonMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveRibbonMenu(null);
    };
    window.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeRibbonMenu]);

  // Keyboard shortcuts for active lasso / rectangular stroke selection
  useEffect(() => {
    if (selectedStrokeIds.size === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Escape') {
        setSelectedStrokeIds(new Set());
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && canEdit) {
        e.preventDefault();
        const toDelete = strokes.filter((s) => selectedStrokeIds.has(s.id));
        if (toDelete.length > 0) {
          setUndoStack((prev) => [
            ...prev.slice(-49),
            { deletedStrokes: toDelete, addedStrokes: [] },
          ]);
          setRedoStack([]);
          onDeleteStrokes(toDelete.map((s) => s.id));
        }
        setSelectedStrokeIds(new Set());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canEdit, onDeleteStrokes, selectedStrokeIds, strokes]);

  // Enforce select/pan when switching to a read-only page
  useEffect(() => {
    if (!canEdit && tool !== 'select' && tool !== 'pan') {
      setTool('select');
    }
  }, [canEdit, tool]);

  // Hide precision eraser cursor ring and window selection when switching tools
  useEffect(() => {
    if (tool !== 'precision_eraser') {
      setEraserCursorPos(null);
    }
    if (tool !== 'select') {
      setSelectedWindowKey(null);
    }
  }, [tool]);

  // Reset undo/redo history and window selection when switching pages
  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
    setSelectedWindowKey(null);
    setLocalVisibilityOverrides({});
    precisionEraseSessionRef.current = null;
    autoFittedPageRef.current = null;
    setCamera({ panX: 0, panY: 0, zoom: 1 });
  }, [page.id]);

  // Keep title synced with remote updates
  useEffect(() => {
    setTitleDraft(page.title);
  }, [page.id, page.title]);

  // Adjust default dark-ink color when switching light/dark mode if user hasn't picked a chromatic color
  useEffect(() => {
    setPenColor((prev) => {
      if (darkMode && prev === '#111827') return '#F8FAFC';
      if (!darkMode && prev === '#F8FAFC') return '#111827';
      return prev;
    });
  }, [darkMode]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<InkSurfaceRenderer | null>(null);
  const activeStrokeRef = useRef<InkStroke | null>(null);
  const lassoPathRef = useRef<{ x: number; y: number }[] | null>(null);
  const rectSelectStartRef = useRef<{ x: number; y: number } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoom: number; midX: number; midY: number; panX: number; panY: number } | null>(null);
  const panStartRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);
  const erasedThisGestureRef = useRef<Set<string>>(new Set());
  const erasedStrokesThisGestureRef = useRef<InkStroke[]>([]);
  const precisionEraseSessionRef = useRef<PrecisionEraseSession | null>(null);
  const rafRef = useRef<number | null>(null);

  // Initialize WebGPU / Canvas2D renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new InkSurfaceRenderer(canvas);
    rendererRef.current = renderer;
    let active = true;
    renderer.initialize().then((backend) => {
      if (active) setGpuBackend(backend);
    });
    return () => {
      active = false;
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  // Render loop trigger
  const scheduleRender = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const renderer = rendererRef.current;
      const container = containerRef.current;
      if (!renderer || !container) return;
      const rect = container.getBoundingClientRect();
      const hideInkNow = isInkHidden && !activeStrokeRef.current;
      const visibleStrokes = precisionEraseSessionRef.current
        ? precisionEraseSessionRef.current.workingStrokes
        : strokes;
      renderer.render({
        width: rect.width,
        height: rect.height,
        dpr: window.devicePixelRatio || 1,
        camera,
        paperStyle: page.paperStyle,
        darkMode,
        strokes: hideInkNow ? [] : visibleStrokes,
        activeStroke: hideInkNow ? null : activeStrokeRef.current,
        remotePreviews: hideInkNow ? [] : Object.values(remotePreviews),
        selectedStrokeIds: hideInkNow ? new Set<string>() : selectedStrokeIds,
        lassoPath: hideInkNow ? null : lassoPathRef.current,
      });
    });
  }, [camera, darkMode, isInkHidden, page.paperStyle, remotePreviews, selectedStrokeIds, strokes]);

  useEffect(() => {
    scheduleRender();
  }, [scheduleRender]);

  // Resize observer so canvas always fits viewport cleanly across orientation changes (iPad/iPhone)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => scheduleRender());
    ro.observe(container);
    return () => ro.disconnect();
  }, [scheduleRender]);

  // Prune stroke cache when strokes change
  useEffect(() => {
    const ids = new Set(strokes.map((s) => s.id));
    rendererRef.current?.pruneCache(ids);
  }, [strokes]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - camera.panX) / camera.zoom,
        y: (clientY - rect.top - camera.panY) / camera.zoom,
      };
    },
    [camera]
  );

  // Paste files / screenshots directly onto the canvas
  useEffect(() => {
    if (!canEdit || !onUploadFiles) return;
    const handlePaste = (e: ClipboardEvent) => {
      const files = e.clipboardData?.files;
      if (!files || files.length === 0) return;
      e.preventDefault();
      setTool('select');
      const offset = (blocks.length + attachments.length) * 32;
      onUploadFiles(Array.from(files), {
        x: Math.max(24, Math.round(64 - camera.panX / camera.zoom + (offset % 140))),
        y: Math.max(24, Math.round(80 - camera.panY / camera.zoom + (offset % 240))),
      });
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [attachments.length, blocks.length, camera.panX, camera.panY, camera.zoom, canEdit, onUploadFiles]);

  const triggerFilePicker = () => {
    if (!canEdit || !onUploadFiles) return;
    fileInputRef.current?.click();
  };

  const isMobileCameraDevice = () => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isIosIpad =
      /iPhone|iPad|iPod/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroidOrMobile = /Android|Mobile/i.test(ua);
    const isCoarsePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    return isIosIpad || isAndroidOrMobile || isCoarsePointer;
  };

  const triggerNativeCameraPicker = () => {
    if (!canEdit || !onUploadFiles) return;
    cameraInputRef.current?.click();
  };

  const triggerCameraCapture = () => {
    if (!canEdit || !onUploadFiles) return;
    if (isMobileCameraDevice()) {
      // On iPhone, iPad, and Android open the native system camera directly
      cameraInputRef.current?.click();
      return;
    }
    setCameraModalOpen(true);
  };

  const handleCapturedPhoto = (file: File) => {
    if (!canEdit || !onUploadFiles) return;
    setTool('select');
    const offset = (blocks.length + attachments.length) * 32;
    onUploadFiles([file], {
      x: Math.max(24, Math.round(64 - camera.panX / camera.zoom + (offset % 140))),
      y: Math.max(24, Math.round(80 - camera.panY / camera.zoom + (offset % 240))),
    });
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (list && list.length > 0 && onUploadFiles) {
      setTool('select');
      const offset = (blocks.length + attachments.length) * 32;
      onUploadFiles(Array.from(list), {
        x: Math.max(24, Math.round(64 - camera.panX / camera.zoom + (offset % 140))),
        y: Math.max(24, Math.round(80 - camera.panY / camera.zoom + (offset % 240))),
      });
    }
    e.target.value = '';
  };

  const handleCanvasDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!canEdit || !onUploadFiles) return;
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!dragOverFiles) setDragOverFiles(true);
    }
  };

  const handleCanvasDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDragOverFiles(false);
    }
  };

  const handleCanvasDrop = (e: React.DragEvent<HTMLDivElement>) => {
    setDragOverFiles(false);
    if (!canEdit || !onUploadFiles) return;
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    e.preventDefault();
    setTool('select');
    const world = screenToWorld(e.clientX, e.clientY);
    onUploadFiles(files, {
      x: Math.max(16, Math.round(world.x)),
      y: Math.max(16, Math.round(world.y)),
    });
  };

  const isInkDrawTool = (t: ActiveCanvasTool): t is InkToolType =>
    t === 'pen' || t === 'fountain' || t === 'highlighter' || isShapeTool(t);

  const commitTitle = () => {
    const trimmed = titleDraft.trim() || 'Unbenannte Seite';
    if (trimmed !== page.title && canEdit) {
      onUpdatePage({ title: trimmed });
    }
  };

  const applyStrokeReplacement = useCallback(
    (deletedIds: string[], addedStrokes: InkStroke[]) => {
      const payloads: Omit<InkStroke, 'createdBy' | 'createdAt'>[] = addedStrokes.map((s) => ({
        id: s.id,
        pageId: s.pageId,
        tool: s.tool,
        color: s.color,
        size: s.size,
        opacity: s.opacity,
        points: s.points,
      }));
      if (onReplaceStrokes) {
        onReplaceStrokes(deletedIds, payloads);
      } else {
        if (deletedIds.length > 0) onDeleteStrokes(deletedIds);
        for (const p of payloads) {
          onAddStroke(p);
        }
      }
    },
    [onAddStroke, onDeleteStrokes, onReplaceStrokes]
  );

  const runPrecisionEraseSegment = useCallback(
    (ax: number, ay: number, bx: number, by: number): boolean => {
      const session = precisionEraseSessionRef.current;
      if (!session) return false;
      const res = eraseStrokesWithCapsule(
        session.workingStrokes,
        ax,
        ay,
        bx,
        by,
        eraserSize,
        (pts, strokeTool) => inkWasmEngine.buildStrokePoints(pts, strokeTool),
        createClientId
      );
      if (!res.changed) return false;
      session.workingStrokes = res.strokes;
      for (const id of res.touchedStrokeIds) {
        if (session.originalStrokesById.has(id)) {
          session.touchedOriginIds.add(id);
        }
      }
      return true;
    },
    [eraserSize]
  );

  const finalizePrecisionEraseSession = useCallback(() => {
    const session = precisionEraseSessionRef.current;
    if (!session) return;
    precisionEraseSessionRef.current = null;
    if (session.touchedOriginIds.size === 0) {
      scheduleRender();
      return;
    }

    const deletedStrokes: InkStroke[] = [];
    for (const origId of session.touchedOriginIds) {
      const orig = session.originalStrokesById.get(origId);
      if (orig) deletedStrokes.push(orig);
    }
    const addedStrokes = session.workingStrokes.filter(
      (s) => !session.originalStrokesById.has(s.id)
    );

    if (deletedStrokes.length > 0 || addedStrokes.length > 0) {
      setUndoStack((prev) => [
        ...prev.slice(-49),
        { deletedStrokes, addedStrokes },
      ]);
      setRedoStack([]);
      applyStrokeReplacement(
        deletedStrokes.map((s) => s.id),
        addedStrokes
      );
    }
    scheduleRender();
  }, [applyStrokeReplacement, scheduleRender]);

  // Pointer Events for Stylus / Touch / Mouse Handwriting + Two-Finger Pinch/Pan
  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two-finger pinch-to-zoom & pan on touchscreens (iPad/iPhone/Android)
    if (activePointersRef.current.size === 2) {
      activeStrokeRef.current = null;
      lassoPathRef.current = null;
      rectSelectStartRef.current = null;
      finalizePrecisionEraseSession();
      onSendStrokePreview(null);
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;
      pinchStartRef.current = {
        dist: Math.max(10, dist),
        zoom: camera.zoom,
        midX,
        midY,
        panX: camera.panX,
        panY: camera.panY,
      };
      return;
    }

    // Palm Rejection: if stylusOnly is enabled, touch input pans instead of drawing
    const touchForcedPan = stylusOnly && e.pointerType === 'touch';
    // Holding left mouse button (or touch) on empty notebook space in select mode pans directly
    const selectEmptyPan = tool === 'select' && e.button === 0;

    if (tool === 'pan' || e.button === 1 || touchForcedPan || selectEmptyPan) {
      if (tool === 'select') {
        if (selectedStrokeIds.size > 0) {
          setSelectedStrokeIds(new Set());
        }
        if (selectedWindowKey !== null) {
          setSelectedWindowKey(null);
        }
      }
      panStartRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        panX: camera.panX,
        panY: camera.panY,
      };
      return;
    }

    if (!canEdit) return;

    const world = screenToWorld(e.clientX, e.clientY);

    if (tool === 'select') {
      // Non-primary click on empty canvas clears any active stroke or window selection
      if (selectedStrokeIds.size > 0) {
        setSelectedStrokeIds(new Set());
      }
      if (selectedWindowKey !== null) {
        setSelectedWindowKey(null);
      }
      return;
    }

    if (tool === 'precision_eraser') {
      if (isInkHidden) return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect) {
        setEraserCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      }
      precisionEraseSessionRef.current = {
        originalStrokesById: new Map(strokes.map((s) => [s.id, s])),
        workingStrokes: [...strokes],
        touchedOriginIds: new Set<string>(),
        lastWorld: { x: world.x, y: world.y },
      };
      if (runPrecisionEraseSegment(world.x, world.y, world.x, world.y)) {
        scheduleRender();
      }
      onSendCursor(world.x, world.y, true);
      return;
    }

    if (tool === 'eraser') {
      if (isInkHidden) return;
      erasedThisGestureRef.current.clear();
      erasedStrokesThisGestureRef.current = [];
      const hitStrokes = strokes.filter((s) =>
        inkWasmEngine.hitTestStroke(s.points, s.tool, world.x, world.y, Math.max(14, s.size * 2))
      );
      if (hitStrokes.length > 0) {
        hitStrokes.forEach((s) => {
          erasedThisGestureRef.current.add(s.id);
          erasedStrokesThisGestureRef.current.push(s);
        });
        onDeleteStrokes(hitStrokes.map((s) => s.id));
      }
      return;
    }

    if (tool === 'lasso') {
      if (isInkHidden) return;
      rectSelectStartRef.current = null;
      lassoPathRef.current = [{ x: world.x, y: world.y }];
      setSelectedStrokeIds(new Set());
      scheduleRender();
      return;
    }

    if (tool === 'rect_select') {
      if (isInkHidden) return;
      rectSelectStartRef.current = { x: world.x, y: world.y };
      lassoPathRef.current = [{ x: world.x, y: world.y }];
      setSelectedStrokeIds(new Set());
      scheduleRender();
      return;
    }

    if (isInkDrawTool(tool)) {
      // Automatically reveal the handwriting layer when drawing on it
      if (isInkHidden) {
        onUpdatePage({ inkLayerHidden: false });
      }
      const pressure = e.pointerType === 'pen' ? Math.max(0.1, e.pressure || 0.5) : 0.6;
      const stroke: InkStroke = {
        id: createClientId('str'),
        pageId: page.id,
        tool,
        color: tool === 'highlighter' ? highlighterColor : penColor,
        size: tool === 'highlighter' ? highlighterSize : penSize,
        opacity: tool === 'highlighter' ? 0.36 : 1,
        points: [{ x: world.x, y: world.y, p: pressure, t: 0 }],
        createdBy: currentUserId,
        createdAt: new Date().toISOString(),
      };
      activeStrokeRef.current = stroke;
      onSendCursor(world.x, world.y, true);
      scheduleRender();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (tool === 'precision_eraser' && canEdit) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect) {
        setEraserCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      }
    }

    // Pinch zoom & 2-finger pan
    if (activePointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;
      const ps = pinchStartRef.current;
      const nextZoom = Math.max(0.3, Math.min(3.0, ps.zoom * (dist / ps.dist)));
      const rect = containerRef.current?.getBoundingClientRect();
      const originX = rect ? ps.midX - rect.left : ps.midX;
      const originY = rect ? ps.midY - rect.top : ps.midY;
      const worldX = (originX - ps.panX) / ps.zoom;
      const worldY = (originY - ps.panY) / ps.zoom;
      const curOriginX = rect ? midX - rect.left : midX;
      const curOriginY = rect ? midY - rect.top : midY;
      setCamera({
        zoom: nextZoom,
        panX: curOriginX - worldX * nextZoom,
        panY: curOriginY - worldY * nextZoom,
      });
      return;
    }

    if (panStartRef.current) {
      const panStart = panStartRef.current;
      const nextPanX = panStart.panX + (e.clientX - panStart.startX);
      const nextPanY = panStart.panY + (e.clientY - panStart.startY);
      setCamera((c) => ({
        ...c,
        panX: nextPanX,
        panY: nextPanY,
      }));
      return;
    }

    const world = screenToWorld(e.clientX, e.clientY);
    onSendCursor(world.x, world.y, Boolean(activeStrokeRef.current || precisionEraseSessionRef.current));

    if (tool === 'precision_eraser' && precisionEraseSessionRef.current && canEdit) {
      const session = precisionEraseSessionRef.current;
      const nativeEvent = e.nativeEvent as PointerEvent;
      const coalesced =
        typeof nativeEvent.getCoalescedEvents === 'function'
          ? nativeEvent.getCoalescedEvents()
          : [nativeEvent];
      let anyChanged = false;
      for (const ce of coalesced) {
        const ptWorld = screenToWorld(ce.clientX, ce.clientY);
        if (runPrecisionEraseSegment(session.lastWorld.x, session.lastWorld.y, ptWorld.x, ptWorld.y)) {
          anyChanged = true;
        }
        session.lastWorld = ptWorld;
      }
      if (anyChanged) {
        scheduleRender();
      }
      return;
    }

    if (tool === 'eraser' && e.buttons > 0 && canEdit) {
      const hitStrokes = strokes.filter(
        (s) =>
          !erasedThisGestureRef.current.has(s.id) &&
          inkWasmEngine.hitTestStroke(s.points, s.tool, world.x, world.y, Math.max(14, s.size * 2))
      );
      if (hitStrokes.length > 0) {
        hitStrokes.forEach((s) => {
          erasedThisGestureRef.current.add(s.id);
          erasedStrokesThisGestureRef.current.push(s);
        });
        onDeleteStrokes(hitStrokes.map((s) => s.id));
      }
      return;
    }

    if (tool === 'lasso' && lassoPathRef.current) {
      lassoPathRef.current.push({ x: world.x, y: world.y });
      scheduleRender();
      return;
    }

    if (tool === 'rect_select' && rectSelectStartRef.current) {
      const start = rectSelectStartRef.current;
      lassoPathRef.current = [
        { x: start.x, y: start.y },
        { x: world.x, y: start.y },
        { x: world.x, y: world.y },
        { x: start.x, y: world.y },
      ];
      scheduleRender();
      return;
    }

    if (activeStrokeRef.current) {
      const nativeEvent = e.nativeEvent as PointerEvent;
      const coalesced =
        typeof nativeEvent.getCoalescedEvents === 'function'
          ? nativeEvent.getCoalescedEvents()
          : [nativeEvent];
      const startTime = Date.parse(activeStrokeRef.current.createdAt) || Date.now();

      for (const ce of coalesced) {
        const ptWorld = screenToWorld(ce.clientX, ce.clientY);
        const pts = activeStrokeRef.current.points;
        const last = pts[pts.length - 1];
        const dist = Math.hypot(ptWorld.x - last.x, ptWorld.y - last.y);

        // For MS Paint-style geometric shapes keep start & endpoint, with Shift-key proportion lock
        if (isShapeTool(activeStrokeRef.current.tool)) {
          const p0 = pts[0];
          let endX = ptWorld.x;
          let endY = ptWorld.y;
          if (ce.shiftKey || e.shiftKey) {
            const dx = endX - p0.x;
            const dy = endY - p0.y;
            const activeTool = activeStrokeRef.current.tool;
            if (activeTool === 'line' || activeTool === 'arrow' || activeTool === 'double_arrow') {
              const r = Math.hypot(dx, dy);
              const snappedAngle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
              endX = p0.x + Math.cos(snappedAngle) * r;
              endY = p0.y + Math.sin(snappedAngle) * r;
            } else {
              const side = Math.max(Math.abs(dx), Math.abs(dy));
              endX = p0.x + (dx >= 0 ? side : -side);
              endY = p0.y + (dy >= 0 ? side : -side);
            }
          }
          activeStrokeRef.current.points = [
            p0,
            { x: endX, y: endY, p: 0.65, t: Date.now() - startTime },
          ];
        } else if (dist >= 1.2) {
          // Velocity-based subtle pressure for mouse/finger; hardware pressure for Apple Pencil / Stylus
          let p = ce.pointerType === 'pen' ? Math.max(0.12, ce.pressure || 0.5) : 0.6;
          if (ce.pointerType !== 'pen' && activeStrokeRef.current.tool === 'fountain') {
            p = Math.max(0.22, Math.min(0.95, 0.88 - dist * 0.02));
          }
          pts.push({
            x: ptWorld.x,
            y: ptWorld.y,
            p,
            t: Date.now() - startTime,
          });
        }
      }

      onSendStrokePreview(activeStrokeRef.current);
      scheduleRender();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    panStartRef.current = null;

    if (precisionEraseSessionRef.current) {
      finalizePrecisionEraseSession();
      if (e.pointerType === 'touch') {
        setEraserCursorPos(null);
      }
      return;
    }

    if (erasedStrokesThisGestureRef.current.length > 0) {
      const deletedBatch = [...erasedStrokesThisGestureRef.current];
      erasedStrokesThisGestureRef.current = [];
      erasedThisGestureRef.current.clear();
      setUndoStack((prev) => [
        ...prev.slice(-49),
        { deletedStrokes: deletedBatch, addedStrokes: [] },
      ]);
      setRedoStack([]);
      return;
    }

    if (tool === 'lasso' && lassoPathRef.current) {
      const poly = lassoPathRef.current;
      lassoPathRef.current = null;
      if (poly.length > 3) {
        const matched = new Set<string>();
        for (const s of strokes) {
          const sampled = isShapeTool(s.tool)
            ? inkWasmEngine.buildStrokePoints(s.points, s.tool)
            : s.points;
          if (sampled.some((pt) => pointInPolygon(pt.x, pt.y, poly))) {
            matched.add(s.id);
          }
        }
        setSelectedStrokeIds(matched);
      }
      scheduleRender();
      return;
    }

    if (tool === 'rect_select' && rectSelectStartRef.current) {
      const start = rectSelectStartRef.current;
      const world = screenToWorld(e.clientX, e.clientY);
      rectSelectStartRef.current = null;
      lassoPathRef.current = null;

      const minX = Math.min(start.x, world.x);
      const maxX = Math.max(start.x, world.x);
      const minY = Math.min(start.y, world.y);
      const maxY = Math.max(start.y, world.y);

      if (maxX - minX >= 3 || maxY - minY >= 3) {
        const matched = new Set<string>();
        for (const s of strokes) {
          const sampled = isShapeTool(s.tool)
            ? inkWasmEngine.buildStrokePoints(s.points, s.tool)
            : s.points;
          if (sampled.length === 1) {
            const pt = sampled[0];
            if (pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY) {
              matched.add(s.id);
            }
          } else {
            for (let i = 1; i < sampled.length; i++) {
              if (
                segmentIntersectsRect(
                  sampled[i - 1].x,
                  sampled[i - 1].y,
                  sampled[i].x,
                  sampled[i].y,
                  minX,
                  minY,
                  maxX,
                  maxY
                )
              ) {
                matched.add(s.id);
                break;
              }
            }
          }
        }
        setSelectedStrokeIds(matched);
      }
      scheduleRender();
      return;
    }

    if (activeStrokeRef.current) {
      const finished = activeStrokeRef.current;
      activeStrokeRef.current = null;
      onSendStrokePreview(null);

      // Ignore accidental zero-size clicks when a geometric shape tool is active
      if (isShapeTool(finished.tool)) {
        const p0 = finished.points[0];
        const p1 = finished.points[finished.points.length - 1];
        if (!p0 || !p1 || finished.points.length < 2 || Math.hypot(p1.x - p0.x, p1.y - p0.y) < 3) {
          scheduleRender();
          return;
        }
      }

      const simplified: InkPoint[] =
        finished.tool === 'pen' || finished.tool === 'fountain' || finished.tool === 'highlighter'
          ? inkWasmEngine.simplifyPoints(finished.points, 1.3)
          : finished.points;

      const payload: Omit<InkStroke, 'createdBy' | 'createdAt'> = {
        id: finished.id,
        pageId: finished.pageId,
        tool: finished.tool,
        color: finished.color,
        size: finished.size,
        opacity: finished.opacity,
        points: simplified,
      };
      const savedStroke: InkStroke = {
        ...payload,
        createdBy: finished.createdBy,
        createdAt: finished.createdAt,
      };
      setUndoStack((prev) => [
        ...prev.slice(-49),
        { deletedStrokes: [], addedStrokes: [savedStroke] },
      ]);
      setRedoStack([]);
      onAddStroke(payload);
      scheduleRender();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      setCamera((c) => {
        const nextZoom = Math.max(0.4, Math.min(3, c.zoom * factor));
        const rect = containerRef.current?.getBoundingClientRect();
        const mx = rect ? e.clientX - rect.left : 0;
        const my = rect ? e.clientY - rect.top : 0;
        const wx = (mx - c.panX) / c.zoom;
        const wy = (my - c.panY) / c.zoom;
        return {
          zoom: nextZoom,
          panX: mx - wx * nextZoom,
          panY: my - wy * nextZoom,
        };
      });
    } else if (tool !== 'select') {
      // Smooth two-finger trackpad scroll pans the infinite canvas
      setCamera((c) => ({
        ...c,
        panX: c.panX - e.deltaX,
        panY: c.panY - e.deltaY,
      }));
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const entry = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev, entry]);
    applyStrokeReplacement(
      entry.addedStrokes.map((s) => s.id),
      entry.deletedStrokes
    );
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const entry = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev, entry]);
    applyStrokeReplacement(
      entry.deletedStrokes.map((s) => s.id),
      entry.addedStrokes
    );
  };

  type OrderedLayerEntry = {
    key: string;
    kind: 'ink' | 'block' | 'attachment';
    id: string;
    sortZ: number;
    persistedZ: number | null;
    tieOrder: number;
  };

  const inkDefaultTop = page.inkLayerZIndex == null;
  const orderedLayers: OrderedLayerEntry[] = [
    ...attachments.map((att, idx) => ({
      key: `attachment:${att.id}`,
      kind: 'attachment' as const,
      id: att.id,
      sortZ: att.zIndex ?? 1,
      persistedZ: att.zIndex ?? 1,
      tieOrder: idx,
    })),
    ...blocks.map((blk, idx) => ({
      key: `block:${blk.id}`,
      kind: 'block' as const,
      id: blk.id,
      sortZ: blk.zIndex ?? 1,
      persistedZ: blk.zIndex ?? 1,
      tieOrder: attachments.length + idx,
    })),
    {
      key: 'ink',
      kind: 'ink' as const,
      id: 'ink',
      sortZ: inkDefaultTop ? Number.MAX_SAFE_INTEGER : (page.inkLayerZIndex as number),
      persistedZ: page.inkLayerZIndex ?? null,
      tieOrder: attachments.length + blocks.length,
    },
  ].sort((a, b) => a.sortZ - b.sortZ || a.tieOrder - b.tieOrder);

  const layerIndexByKey = new Map<string, number>();
  orderedLayers.forEach((entry, idx) => {
    layerIndexByKey.set(entry.key, idx);
  });
  const inkOrderIndex = layerIndexByKey.get('ink') ?? orderedLayers.length - 1;

  const getWindowLayerInfo = (kind: 'block' | 'attachment', id: string) => {
    const idx = layerIndexByKey.get(`${kind}:${id}`) ?? 0;
    return {
      rank: idx + 1,
      total: Math.max(1, orderedLayers.length),
    };
  };

  const applyLayerOrder = (nextBottomToTop: OrderedLayerEntry[]) => {
    if (!canEdit) return;
    nextBottomToTop.forEach((item, index) => {
      const nextZ = index + 1;
      if (item.kind === 'ink') {
        const isAtVeryTop = index === nextBottomToTop.length - 1;
        const desiredInkZ: number | null = isAtVeryTop ? null : nextZ;
        if ((page.inkLayerZIndex ?? null) !== desiredInkZ) {
          onUpdatePage({ inkLayerZIndex: desiredInkZ });
        }
        return;
      }
      if (item.persistedZ === nextZ) return;
      if (item.kind === 'block') {
        const blk = blocks.find((b) => b.id === item.id);
        if (blk) {
          onUpsertBlock({
            id: blk.id,
            pageId: blk.pageId,
            x: blk.x,
            y: blk.y,
            width: blk.width,
            content: blk.content,
            blockType: blk.blockType,
            bgColor: blk.bgColor ?? null,
            bgOpacity: blk.bgOpacity ?? (blk.blockType === 'code' ? 100 : 90),
            locked: Boolean(blk.locked),
            zIndex: nextZ,
            rotation: blk.rotation ?? 0,
            hidden: Boolean(blk.hidden),
          });
        }
      } else {
        onUpdateAttachment?.(item.id, { zIndex: nextZ });
      }
    });
  };

  const handleReorderWindow = (
    kind: 'block' | 'attachment',
    id: string,
    action: WindowLayerAction
  ) => {
    if (!canEdit || orderedLayers.length <= 1) return;
    const list = [...orderedLayers];
    const currentIdx = list.findIndex((w) => w.kind === kind && w.id === id);
    if (currentIdx < 0) return;

    let targetIdx = currentIdx;
    if (action === 'front') targetIdx = list.length - 1;
    else if (action === 'forward') targetIdx = Math.min(list.length - 1, currentIdx + 1);
    else if (action === 'backward') targetIdx = Math.max(0, currentIdx - 1);
    else if (action === 'back') targetIdx = 0;

    if (targetIdx === currentIdx) return;

    const [moved] = list.splice(currentIdx, 1);
    list.splice(targetIdx, 0, moved);
    applyLayerOrder(list);
  };

  const handleMoveLayerKeysStep = (keys: string[], direction: 'up' | 'down') => {
    if (!canEdit || keys.length === 0 || orderedLayers.length <= 1) return;
    const keySet = new Set(keys);
    const list = [...orderedLayers];
    let changed = false;

    if (direction === 'up') {
      // Move toward higher index (Vordergrund)
      for (let i = list.length - 2; i >= 0; i--) {
        if (keySet.has(list[i].key) && !keySet.has(list[i + 1].key)) {
          const tmp = list[i];
          list[i] = list[i + 1];
          list[i + 1] = tmp;
          changed = true;
        }
      }
    } else {
      // Move toward lower index (Hintergrund)
      for (let i = 1; i < list.length; i++) {
        if (keySet.has(list[i].key) && !keySet.has(list[i - 1].key)) {
          const tmp = list[i];
          list[i] = list[i - 1];
          list[i - 1] = tmp;
          changed = true;
        }
      }
    }

    if (changed) {
      applyLayerOrder(list);
    }
  };

  const handleReorderLayersByDrop = (
    draggedKeys: string[],
    targetKey: string,
    position: 'above' | 'below'
  ) => {
    if (!canEdit || draggedKeys.length === 0) return;
    const dragSet = new Set(draggedKeys);
    if (dragSet.has(targetKey)) return;

    const moving = orderedLayers.filter((item) => dragSet.has(item.key));
    if (moving.length === 0) return;
    const remaining = orderedLayers.filter((item) => !dragSet.has(item.key));
    const targetIdx = remaining.findIndex((item) => item.key === targetKey);
    if (targetIdx < 0) return;

    // In bottom-to-top array: "above" in visual panel = higher z-index = targetIdx + 1; "below" = targetIdx
    const insertIdx = position === 'above' ? targetIdx + 1 : targetIdx;
    remaining.splice(insertIdx, 0, ...moving);
    applyLayerOrder(remaining);
  };

  const handleResetInkToTop = () => {
    if (!canEdit) return;
    const list = [...orderedLayers];
    const inkIdx = list.findIndex((l) => l.kind === 'ink');
    if (inkIdx < 0) return;
    const [inkItem] = list.splice(inkIdx, 1);
    list.push(inkItem);
    applyLayerOrder(list);
  };

  const setLayersHiddenState = (updates: Array<{ key: string; hidden: boolean }>) => {
    if (updates.length === 0) return;
    if (!canEdit) {
      setLocalVisibilityOverrides((prev) => {
        const next = { ...prev };
        for (const u of updates) {
          next[u.key] = u.hidden;
          if (u.hidden && selectedWindowKey === u.key) {
            setSelectedWindowKey(null);
          }
        }
        return next;
      });
      return;
    }

    for (const u of updates) {
      if (u.hidden && selectedWindowKey === u.key) {
        setSelectedWindowKey(null);
      }
      if (u.key === 'ink') {
        if (Boolean(page.inkLayerHidden) !== u.hidden) {
          if (u.hidden) {
            setSelectedStrokeIds(new Set());
          }
          onUpdatePage({ inkLayerHidden: u.hidden });
        }
      } else if (u.key.startsWith('block:')) {
        const blockId = u.key.slice('block:'.length);
        const blk = blocks.find((b) => b.id === blockId);
        if (blk && Boolean(blk.hidden) !== u.hidden) {
          onUpsertBlock({
            id: blk.id,
            pageId: blk.pageId,
            x: blk.x,
            y: blk.y,
            width: blk.width,
            content: blk.content,
            blockType: blk.blockType,
            bgColor: blk.bgColor ?? null,
            bgOpacity: blk.bgOpacity ?? (blk.blockType === 'code' ? 100 : 90),
            locked: Boolean(blk.locked),
            zIndex: blk.zIndex ?? 1,
            rotation: blk.rotation ?? 0,
            hidden: u.hidden,
          });
        }
      } else if (u.key.startsWith('attachment:')) {
        const attId = u.key.slice('attachment:'.length);
        const att = attachments.find((a) => a.id === attId);
        if (att && Boolean(att.hidden) !== u.hidden) {
          onUpdateAttachment?.(att.id, { hidden: u.hidden });
        }
      }
    }
  };

  const handleToggleLayerVisibility = (key: string) => {
    if (key === 'ink') {
      setLayersHiddenState([{ key: 'ink', hidden: !isInkHidden }]);
      return;
    }
    if (key.startsWith('block:')) {
      const blk = blocks.find((b) => b.id === key.slice('block:'.length));
      if (!blk) return;
      setLayersHiddenState([{ key, hidden: !isLayerHidden(key, blk.hidden) }]);
      return;
    }
    if (key.startsWith('attachment:')) {
      const att = attachments.find((a) => a.id === key.slice('attachment:'.length));
      if (!att) return;
      setLayersHiddenState([{ key, hidden: !isLayerHidden(key, att.hidden) }]);
    }
  };

  const handleSetLayersVisibilityBulk = (keys: string[], hidden: boolean) => {
    setLayersHiddenState(keys.map((key) => ({ key, hidden })));
  };

  const handleSoloLayers = (keys: string[]) => {
    const keepVisible = new Set(keys);
    setLayersHiddenState(
      orderedLayers.map((entry) => ({
        key: entry.key,
        hidden: !keepVisible.has(entry.key),
      }))
    );
  };

  const handleShowAllLayers = () => {
    setLayersHiddenState(orderedLayers.map((entry) => ({ key: entry.key, hidden: false })));
  };

  const handleHideAllLayers = () => {
    setLayersHiddenState(orderedLayers.map((entry) => ({ key: entry.key, hidden: true })));
  };

  const layerDescriptors: CanvasLayerDescriptor[] = orderedLayers.map((entry, idx) => {
    const rank = idx + 1;
    const total = orderedLayers.length;
    if (entry.kind === 'ink') {
      return {
        key: 'ink',
        kind: 'ink',
        id: 'ink',
        title: 'Handschrift & Zeichnungen',
        subtitle: `${strokes.length} ${strokes.length === 1 ? 'Strich' : 'Striche'} · ${
          inkDefaultTop ? 'Standard: Ganz vorne' : `Ebene ${rank} von ${total}`
        }`,
        hidden: isInkHidden,
        isFixed: true,
        isDefaultTopInk: inkDefaultTop,
        strokeCount: strokes.length,
      };
    }
    if (entry.kind === 'block') {
      const blk = blocks.find((b) => b.id === entry.id);
      const meta = blk
        ? extractBlockLayerMeta(blk)
        : { title: 'Feld', subtitle: 'Textfeld' };
      return {
        key: entry.key,
        kind: 'block',
        id: entry.id,
        title: meta.title,
        subtitle: meta.subtitle,
        blockType: blk?.blockType ?? 'note',
        hidden: isLayerHidden(entry.key, blk?.hidden),
        locked: Boolean(blk?.locked),
      };
    }
    const att = attachments.find((a) => a.id === entry.id);
    const kindLabel =
      att?.kind === 'image'
        ? 'Bild'
        : att?.kind === 'video'
          ? 'Video'
          : att?.kind === 'pdf'
            ? 'PDF-Dokument'
            : 'Datei';
    return {
      key: entry.key,
      kind: 'attachment',
      id: entry.id,
      title: att?.filename || 'Anhang',
      subtitle: kindLabel,
      attachmentKind: att?.kind ?? 'file',
      hidden: isLayerHidden(entry.key, att?.hidden),
      locked: Boolean(att?.locked),
    };
  });

  const hiddenLayersCount = layerDescriptors.filter((l) => l.hidden).length;

  const fitContentToViewport = useCallback(
    (onlyIfOverflowing = false) => {
      const container = containerRef.current;
      if (!container) return;
      const viewW = container.clientWidth;
      const viewH = container.clientHeight;
      if (viewW < 60 || viewH < 60) return;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (const b of blocks) {
        if (isLayerHidden(`block:${b.id}`, b.hidden)) continue;
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.width);
        maxY = Math.max(maxY, b.y + 180);
      }
      for (const a of attachments) {
        if (isLayerHidden(`attachment:${a.id}`, a.hidden)) continue;
        minX = Math.min(minX, a.x);
        minY = Math.min(minY, a.y);
        maxX = Math.max(maxX, a.x + a.width);
        maxY = Math.max(maxY, a.y + a.height);
      }
      if (!isInkHidden) {
        for (const s of strokes) {
          for (const pt of s.points) {
            minX = Math.min(minX, pt.x - s.size);
            minY = Math.min(minY, pt.y - s.size);
            maxX = Math.max(maxX, pt.x + s.size);
            maxY = Math.max(maxY, pt.y + s.size);
          }
        }
      }

      if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
        if (!onlyIfOverflowing) {
          setCamera({ panX: 0, panY: 0, zoom: 1 });
        }
        return;
      }

      const contentW = Math.max(1, maxX - minX);
      const padX = viewW < 640 ? 14 : 32;
      const padY = viewW < 640 ? 16 : 32;
      const fitsHorizontally = minX >= 0 && maxX <= viewW - padX;

      if (onlyIfOverflowing && fitsHorizontally) {
        return;
      }

      const targetZoom = Math.max(
        0.3,
        Math.min(1, Number(((viewW - padX * 2) / contentW).toFixed(2)))
      );
      const scaledW = contentW * targetZoom;
      const panX =
        scaledW < viewW - padX * 2
          ? Math.round((viewW - scaledW) / 2 - minX * targetZoom)
          : Math.round(padX - minX * targetZoom);
      const panY = Math.round(padY - minY * targetZoom);

      setCamera({ panX, panY, zoom: targetZoom });
    },
    [blocks, attachments, strokes, isLayerHidden, isInkHidden]
  );

  // Auto-fit desktop-sized notes once on narrow mobile screens so content isn't clipped off-screen
  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    if (autoFittedPageRef.current === page.id) return;
    if (blocks.length === 0 && attachments.length === 0 && strokes.length === 0) return;

    const frame = window.requestAnimationFrame(() => {
      fitContentToViewport(true);
      autoFittedPageRef.current = page.id;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [page.id, blocks.length, attachments.length, strokes.length, fitContentToViewport]);

  const addNewBlock = (blockType: TextBlock['blockType']) => {
    if (!canEdit) return;
    const offset = blocks.length * 36;
    const topZ = [
      ...attachments.map((a) => a.zIndex ?? 1),
      ...blocks.map((b) => b.zIndex ?? 1),
    ].reduce((acc, z) => Math.max(acc, z), 0);
    const defaultContent =
      blockType === 'checklist'
        ? '[ ] Neue Aufgabe\n[ ] Zweiter Punkt'
        : blockType === 'markdown'
          ? '# Überschrift\n\n**Fett**, *Kursiv* und `Code`\n\n- [ ] Erste Aufgabe\n- [ ] Zweiter Punkt'
          : blockType === 'map'
            ? serializeOsmMapContent(getInitialOsmMapData())
            : '';
    const defaultWidth =
      blockType === 'map'
        ? 540
        : blockType === 'code'
          ? 520
          : blockType === 'markdown'
            ? 480
            : 440;
    const viewportW =
      containerRef.current?.clientWidth ||
      (typeof window !== 'undefined' ? window.innerWidth : 1024);
    const isCompactViewport = viewportW < 640;
    const blockWidth = isCompactViewport
      ? Math.max(220, Math.min(defaultWidth, Math.round((viewportW - 24) / camera.zoom)))
      : defaultWidth;
    const blockX = isCompactViewport
      ? Math.round(12 - camera.panX / camera.zoom)
      : Math.round(48 - camera.panX / camera.zoom + (offset % 120));
    const blockY = isCompactViewport
      ? Math.round(16 - camera.panY / camera.zoom + (blocks.length % 4) * 28)
      : Math.round(48 - camera.panY / camera.zoom + offset);

    const newBlock: Omit<TextBlock, 'updatedAt'> = {
      id: createClientId('blk'),
      pageId: page.id,
      x: blockX,
      y: blockY,
      width: blockWidth,
      content: defaultContent,
      blockType,
      locked: false,
      zIndex: topZ + 1,
      rotation: 0,
      hidden: false,
    };
    if (blockType === 'map') {
      setAutoLocateMapBlockId(newBlock.id);
    }
    setTool('select');
    setSelectedWindowKey(`block:${newBlock.id}`);
    onUpsertBlock(newBlock);
  };

  const deleteSelectedStrokes = () => {
    if (selectedStrokeIds.size === 0) return;
    const toDelete = strokes.filter((s) => selectedStrokeIds.has(s.id));
    if (toDelete.length > 0) {
      setUndoStack((prev) => [
        ...prev.slice(-49),
        { deletedStrokes: toDelete, addedStrokes: [] },
      ]);
      setRedoStack([]);
      onDeleteStrokes(toDelete.map((s) => s.id));
    }
    setSelectedStrokeIds(new Set());
  };

  // Compute CSS background pattern & custom page/notebook color aligned with camera pan & zoom
  const paperBgStyle = (): React.CSSProperties => {
    const step = 28 * camera.zoom;
    const surfaceIsDark = page.backgroundColor ? isDarkHex(page.backgroundColor) : darkMode;
    const lineColor = surfaceIsDark ? 'rgba(226, 232, 240, 0.14)' : 'rgba(100, 116, 139, 0.24)';
    const dotColor = surfaceIsDark ? 'rgba(226, 232, 240, 0.26)' : 'rgba(100, 116, 139, 0.34)';
    const base: React.CSSProperties = page.backgroundColor
      ? { backgroundColor: page.backgroundColor }
      : {};
    if (page.paperStyle === 'ruled') {
      return {
        ...base,
        backgroundImage: `linear-gradient(to bottom, transparent calc(100% - 1px), ${lineColor} 1px)`,
        backgroundSize: `100% ${step}px`,
        backgroundPosition: `${camera.panX}px ${camera.panY}px`,
      };
    }
    if (page.paperStyle === 'grid') {
      return {
        ...base,
        backgroundImage: `linear-gradient(to right, ${lineColor} 1px, transparent 1px), linear-gradient(to bottom, ${lineColor} 1px, transparent 1px)`,
        backgroundSize: `${step}px ${step}px`,
        backgroundPosition: `${camera.panX}px ${camera.panY}px`,
      };
    }
    if (page.paperStyle === 'dotted') {
      return {
        ...base,
        backgroundImage: `radial-gradient(circle, ${dotColor} 1.2px, transparent 1.2px)`,
        backgroundSize: `${step}px ${step}px`,
        backgroundPosition: `${camera.panX}px ${camera.panY}px`,
      };
    }
    return base;
  };

  const formattedDate = new Intl.DateTimeFormat('de-DE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(page.updatedAt));

  const remotePresence = presence.filter((u) => u.userId !== currentUserId);
  const isHighlighterTool = tool === 'highlighter';
  const activePalette = isHighlighterTool ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const activeColor = isHighlighterTool ? highlighterColor : penColor;
  const setActiveColor = isHighlighterTool ? setHighlighterColor : setPenColor;
  const activeStrokeSize = isHighlighterTool ? highlighterSize : penSize;
  const setActiveStrokeSize = isHighlighterTool ? setHighlighterSize : setPenSize;
  const activeCustomColors = isHighlighterTool ? customHighlighterColors : customPenColors;
  const normalizedActiveColor = activeColor.toLowerCase();
  const isPresetColor = activePalette.some((c) => c.value.toLowerCase() === normalizedActiveColor);
  const isSavedCustomColor = activeCustomColors.some(
    (c) => c.toLowerCase() === normalizedActiveColor
  );

  const handleSaveCurrentCustomColor = () => {
    if (!HEX_COLOR_RE.test(activeColor) || isPresetColor || isSavedCustomColor) return;
    const hex = activeColor.toUpperCase();
    if (isHighlighterTool) {
      setCustomHighlighterColors((prev) => {
        const next = [hex, ...prev.filter((c) => c.toLowerCase() !== normalizedActiveColor)].slice(0, 6);
        saveCustomColors('inkfolio_custom_highlighter_colors', next);
        return next;
      });
    } else {
      setCustomPenColors((prev) => {
        const next = [hex, ...prev.filter((c) => c.toLowerCase() !== normalizedActiveColor)].slice(0, 6);
        saveCustomColors('inkfolio_custom_pen_colors', next);
        return next;
      });
    }
  };

  const handleRemoveCustomColor = (hex: string) => {
    const target = hex.toLowerCase();
    if (isHighlighterTool) {
      setCustomHighlighterColors((prev) => {
        const next = prev.filter((c) => c.toLowerCase() !== target);
        saveCustomColors('inkfolio_custom_highlighter_colors', next);
        return next;
      });
    } else {
      setCustomPenColors((prev) => {
        const next = prev.filter((c) => c.toLowerCase() !== target);
        saveCustomColors('inkfolio_custom_pen_colors', next);
        return next;
      });
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full bg-white dark:bg-[#111318] relative">
      {/* Hidden file picker for images, videos, PDFs, and arbitrary files */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFileInputChange}
        className="hidden"
      />
      {/* Hidden native camera input for iPhone, iPad, and Android */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Desktop / Tablet Compact Ribbon Toolbar (no horizontal scrolling) */}
      {(() => {
        const activeShape = PAINT_SHAPES_FLAT.find((s) => s.id === tool);
        const isEraserActive = tool === 'precision_eraser' || tool === 'eraser';
        const isAreaSelectActive = tool === 'lasso' || tool === 'rect_select';
        const quickStrokeSizes = isHighlighterTool ? [6, 10, 14, 18, 24] : [1.5, 3, 5, 8, 12];
        const toggleMenu = (menu: 'eraser' | 'selection' | 'shapes' | 'ink' | 'insert' | 'page') =>
          setActiveRibbonMenu((prev) => (prev === menu ? null : menu));

        return (
          <div
            ref={ribbonRef}
            className="hidden md:flex items-center justify-between gap-2 px-3 lg:px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-[#F8F9FB] dark:bg-[#151821] shrink-0 relative z-30"
          >
            {/* Left Group: Primary Drawing / Selection Tools + Eraser, Shapes, Color/Size & Insert Dropdowns */}
            <div className="flex items-center gap-1 min-w-0">
              {(
                canEdit
                  ? ([
                      { id: 'select', icon: MousePointer2, label: 'Text & Auswahl' },
                      { id: 'pan', icon: Hand, label: 'Verschieben' },
                      { id: 'pen', icon: Pen, label: 'Stift' },
                      { id: 'fountain', icon: PenTool, label: 'Füllfederhalter' },
                      { id: 'highlighter', icon: Highlighter, label: 'Textmarker' },
                    ] as const)
                  : ([
                      { id: 'select', icon: MousePointer2, label: 'Auswahl & Medien' },
                      { id: 'pan', icon: Hand, label: 'Verschieben' },
                    ] as const)
              ).map((item) => {
                const Icon = item.icon;
                const active = tool === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.label}
                    aria-label={item.label}
                    onClick={() => {
                      setTool(item.id);
                      setActiveRibbonMenu(null);
                    }}
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#6B21A8] text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </button>
                );
              })}

              {canEdit && (
                <>
                  {/* Eraser Dropdown: Precision Eraser & Whole-Stroke Eraser */}
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleMenu('eraser')}
                      title={
                        tool === 'eraser'
                          ? 'Linien-Radierer (klicken zum Wechseln zu Präzisions-Radierer)'
                          : 'Radiergummi (Präzisions- & Linien-Radierer)'
                      }
                      aria-label="Radiergummi-Auswahl"
                      aria-expanded={activeRibbonMenu === 'eraser'}
                      className={`h-9 px-2 rounded-lg flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                        isEraserActive || activeRibbonMenu === 'eraser'
                          ? 'bg-[#6B21A8] text-white'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tool === 'eraser' ? (
                        <StrokeEraserIcon className="w-4 h-4 shrink-0" />
                      ) : (
                        <Eraser className="w-4 h-4 shrink-0" />
                      )}
                      <ChevronDown className="w-3 h-3 opacity-75 shrink-0" />
                    </button>

                    {activeRibbonMenu === 'eraser' && (
                      <div className="absolute top-full left-0 mt-1.5 z-40 w-64 p-1.5 rounded-xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 shadow-lg space-y-1">
                        <button
                          type="button"
                          onClick={() => {
                            setTool('precision_eraser');
                            setActiveRibbonMenu(null);
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                            tool === 'precision_eraser'
                              ? 'bg-[#6B21A8] text-white'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Eraser className="w-4 h-4 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium leading-tight">
                              Präzisions-Radierer
                            </div>
                            <div
                              className={`text-[10px] leading-tight mt-0.5 ${
                                tool === 'precision_eraser'
                                  ? 'text-purple-100'
                                  : 'text-slate-400 dark:text-slate-400'
                              }`}
                            >
                              Radiert nur berührte Stellen
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setTool('eraser');
                            setActiveRibbonMenu(null);
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                            tool === 'eraser'
                              ? 'bg-[#6B21A8] text-white'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <StrokeEraserIcon className="w-4 h-4 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium leading-tight">
                              Linien-Radierer
                            </div>
                            <div
                              className={`text-[10px] leading-tight mt-0.5 ${
                                tool === 'eraser'
                                  ? 'text-purple-100'
                                  : 'text-slate-400 dark:text-slate-400'
                              }`}
                            >
                              Löscht die komplette Linie
                            </div>
                          </div>
                        </button>

                        <div className="px-2 pt-2 pb-1 mt-1 border-t border-slate-100 dark:border-slate-800 space-y-2">
                          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                            <span>Präzisions-Radius</span>
                            <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                              {eraserSize} px
                            </span>
                          </div>
                          <input
                            type="range"
                            min={4}
                            max={64}
                            step={2}
                            aria-label="Präzisions-Radierer Radius"
                            value={eraserSize}
                            onChange={(e) => {
                              updateEraserSize(Number(e.target.value));
                              if (tool !== 'precision_eraser') setTool('precision_eraser');
                            }}
                            className="w-full accent-[#6B21A8] cursor-pointer"
                          />
                          <div className="grid grid-cols-5 gap-1">
                            {[8, 16, 28, 44, 64].map((sz) => (
                              <button
                                key={sz}
                                type="button"
                                onClick={() => {
                                  updateEraserSize(sz);
                                  setTool('precision_eraser');
                                }}
                                className={`h-6 rounded-md text-[10px] font-mono tabular-nums transition-colors cursor-pointer ${
                                  eraserSize === sz
                                    ? 'bg-[#6B21A8] text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                }`}
                              >
                                {sz}px
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Area Selection Dropdown: Freehand Lasso & Rectangular Marquee */}
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleMenu('selection')}
                      title={
                        tool === 'rect_select'
                          ? 'Rechteck-Auswahl (klicken zum Wechseln zu Lasso)'
                          : 'Lasso & Rechteck-Auswahl'
                      }
                      aria-label="Lasso und Rechteck-Auswahl"
                      aria-expanded={activeRibbonMenu === 'selection'}
                      className={`h-9 px-2 rounded-lg flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                        isAreaSelectActive || activeRibbonMenu === 'selection'
                          ? 'bg-[#6B21A8] text-white'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tool === 'rect_select' ? (
                        <SquareDashed className="w-4 h-4 shrink-0" />
                      ) : (
                        <Lasso className="w-4 h-4 shrink-0" />
                      )}
                      <ChevronDown className="w-3 h-3 opacity-75 shrink-0" />
                    </button>

                    {activeRibbonMenu === 'selection' && (
                      <div className="absolute top-full left-0 mt-1.5 z-40 w-52 p-1.5 rounded-xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 shadow-lg space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setTool('lasso');
                            setActiveRibbonMenu(null);
                          }}
                          className={`w-full h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                            tool === 'lasso'
                              ? 'bg-[#6B21A8] text-white'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Lasso className="w-4 h-4 shrink-0" />
                          <span>Freihand-Lasso</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTool('rect_select');
                            setActiveRibbonMenu(null);
                          }}
                          className={`w-full h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                            tool === 'rect_select'
                              ? 'bg-[#6B21A8] text-white'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <SquareDashed className="w-4 h-4 shrink-0" />
                          <span>Rechteck-Auswahl</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />

                  {/* MS Paint-style Shapes Gallery Dropdown */}
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleMenu('shapes')}
                      title={
                        activeShape
                          ? `Form: ${activeShape.label} (Umschalt für gerade / 1:1 Proportionen)`
                          : 'Formen zeichnen (wie in Paint)'
                      }
                      aria-expanded={activeRibbonMenu === 'shapes'}
                      className={`h-9 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        activeShape || activeRibbonMenu === 'shapes'
                          ? 'bg-[#6B21A8] text-white'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      <ShapeIcon
                        shape={activeShape ? activeShape.id : 'rect'}
                        className="w-4 h-4 shrink-0"
                      />
                      <span className="hidden lg:inline max-w-[128px] truncate">
                        {activeShape ? activeShape.label : 'Formen'}
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 opacity-75 shrink-0" />
                    </button>

                    {activeRibbonMenu === 'shapes' && (
                      <div className="absolute top-full left-0 mt-1.5 z-40 w-[280px] p-3 rounded-xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 shadow-lg space-y-3">
                        {PAINT_SHAPE_GROUPS.map((group) => (
                          <div key={group.title}>
                            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5 px-0.5">
                              {group.title}
                            </p>
                            <div className="grid grid-cols-6 gap-1">
                              {group.shapes.map((shape) => {
                                const active = tool === shape.id;
                                return (
                                  <button
                                    key={shape.id}
                                    type="button"
                                    title={shape.label}
                                    aria-label={shape.label}
                                    onClick={() => {
                                      setTool(shape.id);
                                      setActiveRibbonMenu(null);
                                    }}
                                    className={`h-9 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                                      active
                                        ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                                        : 'border-transparent text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-200 dark:hover:border-slate-700'
                                    }`}
                                  >
                                    <ShapeIcon shape={shape.id} className="w-[18px] h-[18px]" />
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                        <p className="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                          Tipp: <span className="font-medium text-slate-700 dark:text-slate-200">Umschalt (Shift)</span> gedrückt halten für 1:1-Proportionen &amp; 45°-Linien.
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Ink Color & Stroke Width (or Precision Eraser Size) Dropdown */}
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleMenu('ink')}
                      title={
                        tool === 'precision_eraser'
                          ? 'Radiergummi-Größe einstellen'
                          : isHighlighterTool
                            ? 'Textmarker-Farbe & Strichstärke'
                            : 'Stiftfarbe & Strichstärke'
                      }
                      aria-expanded={activeRibbonMenu === 'ink'}
                      className={`h-9 px-2.5 rounded-lg border flex items-center gap-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        activeRibbonMenu === 'ink'
                          ? 'border-[#6B21A8] bg-purple-50 dark:bg-purple-950/30 text-[#6B21A8] dark:text-purple-300'
                          : 'bg-white dark:bg-[#111318] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tool === 'precision_eraser' ? (
                        <>
                          <span className="w-4 h-4 rounded-full border-2 border-slate-500 dark:border-slate-300 bg-white/60 dark:bg-slate-800/60 shrink-0" />
                          <span className="font-mono tabular-nums text-[11px]">{eraserSize}px</span>
                        </>
                      ) : (
                        <>
                          <span
                            className="w-4 h-4 rounded-full border border-slate-300 dark:border-slate-600 shrink-0"
                            style={{ backgroundColor: activeColor }}
                          />
                          <span className="font-mono tabular-nums text-[11px]">{activeStrokeSize}px</span>
                        </>
                      )}
                      <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
                    </button>

                    {activeRibbonMenu === 'ink' && (
                      <div className="absolute top-full left-0 mt-1.5 z-40 w-72 p-3.5 rounded-xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 shadow-lg space-y-3">
                        {tool === 'precision_eraser' ? (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                                Präzisions-Radierer
                              </span>
                              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                Ø {eraserSize * 2} px
                              </span>
                            </div>

                            <div className="h-14 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 flex items-center justify-center">
                              <div
                                className="rounded-full border-2 border-[#6B21A8] dark:border-purple-400 bg-purple-500/10 transition-all"
                                style={{
                                  width: `${Math.min(44, Math.max(8, eraserSize * 1.1))}px`,
                                  height: `${Math.min(44, Math.max(8, eraserSize * 1.1))}px`,
                                }}
                              />
                            </div>

                            <div className="space-y-2">
                              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                                <span>Radierer-Radius</span>
                                <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                  {eraserSize} px
                                </span>
                              </div>
                              <input
                                type="range"
                                min={4}
                                max={64}
                                step={2}
                                aria-label="Radierer-Größe"
                                value={eraserSize}
                                onChange={(e) => updateEraserSize(Number(e.target.value))}
                                className="w-full accent-[#6B21A8] cursor-pointer"
                              />
                              <div className="grid grid-cols-5 gap-1">
                                {[8, 16, 28, 44, 64].map((sz) => (
                                  <button
                                    key={sz}
                                    type="button"
                                    onClick={() => updateEraserSize(sz)}
                                    className={`h-7 rounded-md text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                                      eraserSize === sz
                                        ? 'bg-[#6B21A8] text-white'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                    }`}
                                  >
                                    {sz}px
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
                              <button
                                type="button"
                                onClick={() => {
                                  setTool('eraser');
                                  setActiveRibbonMenu(null);
                                }}
                                className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                              >
                                <StrokeEraserIcon className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                                <span>Zum Linien-Radierer wechseln</span>
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                                {isHighlighterTool ? 'Textmarker-Farbe' : 'Stift- & Formenfarbe'}
                              </span>
                              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 uppercase">
                                {activeColor}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {activePalette.map((c) => (
                                <button
                                  key={c.value}
                                  type="button"
                                  title={c.label}
                                  aria-label={c.label}
                                  onClick={() => setActiveColor(c.value)}
                                  className={`w-6 h-6 rounded-full border transition-transform cursor-pointer ${
                                    normalizedActiveColor === c.value.toLowerCase()
                                      ? 'scale-115 ring-2 ring-[#6B21A8] ring-offset-2 dark:ring-offset-[#161922] border-transparent'
                                      : 'border-slate-300 dark:border-slate-600 hover:scale-105'
                                  }`}
                                  style={{ backgroundColor: c.value }}
                                />
                              ))}

                              {activeCustomColors.map((hex) => (
                                <button
                                  key={hex}
                                  type="button"
                                  title={`Eigene Farbe ${hex} (Rechtsklick zum Entfernen)`}
                                  aria-label={`Eigene Farbe ${hex}`}
                                  onClick={() => setActiveColor(hex)}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    handleRemoveCustomColor(hex);
                                  }}
                                  className={`w-6 h-6 rounded-full border transition-transform cursor-pointer ${
                                    normalizedActiveColor === hex.toLowerCase()
                                      ? 'scale-115 ring-2 ring-[#6B21A8] ring-offset-2 dark:ring-offset-[#161922] border-transparent'
                                      : 'border-slate-300 dark:border-slate-600 hover:scale-105'
                                  }`}
                                  style={{ backgroundColor: hex }}
                                />
                              ))}

                              <label
                                title={
                                  isHighlighterTool
                                    ? 'Eigene Textmarker-Farbe wählen'
                                    : 'Eigene Stiftfarbe wählen'
                                }
                                className={`relative w-6 h-6 rounded-full border flex items-center justify-center transition-transform cursor-pointer ${
                                  !isPresetColor && !isSavedCustomColor
                                    ? 'scale-110 ring-2 ring-[#6B21A8] ring-offset-2 dark:ring-offset-[#161922] border-slate-300 dark:border-slate-600'
                                    : 'border-dashed border-slate-400 dark:border-slate-500 text-slate-600 dark:text-slate-300 hover:border-[#6B21A8] hover:text-[#6B21A8] dark:hover:text-purple-400'
                                }`}
                                style={
                                  !isPresetColor && !isSavedCustomColor
                                    ? { backgroundColor: activeColor }
                                    : undefined
                                }
                              >
                                <input
                                  type="color"
                                  aria-label={
                                    isHighlighterTool
                                      ? 'Eigene Textmarker-Farbe'
                                      : 'Eigene Stiftfarbe'
                                  }
                                  value={HEX_COLOR_RE.test(activeColor) ? activeColor : '#6B21A8'}
                                  onChange={(e) => setActiveColor(e.target.value.toUpperCase())}
                                  className="sr-only"
                                />
                                {(isPresetColor || isSavedCustomColor) && (
                                  <Palette className="w-3.5 h-3.5" />
                                )}
                              </label>

                              {!isPresetColor && !isSavedCustomColor && (
                                <button
                                  type="button"
                                  onClick={handleSaveCurrentCustomColor}
                                  title={`Farbe ${activeColor.toUpperCase()} zur Palette hinzufügen`}
                                  className="h-6 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:text-[#6B21A8] hover:border-[#6B21A8] flex items-center gap-1 cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>Speichern</span>
                                </button>
                              )}
                            </div>

                            {activeCustomColors.length > 0 && (
                              <p className="text-[11px] text-slate-400">
                                Rechtsklick auf eine eigene Farbe entfernt sie wieder.
                              </p>
                            )}

                            <div className="space-y-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                                <span>Strichstärke</span>
                                <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                  {activeStrokeSize} px
                                </span>
                              </div>
                              <input
                                type="range"
                                min={1}
                                max={isHighlighterTool ? 24 : 12}
                                step={0.5}
                                aria-label="Strichstärke"
                                value={activeStrokeSize}
                                onChange={(e) => setActiveStrokeSize(Number(e.target.value))}
                                className="w-full accent-[#6B21A8] cursor-pointer"
                              />
                              <div className="grid grid-cols-5 gap-1">
                                {quickStrokeSizes.map((sz) => (
                                  <button
                                    key={sz}
                                    type="button"
                                    onClick={() => setActiveStrokeSize(sz)}
                                    className={`h-7 rounded-md text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                                      activeStrokeSize === sz
                                        ? 'bg-[#6B21A8] text-white'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                    }`}
                                  >
                                    {sz}px
                                  </button>
                                ))}
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Insert Menu Dropdown (Text, Checklist, Markdown, Code, Files) */}
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleMenu('insert')}
                      title="Elemente in die Seite einfügen"
                      aria-expanded={activeRibbonMenu === 'insert'}
                      className={`h-9 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        activeRibbonMenu === 'insert'
                          ? 'bg-[#6B21A8] text-white'
                          : 'bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {uploading ? (
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      ) : (
                        <Plus className="w-4 h-4 shrink-0" />
                      )}
                      <span>Einfügen</span>
                      <ChevronDown className="w-3.5 h-3.5 opacity-75 shrink-0" />
                    </button>

                    {activeRibbonMenu === 'insert' && (
                      <div className="absolute top-full left-0 mt-1.5 z-40 w-60 p-1.5 rounded-xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 shadow-lg space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            addNewBlock('note');
                            setActiveRibbonMenu(null);
                          }}
                          className="w-full h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                        >
                          <Type className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                          <span>Textfeld</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            addNewBlock('checklist');
                            setActiveRibbonMenu(null);
                          }}
                          className="w-full h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                        >
                          <CheckSquare className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                          <span>Checkliste</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            addNewBlock('markdown');
                            setActiveRibbonMenu(null);
                          }}
                          className="w-full h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                        >
                          <FileCode2 className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                          <span>Markdown</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            addNewBlock('code');
                            setActiveRibbonMenu(null);
                          }}
                          className="w-full h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                        >
                          <Code2 className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                          <span>Codeblock</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            addNewBlock('map');
                            setActiveRibbonMenu(null);
                          }}
                          className="w-full h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                        >
                          <MapPin className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                          <span>OpenStreetMap-Karte</span>
                        </button>
                        {onUploadFiles && (
                          <>
                            <div className="h-px bg-slate-100 dark:bg-slate-800 my-1" />
                            <button
                              type="button"
                              disabled={uploading}
                              onClick={() => {
                                setActiveRibbonMenu(null);
                                triggerCameraCapture();
                              }}
                              className="w-full h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              <Camera className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                              <span>Foto aufnehmen (Kamera)</span>
                            </button>
                            <button
                              type="button"
                              disabled={uploading}
                              onClick={() => {
                                setActiveRibbonMenu(null);
                                triggerFilePicker();
                              }}
                              className="w-full h-9 px-2.5 rounded-lg flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              <span className="flex items-center gap-2.5">
                                <Paperclip className="w-4 h-4 text-[#6B21A8] dark:text-purple-400 shrink-0" />
                                <span>Datei / Bild / PDF</span>
                              </span>
                              <span className="text-[10px] font-mono tabular-nums text-slate-400">
                                {maxUploadSizeMb} MB
                              </span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Right Group: Undo/Redo, Page Settings Dropdown (Paper, Background, Stylus-Only), Zoom */}
            <div className="flex items-center gap-1 shrink-0">
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={undoStack.length === 0}
                    title="Rückgängig"
                    aria-label="Rückgängig"
                    className="w-8 h-8 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                  >
                    <Undo2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={redoStack.length === 0}
                    title="Wiederholen"
                    aria-label="Wiederholen"
                    className="w-8 h-8 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                  >
                    <Redo2 className="w-4 h-4" />
                  </button>

                  <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1 shrink-0" />

                  {/* Page / Notebook Options Dropdown (Paper Style, Background Color, Stylus-Only) */}
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleMenu('page')}
                      title="Papiermuster, Hintergrundfarbe & Stifterkennung"
                      aria-expanded={activeRibbonMenu === 'page'}
                      className={`h-9 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                        activeRibbonMenu === 'page'
                          ? 'border-[#6B21A8] bg-purple-50 dark:bg-purple-950/30 text-[#6B21A8] dark:text-purple-300'
                          : 'bg-white dark:bg-[#111318] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-slate-300 dark:border-slate-600 shrink-0"
                        style={{
                          backgroundColor: page.backgroundColor || (darkMode ? '#111318' : '#FFFFFF'),
                        }}
                      />
                      <span className="hidden lg:inline">Seite</span>
                      <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
                    </button>

                    {activeRibbonMenu === 'page' && (
                      <div className="absolute top-full right-0 mt-1.5 z-40 w-72 p-3.5 rounded-xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 shadow-lg space-y-3.5">
                        {/* Paper Pattern */}
                        <div className="space-y-1.5">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 block">
                            Papiermuster
                          </span>
                          <div className="grid grid-cols-2 gap-1.5">
                            {PAPER_STYLES.map((ps) => (
                              <button
                                key={ps.id}
                                type="button"
                                onClick={() => onUpdatePage({ paperStyle: ps.id })}
                                className={`h-8 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                                  page.paperStyle === ps.id
                                    ? 'bg-[#6B21A8] text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                }`}
                              >
                                {ps.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Page & Notebook Background Color */}
                        <div className="space-y-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                              Hintergrundfarbe
                            </span>
                            <button
                              type="button"
                              onClick={() => onUpdatePage({ backgroundColor: null })}
                              className="text-[11px] text-slate-500 hover:text-[#6B21A8] dark:text-slate-400 dark:hover:text-purple-400 cursor-pointer"
                            >
                              Standard
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              title="Design-Standard"
                              onClick={() => onUpdatePage({ backgroundColor: null })}
                              className={`w-7 h-7 rounded-full border text-[10px] font-medium flex items-center justify-center cursor-pointer ${
                                !page.backgroundColor
                                  ? 'ring-2 ring-[#6B21A8] ring-offset-2 dark:ring-offset-[#161922] border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111318] text-slate-700 dark:text-slate-200'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111318] text-slate-500'
                              }`}
                            >
                              Auto
                            </button>
                            {PAGE_BG_PRESETS.map((preset) => {
                              const active =
                                page.backgroundColor?.toLowerCase() === preset.value.toLowerCase();
                              return (
                                <button
                                  key={preset.value}
                                  type="button"
                                  title={preset.label}
                                  aria-label={preset.label}
                                  onClick={() => onUpdatePage({ backgroundColor: preset.value })}
                                  className={`w-7 h-7 rounded-full border transition-transform cursor-pointer ${
                                    active
                                      ? 'scale-110 ring-2 ring-[#6B21A8] ring-offset-2 dark:ring-offset-[#161922] border-transparent'
                                      : 'border-slate-300 dark:border-slate-600 hover:scale-105'
                                  }`}
                                  style={{ backgroundColor: preset.value }}
                                />
                              );
                            })}
                            <label
                              title="Eigene Hintergrundfarbe wählen"
                              className="w-7 h-7 rounded-full border border-dashed border-slate-400 dark:border-slate-500 text-slate-600 dark:text-slate-300 hover:border-[#6B21A8] hover:text-[#6B21A8] flex items-center justify-center cursor-pointer"
                              style={
                                page.backgroundColor &&
                                !PAGE_BG_PRESETS.some(
                                  (p) => p.value.toLowerCase() === page.backgroundColor?.toLowerCase()
                                )
                                  ? { backgroundColor: page.backgroundColor }
                                  : undefined
                              }
                            >
                              <input
                                type="color"
                                aria-label="Eigene Hintergrundfarbe"
                                value={
                                  page.backgroundColor && HEX_COLOR_RE.test(page.backgroundColor)
                                    ? page.backgroundColor
                                    : darkMode
                                      ? '#111318'
                                      : '#FFFFFF'
                                }
                                onChange={(e) =>
                                  onUpdatePage({ backgroundColor: e.target.value.toUpperCase() })
                                }
                                className="sr-only"
                              />
                              {(!page.backgroundColor ||
                                PAGE_BG_PRESETS.some(
                                  (p) => p.value.toLowerCase() === page.backgroundColor?.toLowerCase()
                                )) && <Palette className="w-3.5 h-3.5" />}
                            </label>
                          </div>

                          {onApplyNotebookBackground && (
                            <button
                              type="button"
                              onClick={() => {
                                onApplyNotebookBackground(page.backgroundColor ?? null);
                                setNotebookBgAppliedNotice(true);
                                setTimeout(() => setNotebookBgAppliedNotice(false), 1800);
                              }}
                              className="w-full h-8 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-[#6B21A8] hover:text-white text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                            >
                              {notebookBgAppliedNotice
                                ? 'Für das gesamte Notizbuch übernommen'
                                : 'Auf ganzes Notizbuch anwenden'}
                            </button>
                          )}
                        </div>

                        {/* Palm Rejection / Stylus-Only Toggle */}
                        <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => setStylusOnly((s) => !s)}
                            className="w-full h-9 px-2.5 rounded-lg flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          >
                            <span>Nur Stift (Handballen)</span>
                            <span
                              className={`text-[11px] font-semibold ${
                                stylusOnly
                                  ? 'text-[#6B21A8] dark:text-purple-400'
                                  : 'text-slate-400'
                              }`}
                            >
                              {stylusOnly ? 'Ein' : 'Aus'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* Layers Panel Toggle */}
              <button
                type="button"
                title="Ebenen anzeigen, ausblenden und verschieben"
                aria-expanded={layersPanelOpen}
                onClick={() => {
                  setActiveRibbonMenu(null);
                  setLayersPanelOpen((open) => !open);
                }}
                className={`relative h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  layersPanelOpen
                    ? 'bg-[#6B21A8] text-white shadow-xs'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Ebenen</span>
                {hiddenLayersCount > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums ${
                      layersPanelOpen
                        ? 'bg-white/25 text-white'
                        : 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200'
                    }`}
                    title={`${hiddenLayersCount} ausgeblendet`}
                  >
                    {hiddenLayersCount}
                  </span>
                )}
              </button>

              <div className="h-5 w-px bg-slate-200 dark:bg-slate-800 mx-0.5" />

              <div className="flex items-center gap-0.5 ml-0.5">
                <button
                  type="button"
                  title="Verkleinern"
                  aria-label="Verkleinern"
                  onClick={() =>
                    setCamera((c) => ({
                      ...c,
                      zoom: Math.max(0.4, Number((c.zoom - 0.15).toFixed(2))),
                    }))
                  }
                  className="w-8 h-8 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Ansicht zurücksetzen"
                  onClick={() => setCamera({ panX: 0, panY: 0, zoom: 1 })}
                  className="px-1.5 h-8 rounded-lg text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {Math.round(camera.zoom * 100)}%
                </button>
                <button
                  type="button"
                  title="Vergrößern"
                  aria-label="Vergrößern"
                  onClick={() =>
                    setCamera((c) => ({
                      ...c,
                      zoom: Math.min(3, Number((c.zoom + 0.15).toFixed(2))),
                    }))
                  }
                  className="w-8 h-8 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Page Header (Compact single-row on mobile, full title + metadata on desktop) */}
      <div className="px-3 py-2 md:px-10 md:pt-4 md:pb-3 border-b border-slate-100 dark:border-slate-800/80 flex items-center md:items-end justify-between gap-2 md:gap-4 shrink-0 bg-white dark:bg-[#111318]">
        <div className="min-w-0 flex-1 max-w-2xl">
          <input
            type="text"
            value={titleDraft}
            readOnly={!canEdit}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            placeholder="Seitentitel eingeben…"
            className="w-full font-display text-base md:text-2xl font-semibold text-slate-900 dark:text-white bg-transparent border-none focus:outline-none placeholder:text-slate-400 truncate"
          />
          <div className="hidden md:flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            <span>{formattedDate}</span>
            <span aria-hidden="true">·</span>
            <span>{strokes.length} Handschrift-Striche</span>
            {attachments.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {attachments.length} {attachments.length === 1 ? 'Datei' : 'Dateien'}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {inkWasmEngine.wasmActive ? 'WASM' : 'JS'} / {gpuBackend === 'webgpu' ? 'WebGPU' : 'Canvas 2D'}
            </span>
            {!canEdit && (
              <>
                <span aria-hidden="true">·</span>
                <span>Nur Lesezugriff</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 md:gap-3 shrink-0">
          {/* Mobile quick canvas controls: Undo, Redo, Layers, Fit */}
          <div className="flex md:hidden items-center gap-0.5">
            {canEdit && (undoStack.length > 0 || redoStack.length > 0) && (
              <>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoStack.length === 0}
                  aria-label="Rückgängig"
                  className="w-9 h-9 rounded-lg text-slate-600 dark:text-slate-300 disabled:opacity-30 flex items-center justify-center active:bg-slate-100 dark:active:bg-slate-800"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={redoStack.length === 0}
                  aria-label="Wiederholen"
                  className="w-9 h-9 rounded-lg text-slate-600 dark:text-slate-300 disabled:opacity-30 flex items-center justify-center active:bg-slate-100 dark:active:bg-slate-800"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setMobileInsertOpen(false);
                setMobileSheetOpen(false);
                setLayersPanelOpen((open) => !open);
              }}
              aria-label="Ebenen"
              title="Ebenen anzeigen"
              className={`relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                layersPanelOpen
                  ? 'bg-[#6B21A8] text-white'
                  : 'text-slate-600 dark:text-slate-300 active:bg-slate-100 dark:active:bg-slate-800'
              }`}
            >
              <Layers className="w-4 h-4" />
              {hiddenLayersCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-[#111318]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => fitContentToViewport(false)}
              aria-label="Inhalt einpassen"
              title="Ansicht einpassen"
              className="w-9 h-9 rounded-lg text-slate-600 dark:text-slate-300 active:bg-slate-100 dark:active:bg-slate-800 flex items-center justify-center"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>

          {selectedStrokeIds.size > 0 && canEdit && (
            <button
              type="button"
              onClick={deleteSelectedStrokes}
              className="h-9 px-2.5 md:px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{selectedStrokeIds.size} Auswahl löschen</span>
              <span className="sm:hidden">{selectedStrokeIds.size}</span>
            </button>
          )}

          {remotePresence.length > 0 && (
            <div className="flex items-center -space-x-1.5" title="Aktive Benutzer auf dieser Seite">
              {remotePresence.map((u) => (
                <div
                  key={u.userId}
                  title={`${u.displayName} (${u.isDrawing ? 'zeichnet' : 'aktiv'})`}
                  className="w-7 h-7 rounded-full text-[11px] font-semibold text-white flex items-center justify-center ring-2 ring-white dark:ring-[#111318]"
                  style={{ backgroundColor: u.color }}
                >
                  {(u.displayName || u.username).slice(0, 2).toUpperCase()}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Upload feedback banner */}
      {(uploading || uploadError) && (
        <div
          role="status"
          className={`px-5 md:px-10 py-2 border-b text-xs flex items-center justify-between gap-3 shrink-0 ${
            uploadError
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-200'
              : 'bg-purple-50 dark:bg-purple-950/30 border-purple-200 dark:border-purple-900 text-purple-900 dark:text-purple-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {uploading && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
            <span className="truncate">
              {uploadError || 'Datei wird hochgeladen und synchronisiert…'}
            </span>
          </div>
          {uploadError && onDismissUploadError && (
            <button
              type="button"
              onClick={onDismissUploadError}
              className="p-1 hover:opacity-70 cursor-pointer shrink-0"
              aria-label="Hinweis schließen"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Main Freeform Canvas Viewport */}
      <div
        ref={containerRef}
        onWheel={handleWheel}
        onDragOver={handleCanvasDragOver}
        onDragLeave={handleCanvasDragLeave}
        onDrop={handleCanvasDrop}
        className="flex-1 relative overflow-hidden bg-white dark:bg-[#111318]"
        style={paperBgStyle()}
      >
        {/* Drag-and-drop file indicator */}
        {dragOverFiles && (
          <div className="absolute inset-4 z-30 rounded-2xl border-2 border-dashed border-[#6B21A8] bg-purple-50/85 dark:bg-purple-950/60 backdrop-blur-xs pointer-events-none flex flex-col items-center justify-center text-center p-6">
            <Paperclip className="w-8 h-8 text-[#6B21A8] dark:text-purple-300 mb-2" />
            <p className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Dateien hier ablegen
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
              Bilder, Videos, PDFs oder beliebige Dokumente · max. {maxUploadSizeMb} MB
            </p>
          </div>
        )}

        {/* 1. Empty-Canvas Pan & Deselect Hit Layer (Select Mode only) */}
        {tool === 'select' && (
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={() => {
              setEraserCursorPos(null);
              onSendCursor(null, null, false);
            }}
            className="absolute inset-0 z-[1] ink-surface pointer-events-auto cursor-grab active:cursor-grabbing"
          />
        )}

        {/* 2. Below-Ink DOM Layer + 3. Visual Ink Canvas + 4. Above-Ink DOM Layer */}
        {(() => {
          const visibleAttachments = attachments.filter(
            (att) => !isLayerHidden(`attachment:${att.id}`, att.hidden)
          );
          const visibleBlocks = blocks.filter(
            (blk) => !isLayerHidden(`block:${blk.id}`, blk.hidden)
          );
          const belowInkAttachments = visibleAttachments.filter(
            (att) => (layerIndexByKey.get(`attachment:${att.id}`) ?? 0) < inkOrderIndex
          );
          const aboveInkAttachments = visibleAttachments.filter(
            (att) => (layerIndexByKey.get(`attachment:${att.id}`) ?? 0) > inkOrderIndex
          );
          const belowInkBlocks = visibleBlocks.filter(
            (blk) => (layerIndexByKey.get(`block:${blk.id}`) ?? 0) < inkOrderIndex
          );
          const aboveInkBlocks = visibleBlocks.filter(
            (blk) => (layerIndexByKey.get(`block:${blk.id}`) ?? 0) > inkOrderIndex
          );

          const renderAttachment = (att: PageAttachment) => {
            const layer = getWindowLayerInfo('attachment', att.id);
            const winKey = `attachment:${att.id}`;
            return (
              <DraggableAttachmentCard
                key={att.id}
                attachment={att}
                zoom={camera.zoom}
                interactive={tool === 'select'}
                selected={tool === 'select' && selectedWindowKey === winKey}
                canEdit={canEdit}
                darkMode={darkMode}
                layerRank={layer.rank}
                layerTotal={layer.total}
                onSelect={() => setSelectedWindowKey(winKey)}
                onReorder={(action) => handleReorderWindow('attachment', att.id, action)}
                onUpdateLayout={(layout) => onUpdateAttachment?.(att.id, layout)}
                onDelete={() => {
                  setSelectedWindowKey((prev) => (prev === winKey ? null : prev));
                  onDeleteAttachment?.(att.id);
                }}
              />
            );
          };

          const renderBlock = (block: TextBlock) => {
            const layer = getWindowLayerInfo('block', block.id);
            const winKey = `block:${block.id}`;
            return (
              <DraggableTextBlock
                key={block.id}
                block={block}
                zoom={camera.zoom}
                interactive={tool === 'select'}
                selected={tool === 'select' && selectedWindowKey === winKey}
                canEdit={canEdit}
                darkMode={darkMode}
                layerRank={layer.rank}
                layerTotal={layer.total}
                autoLocateMap={block.blockType === 'map' && block.id === autoLocateMapBlockId}
                onAutoLocateMapHandled={() =>
                  setAutoLocateMapBlockId((prev) => (prev === block.id ? null : prev))
                }
                onSelect={() => setSelectedWindowKey(winKey)}
                onReorder={(action) => handleReorderWindow('block', block.id, action)}
                onChange={onUpsertBlock}
                onDelete={() => {
                  setSelectedWindowKey((prev) => (prev === winKey ? null : prev));
                  onDeleteBlock(block.id);
                }}
              />
            );
          };

          const transformStyle = {
            transform: `translate(${camera.panX}px, ${camera.panY}px) scale(${camera.zoom})`,
          };

          return (
            <>
              {/* Below-Ink Containers */}
              <div
                className="absolute inset-0 origin-top-left pointer-events-none z-[5]"
                style={transformStyle}
              >
                {belowInkAttachments.map(renderAttachment)}
                {belowInkBlocks.map(renderBlock)}
              </div>

              {/* Fixed Visual Ink Layer (Always pointer-events-none so fields underneath remain clickable in Select mode) */}
              <canvas
                ref={canvasRef}
                className={`absolute inset-0 w-full h-full pointer-events-none z-[10] transition-opacity duration-150 ${
                  isInkHidden ? 'opacity-0' : 'opacity-100'
                }`}
              />

              {/* Above-Ink Containers (only elements explicitly moved in front of Handwriting) */}
              <div
                className="absolute inset-0 origin-top-left pointer-events-none z-[15]"
                style={transformStyle}
              >
                {aboveInkAttachments.map(renderAttachment)}
                {aboveInkBlocks.map(renderBlock)}
              </div>

              {/* Live Remote Collaborator Cursors */}
              <div
                className="absolute inset-0 origin-top-left pointer-events-none z-[20]"
                style={transformStyle}
              >
                {remotePresence.map((u) =>
                  u.cursorX !== null && u.cursorY !== null ? (
                    <div
                      key={`cur_${u.userId}`}
                      className="absolute pointer-events-none transition-transform duration-75"
                      style={{
                        transform: `translate(${u.cursorX}px, ${u.cursorY}px)`,
                      }}
                    >
                      <div
                        className="w-2.5 h-2.5 rounded-full border-2 border-white shadow-sm"
                        style={{ backgroundColor: u.color }}
                      />
                      <span
                        className="mt-0.5 inline-block px-1.5 py-0.5 rounded text-[10px] font-medium text-white whitespace-nowrap"
                        style={{ backgroundColor: u.color }}
                      >
                        {u.displayName}
                      </span>
                    </div>
                  ) : null
                )}
              </div>
            </>
          );
        })()}

        {/* 5. Drawing / Erasing / Lasso / Pan Pointer Capture Overlay */}
        {tool !== 'select' && (
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={() => {
              setEraserCursorPos(null);
              onSendCursor(null, null, false);
            }}
            className={`absolute inset-0 w-full h-full ink-surface pointer-events-auto z-[25] ${
              tool === 'pan'
                ? 'cursor-grab active:cursor-grabbing'
                : tool === 'precision_eraser' && eraserCursorPos
                  ? 'cursor-none'
                  : 'cursor-crosshair'
            }`}
          />
        )}

        {/* Circular Brush Cursor Overlay for Precision Eraser (works in both WebGPU and Canvas2D) */}
        {tool === 'precision_eraser' && canEdit && !isInkHidden && eraserCursorPos && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-30 rounded-full border-2 border-slate-900/80 dark:border-white/85 ring-1 ring-white/90 dark:ring-slate-900/90 bg-purple-500/10"
            style={{
              width: `${Math.max(8, eraserSize * 2 * camera.zoom)}px`,
              height: `${Math.max(8, eraserSize * 2 * camera.zoom)}px`,
              left: `${eraserCursorPos.x}px`,
              top: `${eraserCursorPos.y}px`,
              transform: 'translate(-50%, -50%)',
            }}
          />
        )}

        {/* Interactive Layers Panel */}
        {layersPanelOpen && (
          <LayersPanel
            layersBottomToTop={layerDescriptors}
            canEdit={canEdit}
            selectedWindowKey={selectedWindowKey}
            onSelectWindow={(key) => {
              if (key) {
                setTool('select');
                setSelectedWindowKey(key);
              } else {
                setSelectedWindowKey(null);
              }
            }}
            onToggleVisibility={handleToggleLayerVisibility}
            onSetVisibilityBulk={handleSetLayersVisibilityBulk}
            onSoloLayers={handleSoloLayers}
            onShowAll={handleShowAllLayers}
            onHideAll={handleHideAllLayers}
            onMoveKeysStep={handleMoveLayerKeysStep}
            onReorderByDrop={handleReorderLayersByDrop}
            onResetInkToTop={handleResetInkToTop}
            onClose={() => setLayersPanelOpen(false)}
          />
        )}
      </div>

      {/* Mobile Compact Thumb-Zone Bottom Bar (5 tabs max, >= 48px touch targets, safe-area aware) */}
      <div className="md:hidden shrink-0 min-h-[58px] pb-safe bg-white/95 dark:bg-[#151821]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 flex items-center justify-around px-1.5 py-1 z-30">
        {canEdit ? (
          <>
            <button
              type="button"
              onClick={() => {
                setMobileInsertOpen(false);
                setTool('select');
              }}
              className={`flex-1 min-h-[46px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors ${
                tool === 'select'
                  ? 'bg-purple-50 dark:bg-purple-950/50 text-[#6B21A8] dark:text-purple-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <MousePointer2 className="w-5 h-5" />
              <span className="text-[10px] leading-none">Auswahl</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMobileInsertOpen(false);
                if (tool === 'pen' || tool === 'fountain' || tool === 'highlighter') {
                  setMobileSheetOpen(true);
                } else {
                  setTool('pen');
                }
              }}
              className={`flex-1 min-h-[46px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors relative ${
                tool === 'pen' || tool === 'fountain' || tool === 'highlighter' || isShapeTool(tool)
                  ? 'bg-purple-50 dark:bg-purple-950/50 text-[#6B21A8] dark:text-purple-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <span className="relative">
                {tool === 'highlighter' ? (
                  <Highlighter className="w-5 h-5" />
                ) : (
                  <Pen className="w-5 h-5" />
                )}
                <span
                  className="absolute -bottom-0.5 -right-1 w-2.5 h-2.5 rounded-full border border-white dark:border-[#151821]"
                  style={{ backgroundColor: activeColor }}
                />
              </span>
              <span className="text-[10px] leading-none">
                {tool === 'highlighter' ? 'Marker' : 'Stift'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMobileInsertOpen(false);
                if (tool === 'precision_eraser' || tool === 'eraser') {
                  setMobileSheetOpen(true);
                } else {
                  setTool('precision_eraser');
                }
              }}
              className={`flex-1 min-h-[46px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors ${
                tool === 'precision_eraser' || tool === 'eraser'
                  ? 'bg-purple-50 dark:bg-purple-950/50 text-[#6B21A8] dark:text-purple-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Eraser className="w-5 h-5" />
              <span className="text-[10px] leading-none">Radierer</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMobileSheetOpen(false);
                setLayersPanelOpen(false);
                setMobileInsertOpen((v) => !v);
              }}
              aria-label="Inhalt einfügen"
              className={`flex-1 min-h-[46px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors ${
                mobileInsertOpen
                  ? 'bg-[#6B21A8] text-white font-semibold'
                  : 'text-[#6B21A8] dark:text-purple-400 font-medium'
              }`}
            >
              <Plus className="w-5 h-5" />
              <span className="text-[10px] leading-none">Einfügen</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMobileInsertOpen(false);
                setLayersPanelOpen(false);
                setMobileSheetOpen(true);
              }}
              aria-label="Werkzeuge und Seitenoptionen"
              className={`flex-1 min-h-[46px] rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors ${
                mobileSheetOpen
                  ? 'bg-purple-50 dark:bg-purple-950/50 text-[#6B21A8] dark:text-purple-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <SlidersHorizontal className="w-5 h-5" />
              <span className="text-[10px] leading-none">Mehr</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setTool('select')}
              className={`flex-1 min-h-[46px] rounded-xl flex flex-col items-center justify-center gap-0.5 ${
                tool === 'select'
                  ? 'bg-purple-50 dark:bg-purple-950/50 text-[#6B21A8] dark:text-purple-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <MousePointer2 className="w-5 h-5" />
              <span className="text-[10px] leading-none">Auswahl</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('pan')}
              className={`flex-1 min-h-[46px] rounded-xl flex flex-col items-center justify-center gap-0.5 ${
                tool === 'pan'
                  ? 'bg-purple-50 dark:bg-purple-950/50 text-[#6B21A8] dark:text-purple-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Hand className="w-5 h-5" />
              <span className="text-[10px] leading-none">Schieben</span>
            </button>
            <button
              type="button"
              onClick={() => fitContentToViewport(false)}
              className="flex-1 min-h-[46px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-slate-600 dark:text-slate-400"
            >
              <Maximize2 className="w-5 h-5" />
              <span className="text-[10px] font-mono tabular-nums leading-none">
                {Math.round(camera.zoom * 100)}%
              </span>
            </button>
            <button
              type="button"
              onClick={() => setLayersPanelOpen((open) => !open)}
              className={`flex-1 min-h-[46px] rounded-xl flex flex-col items-center justify-center gap-0.5 ${
                layersPanelOpen
                  ? 'bg-purple-50 dark:bg-purple-950/50 text-[#6B21A8] dark:text-purple-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
              aria-label="Ebenen"
            >
              <Layers className="w-5 h-5" />
              <span className="text-[10px] leading-none">Ebenen</span>
            </button>
          </>
        )}
      </div>

      {/* Dedicated Mobile Insert Bottom Sheet */}
      {mobileInsertOpen && canEdit && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end"
          onClick={() => setMobileInsertOpen(false)}
        >
          <div
            className="w-full bg-white dark:bg-[#161922] rounded-t-3xl p-5 pb-safe max-h-[82dvh] overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-3" />
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Inhalt einfügen
              </h3>
              <button
                type="button"
                onClick={() => setMobileInsertOpen(false)}
                aria-label="Schließen"
                className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  addNewBlock('note');
                  setMobileInsertOpen(false);
                }}
                className="min-h-[56px] px-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 text-left flex items-center gap-3 active:scale-[0.98] transition-transform"
              >
                <span className="w-9 h-9 rounded-xl bg-purple-100 dark:bg-purple-950/60 text-[#6B21A8] dark:text-purple-300 flex items-center justify-center shrink-0">
                  <Type className="w-4 h-4" />
                </span>
                <span className="text-sm font-medium text-slate-900 dark:text-white">Textfeld</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  addNewBlock('checklist');
                  setMobileInsertOpen(false);
                }}
                className="min-h-[56px] px-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 text-left flex items-center gap-3 active:scale-[0.98] transition-transform"
              >
                <span className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <CheckSquare className="w-4 h-4" />
                </span>
                <span className="text-sm font-medium text-slate-900 dark:text-white">Checkliste</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  addNewBlock('markdown');
                  setMobileInsertOpen(false);
                }}
                className="min-h-[56px] px-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 text-left flex items-center gap-3 active:scale-[0.98] transition-transform"
              >
                <span className="w-9 h-9 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
                  <FileCode2 className="w-4 h-4" />
                </span>
                <span className="text-sm font-medium text-slate-900 dark:text-white">Markdown</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  addNewBlock('code');
                  setMobileInsertOpen(false);
                }}
                className="min-h-[56px] px-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 text-left flex items-center gap-3 active:scale-[0.98] transition-transform"
              >
                <span className="w-9 h-9 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                  <Code2 className="w-4 h-4" />
                </span>
                <span className="text-sm font-medium text-slate-900 dark:text-white">Codeblock</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  addNewBlock('map');
                  setMobileInsertOpen(false);
                }}
                className="min-h-[56px] px-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 text-left flex items-center gap-3 active:scale-[0.98] transition-transform col-span-2"
              >
                <span className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <MapPin className="w-4 h-4" />
                </span>
                <span className="text-sm font-medium text-slate-900 dark:text-white">
                  Karte (OpenStreetMap)
                </span>
              </button>

              {onUploadFiles && (
                <>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => {
                      setMobileInsertOpen(false);
                      triggerCameraCapture();
                    }}
                    className="min-h-[56px] px-3.5 rounded-2xl bg-[#6B21A8] text-white text-left flex items-center gap-3 disabled:opacity-50 active:scale-[0.98] transition-transform"
                  >
                    <span className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                      <Camera className="w-4 h-4" />
                    </span>
                    <span className="text-sm font-medium">Foto</span>
                  </button>

                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => {
                      setMobileInsertOpen(false);
                      triggerFilePicker();
                    }}
                    className="min-h-[56px] px-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 text-left flex items-center gap-3 disabled:opacity-50 active:scale-[0.98] transition-transform"
                  >
                    <span className="w-9 h-9 rounded-xl bg-purple-100 dark:bg-purple-950/60 text-[#6B21A8] dark:text-purple-300 flex items-center justify-center shrink-0">
                      <Paperclip className="w-4 h-4" />
                    </span>
                    <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      Datei / Bild
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Options Bottom Sheet */}
      {mobileSheetOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end"
          onClick={() => setMobileSheetOpen(false)}
        >
          <div
            className="w-full bg-white dark:bg-[#161922] rounded-t-3xl p-5 pb-safe max-h-[84dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-4" />
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Werkzeuge &amp; Seite
              </h3>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-5">
              {/* Mobile Zoom & Fit Controls */}
              <div className="flex items-center justify-between gap-2 p-1.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80">
                <button
                  type="button"
                  onClick={() =>
                    setCamera((c) => ({
                      ...c,
                      zoom: Math.max(0.3, Number((c.zoom - 0.15).toFixed(2))),
                    }))
                  }
                  aria-label="Verkleinern"
                  className="w-11 h-10 rounded-xl bg-white dark:bg-[#161922] text-slate-700 dark:text-slate-200 flex items-center justify-center shadow-xs"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setCamera({ panX: 0, panY: 0, zoom: 1 })}
                  className="flex-1 h-10 rounded-xl text-xs font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200"
                >
                  {Math.round(camera.zoom * 100)}% (100%)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCamera((c) => ({
                      ...c,
                      zoom: Math.min(3, Number((c.zoom + 0.15).toFixed(2))),
                    }))
                  }
                  aria-label="Vergrößern"
                  className="w-11 h-10 rounded-xl bg-white dark:bg-[#161922] text-slate-700 dark:text-slate-200 flex items-center justify-center shadow-xs"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    fitContentToViewport(false);
                    setMobileSheetOpen(false);
                  }}
                  className="h-10 px-3 rounded-xl bg-[#6B21A8] text-white text-xs font-medium flex items-center gap-1.5 shrink-0"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Anpassen</span>
                </button>
              </div>

              {/* Extra Drawing & Navigation Tools */}
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Stift- &amp; Auswahl-Modi
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'pen', icon: Pen, label: 'Stift' },
                      { id: 'highlighter', icon: Highlighter, label: 'Textmarker' },
                      { id: 'fountain', icon: PenTool, label: 'Füller' },
                      { id: 'pan', icon: Hand, label: 'Schieben' },
                      { id: 'lasso', icon: Lasso, label: 'Lasso' },
                      { id: 'rect_select', icon: SquareDashed, label: 'Rechteck' },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = tool === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setTool(item.id);
                          setMobileSheetOpen(false);
                        }}
                        className={`h-11 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 ${
                          active
                            ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMobileSheetOpen(false);
                  setLayersPanelOpen(true);
                }}
                className="w-full h-11 px-3.5 rounded-xl border border-purple-200 dark:border-purple-800/70 bg-purple-50/70 dark:bg-purple-950/35 text-slate-900 dark:text-white text-sm font-medium flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#6B21A8] dark:text-purple-400" />
                  <span>Ebenen verwalten ({layerDescriptors.length})</span>
                </span>
                {hiddenLayersCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200">
                    {hiddenLayersCount} ausgeblendet
                  </span>
                )}
              </button>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {isHighlighterTool ? 'Textmarker-Farbe' : 'Stiftfarbe'}
                  </p>
                  <span className="text-xs font-mono uppercase text-slate-400 tabular-nums">
                    {activeColor}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {activePalette.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      aria-label={c.label}
                      onClick={() => setActiveColor(c.value)}
                      className={`w-9 h-9 rounded-full border ${
                        normalizedActiveColor === c.value.toLowerCase()
                          ? 'ring-2 ring-[#6B21A8] ring-offset-2 dark:ring-offset-[#161922] border-transparent'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                      style={{ backgroundColor: c.value }}
                    />
                  ))}

                  {activeCustomColors.map((hex) => (
                    <div key={hex} className="relative">
                      <button
                        type="button"
                        aria-label={`Eigene Farbe ${hex}`}
                        onClick={() => setActiveColor(hex)}
                        className={`w-9 h-9 rounded-full border ${
                          normalizedActiveColor === hex.toLowerCase()
                            ? 'ring-2 ring-[#6B21A8] ring-offset-2 dark:ring-offset-[#161922] border-transparent'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomColor(hex)}
                        aria-label={`Farbe ${hex} entfernen`}
                        className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-slate-800 text-white flex items-center justify-center"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}

                  <label
                    aria-label="Eigene Farbe wählen"
                    className={`w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer ${
                      !isPresetColor && !isSavedCustomColor
                        ? 'ring-2 ring-[#6B21A8] ring-offset-2 dark:ring-offset-[#161922] border-slate-300 dark:border-slate-600'
                        : 'border-dashed border-slate-400 dark:border-slate-500 text-slate-600 dark:text-slate-300'
                    }`}
                    style={
                      !isPresetColor && !isSavedCustomColor
                        ? { backgroundColor: activeColor }
                        : undefined
                    }
                  >
                    <input
                      type="color"
                      value={HEX_COLOR_RE.test(activeColor) ? activeColor : '#6B21A8'}
                      onChange={(e) => setActiveColor(e.target.value.toUpperCase())}
                      className="sr-only"
                    />
                    {(isPresetColor || isSavedCustomColor) && <Palette className="w-4 h-4" />}
                  </label>
                </div>

                {!isPresetColor && !isSavedCustomColor && (
                  <button
                    type="button"
                    onClick={handleSaveCurrentCustomColor}
                    className="mt-3 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Eigene Farbe ({activeColor.toUpperCase()}) in Palette speichern</span>
                  </button>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
                  <span>{isHighlighterTool ? 'Textmarker-Breite' : 'Strichstärke'}</span>
                  <span className="font-mono tabular-nums">{activeStrokeSize}px</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={isHighlighterTool ? 24 : 12}
                  step={0.5}
                  value={activeStrokeSize}
                  onChange={(e) => setActiveStrokeSize(Number(e.target.value))}
                  className="w-full accent-[#6B21A8]"
                />
              </div>

              <div className="space-y-2.5">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Radiergummi-Modus &amp; Größe
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTool('precision_eraser');
                      setMobileSheetOpen(false);
                    }}
                    className={`h-11 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 ${
                      tool === 'precision_eraser'
                        ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <Eraser className="w-4 h-4 shrink-0" /> Präzisions-Radierer
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTool('eraser');
                      setMobileSheetOpen(false);
                    }}
                    className={`h-11 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 ${
                      tool === 'eraser'
                        ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <StrokeEraserIcon className="w-4 h-4 shrink-0" /> Linien-Radierer
                  </button>
                </div>
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                    <span>Präzisions-Radierer Radius</span>
                    <span className="font-mono tabular-nums">{eraserSize}px</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={64}
                    step={2}
                    value={eraserSize}
                    onChange={(e) => updateEraserSize(Number(e.target.value))}
                    className="w-full accent-[#6B21A8]"
                  />
                </div>
              </div>

              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Formen (wie in Paint)
                </p>
                <div className="grid grid-cols-6 gap-1.5">
                  {PAINT_SHAPES_FLAT.map((shape) => {
                    const active = tool === shape.id;
                    return (
                      <button
                        key={shape.id}
                        type="button"
                        title={shape.label}
                        aria-label={shape.label}
                        onClick={() => {
                          setTool(shape.id);
                          setMobileSheetOpen(false);
                        }}
                        className={`h-10 rounded-xl border flex items-center justify-center transition-colors ${
                          active
                            ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <ShapeIcon shape={shape.id} className="w-[18px] h-[18px]" />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Werkzeuge & Einfügen
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTool('fountain');
                      setMobileSheetOpen(false);
                    }}
                    className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5"
                  >
                    <PenTool className="w-4 h-4" /> Füller
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTool('lasso');
                      setMobileSheetOpen(false);
                    }}
                    className={`h-11 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 ${
                      tool === 'lasso'
                        ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <Lasso className="w-4 h-4" /> Lasso
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTool('rect_select');
                      setMobileSheetOpen(false);
                    }}
                    className={`h-11 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 ${
                      tool === 'rect_select'
                        ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <SquareDashed className="w-4 h-4" /> Rechteck
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      addNewBlock('note');
                      setMobileSheetOpen(false);
                    }}
                    className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" /> Textblock
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      addNewBlock('markdown');
                      setMobileSheetOpen(false);
                    }}
                    className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5"
                  >
                    <FileCode2 className="w-4 h-4" /> Markdown
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      addNewBlock('checklist');
                      setMobileSheetOpen(false);
                    }}
                    className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5"
                  >
                    <CheckSquare className="w-4 h-4" /> Checkliste
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      addNewBlock('code');
                      setMobileSheetOpen(false);
                    }}
                    className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5"
                  >
                    <Code2 className="w-4 h-4" /> Code
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      addNewBlock('map');
                      setMobileSheetOpen(false);
                    }}
                    className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5"
                  >
                    <MapPin className="w-4 h-4" /> Karte (OSM)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleUndo();
                      setMobileSheetOpen(false);
                    }}
                    disabled={undoStack.length === 0}
                    className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 disabled:opacity-40 flex items-center justify-center gap-1.5"
                  >
                    <Undo2 className="w-4 h-4" /> Rückgängig
                  </button>
                </div>
                {onUploadFiles && (
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => {
                        setMobileSheetOpen(false);
                        triggerCameraCapture();
                      }}
                      className="h-11 rounded-xl bg-[#6B21A8] text-white text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Camera className="w-4 h-4 shrink-0" />
                      <span>Foto (Kamera)</span>
                    </button>
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => {
                        setMobileSheetOpen(false);
                        triggerFilePicker();
                      }}
                      className="h-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-100 text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Paperclip className="w-4 h-4 shrink-0" />
                      <span>Datei / Bild ({maxUploadSizeMb} MB)</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between py-2 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    Nur Stift (Handballenerkennung)
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Finger verschieben die Seite, nur Stylus schreibt
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStylusOnly((s) => !s)}
                  className={`w-12 h-7 rounded-full transition-colors relative ${
                    stylusOnly ? 'bg-[#6B21A8]' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white transition-transform absolute top-1 ${
                      stylusOnly ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Papierhintergrund
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {PAPER_STYLES.map((ps) => (
                    <button
                      key={ps.id}
                      type="button"
                      onClick={() => onUpdatePage({ paperStyle: ps.id })}
                      className={`h-10 rounded-xl text-xs font-medium border ${
                        page.paperStyle === ps.id
                          ? 'bg-[#6B21A8] text-white border-[#6B21A8]'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {ps.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Notizbuch- & Seitenfarbe
                  </p>
                  <button
                    type="button"
                    onClick={() => onUpdatePage({ backgroundColor: null })}
                    className="text-xs text-[#6B21A8] dark:text-purple-400"
                  >
                    Standard
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  {PAGE_BG_PRESETS.map((preset) => {
                    const active = page.backgroundColor?.toLowerCase() === preset.value.toLowerCase();
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        aria-label={preset.label}
                        onClick={() => onUpdatePage({ backgroundColor: preset.value })}
                        className={`w-9 h-9 rounded-full border ${
                          active
                            ? 'ring-2 ring-[#6B21A8] ring-offset-2 dark:ring-offset-[#161922] border-transparent'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                        style={{ backgroundColor: preset.value }}
                      />
                    );
                  })}
                  <label
                    aria-label="Eigene Seitenfarbe wählen"
                    className="w-9 h-9 rounded-full border border-dashed border-slate-400 dark:border-slate-500 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
                    style={
                      page.backgroundColor &&
                      !PAGE_BG_PRESETS.some(
                        (p) => p.value.toLowerCase() === page.backgroundColor?.toLowerCase()
                      )
                        ? { backgroundColor: page.backgroundColor }
                        : undefined
                    }
                  >
                    <input
                      type="color"
                      value={
                        page.backgroundColor && HEX_COLOR_RE.test(page.backgroundColor)
                          ? page.backgroundColor
                          : '#FFFFFF'
                      }
                      onChange={(e) => onUpdatePage({ backgroundColor: e.target.value.toUpperCase() })}
                      className="sr-only"
                    />
                    <Palette className="w-4 h-4" />
                  </label>
                </div>
                {onApplyNotebookBackground && (
                  <button
                    type="button"
                    onClick={() => {
                      onApplyNotebookBackground(page.backgroundColor ?? null);
                      setNotebookBgAppliedNotice(true);
                      setTimeout(() => setNotebookBgAppliedNotice(false), 1800);
                    }}
                    className="mt-3 w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    {notebookBgAppliedNotice
                      ? 'Auf ganzes Notizbuch übernommen'
                      : 'Farbe auf ganzes Notizbuch anwenden'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {cameraModalOpen && onUploadFiles && (
        <CameraCaptureModal
          onCapture={handleCapturedPhoto}
          onFallbackNativeCamera={triggerNativeCameraPicker}
          onClose={() => setCameraModalOpen(false)}
        />
      )}
    </div>
  );
}

// =========================================================
// REUSABLE WINDOW BACKGROUND COLOR & TRANSPARENCY POPOVER
// =========================================================

interface WindowAppearancePopoverProps {
  bgColor: string | null;
  bgOpacity: number;
  darkMode: boolean;
  onChangeColor: (color: string | null) => void;
  onChangeOpacity: (opacity: number) => void;
  onReset: () => void;
  onClose: () => void;
}

function WindowAppearancePopover({
  bgColor,
  bgOpacity,
  darkMode,
  onChangeColor,
  onChangeOpacity,
  onReset,
  onClose,
}: WindowAppearancePopoverProps) {
  const isPreset = bgColor
    ? WINDOW_BG_PRESETS.some((p) => p.value.toLowerCase() === bgColor.toLowerCase())
    : false;

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute top-1 right-1 z-50 w-64 p-3 rounded-xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 shadow-lg text-slate-800 dark:text-slate-100 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold">Fenster-Hintergrund</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onReset}
            className="text-[11px] text-slate-500 hover:text-[#6B21A8] dark:text-slate-400 dark:hover:text-purple-400 cursor-pointer"
          >
            Standard
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          title="Design-Standard"
          onClick={() => onChangeColor(null)}
          className={`w-6 h-6 rounded-full border text-[9px] font-medium flex items-center justify-center cursor-pointer ${
            !bgColor
              ? 'ring-2 ring-[#6B21A8] ring-offset-1 dark:ring-offset-[#161922] border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111318] text-slate-700 dark:text-slate-200'
              : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111318] text-slate-500'
          }`}
        >
          Auto
        </button>
        {WINDOW_BG_PRESETS.map((preset) => {
          const active = bgColor?.toLowerCase() === preset.value.toLowerCase();
          return (
            <button
              key={preset.value}
              type="button"
              title={preset.label}
              aria-label={preset.label}
              onClick={() => onChangeColor(preset.value)}
              className={`w-6 h-6 rounded-full border transition-transform cursor-pointer ${
                active
                  ? 'scale-110 ring-2 ring-[#6B21A8] ring-offset-1 dark:ring-offset-[#161922] border-transparent'
                  : 'border-slate-300 dark:border-slate-600 hover:scale-105'
              }`}
              style={{ backgroundColor: preset.value }}
            />
          );
        })}
        <label
          title="Eigene Fensterfarbe wählen"
          className={`w-6 h-6 rounded-full border flex items-center justify-center cursor-pointer ${
            bgColor && !isPreset
              ? 'ring-2 ring-[#6B21A8] ring-offset-1 dark:ring-offset-[#161922] border-slate-300 dark:border-slate-600'
              : 'border-dashed border-slate-400 dark:border-slate-500 text-slate-600 dark:text-slate-300 hover:border-[#6B21A8] hover:text-[#6B21A8]'
          }`}
          style={bgColor && !isPreset ? { backgroundColor: bgColor } : undefined}
        >
          <input
            type="color"
            aria-label="Eigene Fensterfarbe"
            value={
              bgColor && HEX_COLOR_RE.test(bgColor)
                ? bgColor
                : darkMode
                  ? '#161922'
                  : '#FFFFFF'
            }
            onChange={(e) => onChangeColor(e.target.value.toUpperCase())}
            className="sr-only"
          />
          {(!bgColor || isPreset) && <Palette className="w-3 h-3" />}
        </label>
      </div>

      <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
        <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
          <span>Deckkraft (Transparenz)</span>
          <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
            {bgOpacity === 0 ? '0% · Transparent' : `${bgOpacity}%`}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          aria-label="Hintergrund-Deckkraft"
          value={bgOpacity}
          onChange={(e) => onChangeOpacity(Number(e.target.value))}
          className="w-full accent-[#6B21A8] cursor-pointer"
        />
        <div className="grid grid-cols-5 gap-1">
          {[0, 25, 50, 75, 100].map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => onChangeOpacity(pct)}
              className={`h-6 rounded text-[10px] font-mono tabular-nums transition-colors cursor-pointer ${
                bgOpacity === pct
                  ? 'bg-[#6B21A8] text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {pct}%
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

type WindowLayerAction = 'front' | 'forward' | 'backward' | 'back';

interface WindowLayerPopoverProps {
  rank: number;
  total: number;
  onReorder: (action: WindowLayerAction) => void;
  onClose: () => void;
}

function WindowLayerPopover({
  rank,
  total,
  onReorder,
  onClose,
}: WindowLayerPopoverProps) {
  const isTop = rank >= total;
  const isBottom = rank <= 1;

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute top-1 right-1 z-50 w-56 rounded-xl bg-white dark:bg-[#161922] border border-slate-200 dark:border-slate-700 shadow-lg p-2.5 space-y-1.5 text-slate-800 dark:text-slate-100"
    >
      <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-1.5 text-xs">
          <span className="font-semibold">Anordnung</span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
          <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
            Ebene {rank}/{total}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Schließen"
          className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="space-y-0.5">
        <button
          type="button"
          disabled={isTop}
          onClick={() => onReorder('front')}
          className="w-full h-8 px-2 rounded-lg text-xs flex items-center gap-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
        >
          <ArrowUpToLine className="w-3.5 h-3.5 text-[#6B21A8] dark:text-purple-400 shrink-0" />
          <span>Ganz nach vorne</span>
        </button>
        <button
          type="button"
          disabled={isTop}
          onClick={() => onReorder('forward')}
          className="w-full h-8 px-2 rounded-lg text-xs flex items-center gap-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
        >
          <ArrowUp className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0" />
          <span>Eine Ebene nach vorne</span>
        </button>
        <button
          type="button"
          disabled={isBottom}
          onClick={() => onReorder('backward')}
          className="w-full h-8 px-2 rounded-lg text-xs flex items-center gap-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
        >
          <ArrowDown className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0" />
          <span>Eine Ebene nach hinten</span>
        </button>
        <button
          type="button"
          disabled={isBottom}
          onClick={() => onReorder('back')}
          className="w-full h-8 px-2 rounded-lg text-xs flex items-center gap-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
        >
          <ArrowDownToLine className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0" />
          <span>Ganz nach hinten</span>
        </button>
      </div>
    </div>
  );
}

function normalizeRotationDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let d = ((deg % 360) + 360) % 360;
  if (d > 180) d -= 360;
  let rounded = Math.round(d * 10) / 10;
  if (rounded <= -180) rounded = 180;
  if (rounded === 0) rounded = 0;
  return rounded;
}

function snapInteractiveRotation(rawDeg: number, shiftKey: boolean, altKey: boolean): number {
  if (shiftKey) {
    return normalizeRotationDeg(Math.round(rawDeg / 15) * 15);
  }
  const rounded = normalizeRotationDeg(Math.round(rawDeg));
  if (!altKey) {
    for (const target of [0, 90, -90, 180, -180]) {
      if (Math.abs(rounded - target) <= 3) {
        return target === -180 ? 180 : target;
      }
    }
  }
  return rounded;
}

function formatRotationDeg(deg: number): string {
  const n = normalizeRotationDeg(deg);
  return `${Number.isInteger(n) ? n : n.toFixed(1)}°`;
}

function FloatingRotateHandle({
  visible,
  rotation,
  isRotating,
  attachedInsideChromeBelow = false,
  onRotateStart,
  onReset,
}: {
  visible: boolean;
  rotation: number;
  isRotating: boolean;
  attachedInsideChromeBelow?: boolean;
  onRotateStart: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onReset: () => void;
}) {
  const handleBody = (
    <div className="relative flex flex-col items-center">
      <span
        className={`w-px h-2 transition-colors ${
          isRotating
            ? 'bg-[#6B21A8] dark:bg-purple-400'
            : 'bg-slate-400/75 dark:bg-slate-500/80'
        }`}
      />
      <button
        type="button"
        onPointerDown={onRotateStart}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onReset();
        }}
        title="Frei drehen (Ziehen · Shift = 15°-Schritte · Doppelklick = 0°)"
        aria-label="Feld frei drehen"
        className={`w-7 h-7 rounded-full bg-white/95 dark:bg-[#161922]/95 backdrop-blur-xs border shadow-md flex items-center justify-center touch-none transition-colors ${
          isRotating
            ? 'cursor-grabbing border-[#6B21A8] dark:border-purple-400 text-[#6B21A8] dark:text-purple-300 ring-2 ring-purple-500/25'
            : 'cursor-grab border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-200 hover:border-[#6B21A8] dark:hover:border-purple-400 hover:text-[#6B21A8] dark:hover:text-purple-300'
        }`}
      >
        <RotateCw className="w-3.5 h-3.5" />
      </button>
      {isRotating && (
        <span
          className="absolute left-full ml-2 top-1/2 -translate-y-1/2 px-2 py-0.5 rounded-md bg-slate-900/92 dark:bg-white/95 text-white dark:text-slate-900 text-[11px] font-mono tabular-nums shadow-sm whitespace-nowrap pointer-events-none"
          style={{ transform: `rotate(${-rotation}deg)` }}
        >
          {formatRotationDeg(rotation)}
        </span>
      )}
    </div>
  );

  if (attachedInsideChromeBelow) {
    return (
      <div className="flex justify-center pt-0.5" onPointerDown={(e) => e.stopPropagation()}>
        {handleBody}
      </div>
    );
  }

  return (
    <div
      className={`absolute top-full left-1/2 -translate-x-1/2 pt-1 z-30 flex flex-col items-center transition-opacity duration-150 ${
        visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {handleBody}
    </div>
  );
}

// =========================================================
// DRAGGABLE TEXT / MARKDOWN / CHECKLIST / CODE CONTAINER
// =========================================================

interface DraggableTextBlockProps {
  block: TextBlock;
  zoom: number;
  interactive: boolean;
  selected: boolean;
  canEdit: boolean;
  darkMode: boolean;
  layerRank: number;
  layerTotal: number;
  autoLocateMap?: boolean;
  onAutoLocateMapHandled?: () => void;
  onSelect: () => void;
  onReorder: (action: WindowLayerAction) => void;
  onChange: (block: Omit<TextBlock, 'updatedAt'>) => void;
  onDelete: () => void;
}

function DraggableTextBlock({
  block,
  zoom,
  interactive,
  selected,
  canEdit,
  darkMode,
  layerRank,
  layerTotal,
  autoLocateMap,
  onAutoLocateMapHandled,
  onSelect,
  onReorder,
  onChange,
  onDelete,
}: DraggableTextBlockProps) {
  const defaultOpacity = block.blockType === 'code' ? 100 : 90;
  const [content, setContent] = useState(block.content);
  const [pos, setPos] = useState({ x: block.x, y: block.y, width: block.width });
  const [rotation, setRotation] = useState<number>(() => normalizeRotationDeg(block.rotation ?? 0));
  const [appearance, setAppearance] = useState<{ bgColor: string | null; bgOpacity: number }>({
    bgColor: block.bgColor ?? null,
    bgOpacity: block.bgOpacity ?? defaultOpacity,
  });
  const [locked, setLocked] = useState(Boolean(block.locked));
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [layerOpen, setLayerOpen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isDraggingOrResizing, setIsDraggingOrResizing] = useState(false);
  const [isRotating, setIsRotating] = useState(false);
  const [mapControlsActive, setMapControlsActive] = useState(false);
  const [textColorOpen, setTextColorOpen] = useState(false);
  const [mdMode, setMdMode] = useState<'edit' | 'preview'>(() =>
    block.blockType === 'markdown' && block.content.trim().length > 0 ? 'preview' : 'edit'
  );
  const [formatState, setFormatState] = useState({
    bold: false,
    italic: false,
    underline: false,
    strikeThrough: false,
    fontSize: 15,
    fontFamily: TEXT_FONTS[0].css as string,
    color: darkMode ? '#F1F5F9' : '#111827',
  });

  const isFocusedRef = useRef(false);
  const blockRootRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const mdTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mdPreviewRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!interactive) {
      isFocusedRef.current = false;
      setIsHovered(false);
      setIsFocused(false);
      setAppearanceOpen(false);
      setLayerOpen(false);
      setTextColorOpen(false);
      setMapControlsActive(false);
    }
  }, [interactive]);

  useEffect(() => {
    if (!isFocused && !appearanceOpen && !layerOpen && !textColorOpen) return;
    const onOutsidePointerDown = (e: PointerEvent) => {
      if (blockRootRef.current && !blockRootRef.current.contains(e.target as Node | null)) {
        isFocusedRef.current = false;
        setIsFocused(false);
        setAppearanceOpen(false);
        setLayerOpen(false);
        setTextColorOpen(false);
      }
    };
    window.addEventListener('pointerdown', onOutsidePointerDown, true);
    return () => window.removeEventListener('pointerdown', onOutsidePointerDown, true);
  }, [isFocused, appearanceOpen, layerOpen, textColorOpen]);

  useEffect(() => {
    if (!isFocusedRef.current) {
      setContent(block.content);
      if (block.blockType === 'note' && editorRef.current) {
        const nextHtml = toInitialEditorHtml(block.content);
        if (editorRef.current.innerHTML !== nextHtml) {
          editorRef.current.innerHTML = nextHtml;
        }
      }
    }
    setPos({ x: block.x, y: block.y, width: block.width });
    setRotation(normalizeRotationDeg(block.rotation ?? 0));
    setAppearance({
      bgColor: block.bgColor ?? null,
      bgOpacity: block.bgOpacity ?? (block.blockType === 'code' ? 100 : 90),
    });
    setLocked(Boolean(block.locked));
  }, [
    block.blockType,
    block.content,
    block.x,
    block.y,
    block.width,
    block.rotation,
    block.bgColor,
    block.bgOpacity,
    block.locked,
  ]);

  // Initial mount sync for rich note editor
  useEffect(() => {
    if (block.blockType === 'note' && editorRef.current) {
      editorRef.current.innerHTML = toInitialEditorHtml(block.content);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block.id, block.blockType]);

  // Sync XSS-safe rendered Markdown preview whenever content or preview mode updates
  const showMdPreview = block.blockType === 'markdown' && (mdMode === 'preview' || !canEdit || !interactive);
  useEffect(() => {
    if (!showMdPreview || !mdPreviewRef.current) return;
    mdPreviewRef.current.innerHTML = renderSafeMarkdown(content);
  }, [showMdPreview, content]);

  const scheduleSave = (
    nextContent: string,
    nextPos = pos,
    nextAppearance = appearance,
    nextLocked = locked,
    nextRotation = rotation
  ) => {
    if (!canEdit) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      onChange({
        id: block.id,
        pageId: block.pageId,
        x: Math.round(nextPos.x),
        y: Math.round(nextPos.y),
        width: Math.round(nextPos.width),
        content: nextContent,
        blockType: block.blockType,
        bgColor: nextAppearance.bgColor,
        bgOpacity: nextAppearance.bgOpacity,
        locked: nextLocked,
        zIndex: block.zIndex ?? 1,
        rotation: nextRotation,
        hidden: Boolean(block.hidden),
      });
    }, 280);
  };

  const commitRichEditorContent = useCallback(
    (nextPos = pos) => {
      if (!editorRef.current || !canEdit) return;
      const rawHtml = editorRef.current.innerHTML;
      const clean = isRichHtmlEmpty(rawHtml) ? '' : sanitizeRichTextHtml(rawHtml);
      setContent(clean);
      scheduleSave(clean, nextPos);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, pos, appearance, locked, rotation, block.zIndex, block.hidden]
  );

  const captureSelection = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    savedRangeRef.current = range.cloneRange();

    let detectedSize = 15;
    let detectedFont: string = TEXT_FONTS[0].css;
    let detectedColor: string | null = null;
    const anchorEl =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement;
    if (anchorEl && editor.contains(anchorEl)) {
      const cs = window.getComputedStyle(anchorEl);
      const parsedPx = Math.round(parseFloat(cs.fontSize) || 15);
      detectedSize = TEXT_SIZES.reduce((prev, curr) =>
        Math.abs(curr - parsedPx) < Math.abs(prev - parsedPx) ? curr : prev
      );
      const ff = cs.fontFamily.toLowerCase();
      const matchedFont = TEXT_FONTS.find(
        (f) =>
          (f.id === 'serif' && (ff.includes('georgia') || ff.includes('times') || ff.includes('serif'))) ||
          (f.id === 'mono' && (ff.includes('jetbrains') || ff.includes('mono'))) ||
          (f.id === 'display' && ff.includes('jakarta')) ||
          (f.id === 'hand' && (ff.includes('trebuchet') || ff.includes('cursive')))
      );
      if (matchedFont) detectedFont = matchedFont.css;
      const rgbMatch = cs.color.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/);
      if (rgbMatch) {
        const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
        detectedColor = `#${toHex(Number(rgbMatch[1]))}${toHex(Number(rgbMatch[2]))}${toHex(Number(rgbMatch[3]))}`.toUpperCase();
      }
    }

    setFormatState((prev) => ({
      ...prev,
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
      strikeThrough: document.queryCommandState('strikeThrough'),
      fontSize: detectedSize,
      fontFamily: detectedFont,
      color: detectedColor ?? prev.color,
    }));
  }, []);

  // Keep savedRangeRef synced on touchscreens, double-clicks, and Ctrl+A via selectionchange
  useEffect(() => {
    if (block.blockType !== 'note' || (!selected && !isFocused)) return;
    const onSelectionChange = () => {
      captureSelection();
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [block.blockType, selected, isFocused, captureSelection]);

  const restoreSelection = (focusEditor = true): Selection | null => {
    const editor = editorRef.current;
    if (!editor) return null;
    if (focusEditor) {
      editor.focus();
    }
    const sel = window.getSelection();
    if (!sel) return null;
    if (savedRangeRef.current && editor.contains(savedRangeRef.current.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    } else if (sel.rangeCount === 0 || !editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      const r = document.createRange();
      r.selectNodeContents(editor);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    return sel;
  };

  const execRichCommand = (command: string, value?: string) => {
    if (!canEdit || !editorRef.current) return;
    restoreSelection();
    document.execCommand(command, false, value);
    // Normalize any legacy <font> elements produced by browsers
    const fonts = editorRef.current.querySelectorAll('font');
    fonts.forEach((f) => {
      const span = document.createElement('span');
      const face = f.getAttribute('face');
      const col = f.getAttribute('color');
      if (face) span.style.fontFamily = face;
      if (col) span.style.color = col;
      while (f.firstChild) span.appendChild(f.firstChild);
      f.replaceWith(span);
    });
    captureSelection();
    commitRichEditorContent();
  };

  const applyInlineSpanStyle = (
    prop: 'fontSize' | 'fontFamily' | 'color',
    value: string,
    options?: { focusEditor?: boolean }
  ) => {
    const editor = editorRef.current;
    if (!canEdit || !editor) return;
    const shouldFocus = options?.focusEditor !== false;
    const sel = restoreSelection(shouldFocus);
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);

    const clearConflictingStyle = (root: ParentNode) => {
      root.querySelectorAll('*').forEach((child) => {
        const el = child as HTMLElement;
        if (el.style) {
          el.style[prop] = '';
        }
        if (prop === 'color' && el.hasAttribute('color')) {
          el.removeAttribute('color');
        }
      });
    };

    if (range.collapsed) {
      // Reuse current empty/ZWSP typing span if caret is already inside one
      const startEl =
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as HTMLElement)
          : range.startContainer.parentElement;
      if (
        startEl &&
        startEl !== editor &&
        startEl.tagName === 'SPAN' &&
        (startEl.textContent === '\u200B' || startEl.textContent === '')
      ) {
        startEl.style[prop] = value;
      } else {
        // Insert a styled typing span at caret so newly typed text immediately uses the selected style
        const span = document.createElement('span');
        if (value) {
          span.style[prop] = value;
        }
        const zwsp = document.createTextNode('\u200B');
        span.appendChild(zwsp);
        if (!value && prop === 'color') {
          // Step outside any enclosing colored span when resetting to default text color
          let coloredAncestor: HTMLElement | null = startEl;
          while (coloredAncestor && coloredAncestor !== editor) {
            if (coloredAncestor.style?.color) break;
            coloredAncestor = coloredAncestor.parentElement;
          }
          if (coloredAncestor && coloredAncestor !== editor && coloredAncestor.parentNode) {
            const afterRange = document.createRange();
            afterRange.setStartAfter(coloredAncestor);
            afterRange.collapse(true);
            afterRange.insertNode(span);
          } else {
            range.insertNode(span);
          }
        } else {
          range.insertNode(span);
        }
        const nextRange = document.createRange();
        nextRange.setStart(zwsp, 1);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        savedRangeRef.current = nextRange.cloneRange();
      }
    } else {
      let replacedSpans: HTMLSpanElement[] = [];

      if (shouldFocus) {
        try {
          document.execCommand('styleWithCSS', false, 'false');
        } catch {
          // Ignore browsers that disallow styleWithCSS
        }
        document.execCommand('fontSize', false, '7');
        const markers = editor.querySelectorAll('font[size="7"]');
        markers.forEach((marker) => {
          const span = document.createElement('span');
          if (value) {
            span.style[prop] = value;
          }
          while (marker.firstChild) span.appendChild(marker.firstChild);
          clearConflictingStyle(span);
          marker.replaceWith(span);
          replacedSpans.push(span);
        });
      }

      // Direct Range fallback (also handles live updates while native color dialog holds focus)
      if (replacedSpans.length === 0) {
        try {
          const fragment = range.extractContents();
          clearConflictingStyle(fragment);
          const span = document.createElement('span');
          if (value) {
            span.style[prop] = value;
          }
          span.appendChild(fragment);
          range.insertNode(span);
          replacedSpans = [span];
        } catch {
          // Ignore invalid range extractions
        }
      }

      // When resetting color on a selection inside a colored ancestor, clear that ancestor if it matches
      if (!value && prop === 'color' && replacedSpans.length > 0) {
        for (const sp of replacedSpans) {
          let ancestor = sp.parentElement;
          while (ancestor && ancestor !== editor) {
            if (ancestor.style?.color) {
              ancestor.style.color = '';
            }
            ancestor = ancestor.parentElement;
          }
        }
      }

      if (replacedSpans.length > 0) {
        const nextRange = document.createRange();
        nextRange.setStartBefore(replacedSpans[0]);
        nextRange.setEndAfter(replacedSpans[replacedSpans.length - 1]);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        savedRangeRef.current = nextRange.cloneRange();
      }
    }

    if (prop === 'fontSize') {
      setFormatState((prev) => ({ ...prev, fontSize: parseInt(value, 10) || prev.fontSize }));
    } else if (prop === 'fontFamily') {
      setFormatState((prev) => ({ ...prev, fontFamily: value }));
    } else if (prop === 'color') {
      setFormatState((prev) => ({
        ...prev,
        color: value || (darkMode ? '#F1F5F9' : '#111827'),
      }));
    }
    commitRichEditorContent();
  };

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEdit || locked) return;
    e.stopPropagation();
    e.preventDefault();
    onSelect();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = pos.x;
    const origY = pos.y;
    let moved = false;

    const onMove = (me: PointerEvent) => {
      if (me.pointerId !== pointerId) return;
      if (!moved && Math.hypot(me.clientX - startX, me.clientY - startY) < 3) {
        return;
      }
      if (!moved) {
        moved = true;
        setIsDraggingOrResizing(true);
      }
      setPos((p) => ({
        ...p,
        x: Math.max(8, origX + (me.clientX - startX) / zoom),
        y: Math.max(8, origY + (me.clientY - startY) / zoom),
      }));
    };
    const onUp = (me: PointerEvent) => {
      if (me.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setIsDraggingOrResizing(false);
      if (!moved) return;
      const finalPos = {
        ...pos,
        x: Math.max(8, Math.round(origX + (me.clientX - startX) / zoom)),
        y: Math.max(8, Math.round(origY + (me.clientY - startY) / zoom)),
      };
      setPos(finalPos);
      const currentContent =
        block.blockType === 'note' && editorRef.current
          ? isRichHtmlEmpty(editorRef.current.innerHTML)
            ? ''
            : sanitizeRichTextHtml(editorRef.current.innerHTML)
          : content;
      onChange({
        id: block.id,
        pageId: block.pageId,
        x: finalPos.x,
        y: finalPos.y,
        width: finalPos.width,
        content: currentContent,
        blockType: block.blockType,
        bgColor: appearance.bgColor,
        bgOpacity: appearance.bgOpacity,
        locked,
        zIndex: block.zIndex ?? 1,
        rotation,
        hidden: Boolean(block.hidden),
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleWidthResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEdit || locked) return;
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const origWidth = pos.width;
    const rad = (rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    setIsDraggingOrResizing(true);

    const calcWidth = (clientX: number, clientY: number) => {
      const worldDx = (clientX - startX) / zoom;
      const worldDy = (clientY - startY) / zoom;
      const localDx = worldDx * cos + worldDy * sin;
      return Math.max(220, Math.min(960, origWidth + localDx));
    };

    const onMove = (me: PointerEvent) => {
      setPos((p) => ({
        ...p,
        width: calcWidth(me.clientX, me.clientY),
      }));
    };
    const onUp = (me: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setIsDraggingOrResizing(false);
      const finalWidth = Math.round(calcWidth(me.clientX, me.clientY));
      const finalPos = { ...pos, width: finalWidth };
      setPos(finalPos);
      const currentContent =
        block.blockType === 'note' && editorRef.current
          ? isRichHtmlEmpty(editorRef.current.innerHTML)
            ? ''
            : sanitizeRichTextHtml(editorRef.current.innerHTML)
          : content;
      onChange({
        id: block.id,
        pageId: block.pageId,
        x: finalPos.x,
        y: finalPos.y,
        width: finalPos.width,
        content: currentContent,
        blockType: block.blockType,
        bgColor: appearance.bgColor,
        bgOpacity: appearance.bgOpacity,
        locked,
        zIndex: block.zIndex ?? 1,
        rotation,
        hidden: Boolean(block.hidden),
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const commitRotationValue = (nextRotation: number) => {
    const cleanRotation = normalizeRotationDeg(nextRotation);
    setRotation(cleanRotation);
    const currentContent =
      block.blockType === 'note' && editorRef.current
        ? isRichHtmlEmpty(editorRef.current.innerHTML)
          ? ''
          : sanitizeRichTextHtml(editorRef.current.innerHTML)
        : content;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    onChange({
      id: block.id,
      pageId: block.pageId,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      width: Math.round(pos.width),
      content: currentContent,
      blockType: block.blockType,
      bgColor: appearance.bgColor,
      bgOpacity: appearance.bgOpacity,
      locked,
      zIndex: block.zIndex ?? 1,
      rotation: cleanRotation,
      hidden: Boolean(block.hidden),
    });
  };

  const handleRotateStart = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!canEdit || locked || !blockRootRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    onSelect();
    const rect = blockRootRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const startAngle = Math.atan2(e.clientY - cy, e.clientX - cx) * (180 / Math.PI);
    const origRotation = rotation;
    let latestRotation = origRotation;
    setIsDraggingOrResizing(true);
    setIsRotating(true);

    const onMove = (me: PointerEvent) => {
      const currentAngle = Math.atan2(me.clientY - cy, me.clientX - cx) * (180 / Math.PI);
      latestRotation = snapInteractiveRotation(
        origRotation + (currentAngle - startAngle),
        me.shiftKey,
        me.altKey
      );
      setRotation(latestRotation);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setIsDraggingOrResizing(false);
      setIsRotating(false);
      if (latestRotation !== origRotation) {
        commitRotationValue(latestRotation);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const toggleChecklistLine = (lineIdx: number) => {
    if (!canEdit) return;
    const lines = content.split('\n');
    const line = lines[lineIdx] || '';
    if (line.startsWith('[x] ') || line.startsWith('[X] ')) {
      lines[lineIdx] = `[ ] ${line.slice(4)}`;
    } else if (line.startsWith('[ ] ')) {
      lines[lineIdx] = `[x] ${line.slice(4)}`;
    } else {
      lines[lineIdx] = `[x] ${line}`;
    }
    const next = lines.join('\n');
    setContent(next);
    onChange({
      id: block.id,
      pageId: block.pageId,
      x: pos.x,
      y: pos.y,
      width: pos.width,
      content: next,
      blockType: block.blockType,
      bgColor: appearance.bgColor,
      bgOpacity: appearance.bgOpacity,
      locked,
      zIndex: block.zIndex ?? 1,
      rotation,
      hidden: Boolean(block.hidden),
    });
  };

  const toggleMarkdownTaskLine = (lineIdx: number) => {
    if (!canEdit) return;
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const line = lines[lineIdx];
    if (typeof line !== 'string') return;
    const updated = line.replace(/^(\s*[-*+]\s+)\[([ xX])\]/, (_m, prefix: string, mark: string) =>
      `${prefix}[${mark.toLowerCase() === 'x' ? ' ' : 'x'}]`
    );
    if (updated === line) return;
    lines[lineIdx] = updated;
    const next = lines.join('\n');
    setContent(next);
    onChange({
      id: block.id,
      pageId: block.pageId,
      x: pos.x,
      y: pos.y,
      width: pos.width,
      content: next,
      blockType: block.blockType,
      bgColor: appearance.bgColor,
      bgOpacity: appearance.bgOpacity,
      locked,
      zIndex: block.zIndex ?? 1,
      rotation,
      hidden: Boolean(block.hidden),
    });
  };

  const insertMarkdownSyntax = (before: string, after = '', placeholder = '') => {
    if (!canEdit) return;
    const ta = mdTextareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? content.length;
    const end = ta.selectionEnd ?? content.length;
    const selected = content.slice(start, end) || placeholder;
    const next = content.slice(0, start) + before + selected + after + content.slice(end);
    setContent(next);
    scheduleSave(next);
    requestAnimationFrame(() => {
      ta.focus();
      const selStart = start + before.length;
      ta.setSelectionRange(selStart, selStart + selected.length);
    });
  };

  const switchNoteToMarkdown = () => {
    if (!canEdit) return;
    const rawHtml = editorRef.current ? editorRef.current.innerHTML : content;
    const converted = htmlToBasicMarkdown(rawHtml);
    setContent(converted);
    setMdMode('edit');
    onChange({
      id: block.id,
      pageId: block.pageId,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      width: Math.round(pos.width),
      content: converted,
      blockType: 'markdown',
      bgColor: appearance.bgColor,
      bgOpacity: appearance.bgOpacity,
      locked,
      zIndex: block.zIndex ?? 1,
      rotation,
      hidden: Boolean(block.hidden),
    });
  };

  const switchMarkdownToNote = () => {
    if (!canEdit) return;
    const convertedHtml = content.trim()
      ? sanitizeRichTextHtml(renderSafeMarkdown(content))
      : '';
    setContent(convertedHtml);
    onChange({
      id: block.id,
      pageId: block.pageId,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      width: Math.round(pos.width),
      content: convertedHtml,
      blockType: 'note',
      bgColor: appearance.bgColor,
      bgOpacity: appearance.bgOpacity,
      locked,
      zIndex: block.zIndex ?? 1,
      rotation,
      hidden: Boolean(block.hidden),
    });
  };

  const applyAppearanceChange = (
    next: { bgColor: string | null; bgOpacity: number },
    immediate = false
  ) => {
    setAppearance(next);
    const currentContent =
      block.blockType === 'note' && editorRef.current
        ? isRichHtmlEmpty(editorRef.current.innerHTML)
          ? ''
          : sanitizeRichTextHtml(editorRef.current.innerHTML)
        : content;
    if (immediate) {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      onChange({
        id: block.id,
        pageId: block.pageId,
        x: Math.round(pos.x),
        y: Math.round(pos.y),
        width: Math.round(pos.width),
        content: currentContent,
        blockType: block.blockType,
        bgColor: next.bgColor,
        bgOpacity: next.bgOpacity,
        locked,
        zIndex: block.zIndex ?? 1,
        rotation,
        hidden: Boolean(block.hidden),
      });
    } else {
      scheduleSave(currentContent, pos, next, locked, rotation);
    }
  };

  const toggleLocked = () => {
    if (!canEdit) return;
    const nextLocked = !locked;
    setLocked(nextLocked);
    const currentContent =
      block.blockType === 'note' && editorRef.current
        ? isRichHtmlEmpty(editorRef.current.innerHTML)
          ? ''
          : sanitizeRichTextHtml(editorRef.current.innerHTML)
        : content;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    onChange({
      id: block.id,
      pageId: block.pageId,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      width: Math.round(pos.width),
      content: currentContent,
      blockType: block.blockType,
      bgColor: appearance.bgColor,
      bgOpacity: appearance.bgOpacity,
      locked: nextLocked,
      zIndex: block.zIndex ?? 1,
      rotation,
      hidden: Boolean(block.hidden),
    });
  };

  const lineCount = Math.max(3, content.split('\n').length + 1);
  const defaultBaseHex =
    block.blockType === 'code' ? '#0F172A' : darkMode ? '#161922' : '#FFFFFF';
  const effectiveHex = appearance.bgColor || defaultBaseHex;
  const hasExplicitBg =
    Boolean(appearance.bgColor) ||
    block.blockType === 'code' ||
    appearance.bgOpacity !== defaultOpacity;
  const surfaceBg = hasExplicitBg ? hexToRgba(effectiveHex, appearance.bgOpacity) : 'transparent';
  const hasOpaqueCustomBg = Boolean(appearance.bgColor) && appearance.bgOpacity >= 40;
  const textToneClass = hasOpaqueCustomBg
    ? isDarkHex(appearance.bgColor!)
      ? 'text-slate-100'
      : 'text-slate-900'
    : block.blockType === 'code'
      ? 'text-slate-100'
      : 'text-slate-800 dark:text-slate-100';

  const isActive =
    interactive &&
    (selected ||
      isFocused ||
      appearanceOpen ||
      layerOpen ||
      textColorOpen ||
      isDraggingOrResizing ||
      isRotating ||
      mapControlsActive);
  const showChrome = interactive && (isHovered || isActive);
  const showFormattingBar =
    interactive &&
    canEdit &&
    (selected || isFocused) &&
    (block.blockType === 'note' || (block.blockType === 'markdown' && mdMode === 'edit'));
  const chromeBelow = pos.y < (textColorOpen ? 132 : showFormattingBar ? 92 : 44);
  const frameClass = !showChrome
    ? 'border-transparent shadow-none'
    : isActive
      ? 'border-[#6B21A8]/60 dark:border-purple-400/70 shadow-sm'
      : 'border-slate-300/90 dark:border-slate-600/90';
  const computedZ =
    appearanceOpen || layerOpen
      ? 9999
      : isActive
        ? 5000 + (block.zIndex ?? 1)
        : isHovered && interactive
          ? 4000 + (block.zIndex ?? 1)
          : (block.zIndex ?? 1);

  return (
    <div
      ref={blockRootRef}
      className={`absolute group rounded-xl transition-colors border ${
        interactive ? 'pointer-events-auto' : 'pointer-events-none'
      } ${textToneClass} ${frameClass}`}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        width: `${pos.width}px`,
        backgroundColor: surfaceBg,
        zIndex: computedZ,
        transform: rotation !== 0 ? `rotate(${rotation}deg)` : undefined,
        transformOrigin: 'center center',
      }}
      onPointerEnter={() => {
        if (interactive) setIsHovered(true);
      }}
      onPointerLeave={() => {
        setIsHovered(false);
      }}
      onPointerDown={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        onSelect();
      }}
      onClick={(e) => e.stopPropagation()}
      onFocusCapture={() => {
        if (!interactive) return;
        isFocusedRef.current = true;
        setIsFocused(true);
        onSelect();
      }}
      onBlurCapture={(e) => {
        const target = e.target as HTMLElement | null;
        const isNativeControl =
          target?.tagName === 'SELECT' ||
          (target?.tagName === 'INPUT' &&
            ((target as HTMLInputElement).type === 'color' ||
              (target as HTMLInputElement).type === 'range'));
        if (isNativeControl) return;
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          isFocusedRef.current = false;
          setIsFocused(false);
        }
      }}
    >
      {/* Floating Drag & Formatting Chrome (zero layout shift; shown only on hover or selection in select mode) */}
      {interactive && canEdit && (
        <div
          className={`absolute left-0 right-0 z-30 transition-opacity duration-150 ${
            chromeBelow ? 'top-full pt-1' : 'bottom-full pb-1'
          } ${showChrome ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
        >
          <div className="rounded-lg bg-white/95 dark:bg-[#161922]/95 backdrop-blur-xs border border-slate-200 dark:border-slate-700 shadow-md overflow-hidden text-slate-800 dark:text-slate-100">
            <div
              onPointerDown={locked ? undefined : handleDragStart}
              className={`h-8 md:h-7 px-2 flex items-center justify-between gap-2 touch-none ${
                locked ? 'cursor-default' : 'cursor-move'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {locked ? (
                  <span
                    className="flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 shrink-0"
                    title="Position ist fixiert"
                  >
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>Fixiert</span>
                  </span>
                ) : (
                  <GripHorizontal className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                {block.blockType === 'map' && (
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                    OpenStreetMap
                  </span>
                )}
                {block.blockType === 'markdown' && (
                  <div
                    className="flex items-center gap-1"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => setMdMode('edit')}
                      className={`h-5 px-1.5 rounded text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                        mdMode === 'edit'
                          ? 'bg-[#6B21A8] text-white'
                          : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Bearbeiten</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMdMode('preview')}
                      className={`h-5 px-1.5 rounded text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                        mdMode === 'preview'
                          ? 'bg-[#6B21A8] text-white'
                          : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                      <span>Vorschau</span>
                    </button>
                    <button
                      type="button"
                      onClick={switchMarkdownToNote}
                      title="In Rich-Text-Block umwandeln"
                      className="h-5 px-1.5 rounded text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Rich Text
                    </button>
                  </div>
                )}
              </div>
              <div
                className="flex items-center gap-1 shrink-0"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {rotation !== 0 && (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={(e) => {
                      e.stopPropagation();
                      commitRotationValue(0);
                    }}
                    title="Drehung auf 0° zurücksetzen"
                    aria-label="Drehung auf 0 Grad zurücksetzen"
                    className="h-5 px-1.5 rounded text-[10px] font-mono tabular-nums flex items-center gap-1 text-[#6B21A8] dark:text-purple-300 bg-purple-500/10 hover:bg-purple-500/20 disabled:opacity-50 disabled:cursor-default cursor-pointer"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    <span>{formatRotationDeg(rotation)}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleLocked();
                  }}
                  title={locked ? 'Fixierung aufheben' : 'Textfeld fixieren (nicht verschiebbar)'}
                  aria-label={locked ? 'Fixierung aufheben' : 'Textfeld fixieren'}
                  className={`p-0.5 rounded transition-colors cursor-pointer ${
                    locked
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  {locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAppearanceOpen(false);
                    setLayerOpen((v) => !v);
                  }}
                  title="Anordnung ändern (Ebenen)"
                  aria-label="Anordnung ändern"
                  className={`p-0.5 rounded transition-colors cursor-pointer ${
                    layerOpen
                      ? 'text-[#6B21A8] dark:text-purple-400'
                      : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLayerOpen(false);
                    setAppearanceOpen((v) => !v);
                  }}
                  title="Hintergrundfarbe & Transparenz"
                  aria-label="Hintergrundfarbe und Transparenz"
                  className={`p-0.5 rounded transition-colors cursor-pointer ${
                    appearanceOpen || appearance.bgColor || appearance.bgOpacity !== defaultOpacity
                      ? 'text-[#6B21A8] dark:text-purple-400'
                      : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  <Palette className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete();
                  }}
                  title="Block entfernen"
                  className="text-slate-400 hover:text-red-500 p-0.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Contextual Rich-Text Formatting Toolbar for Note Blocks */}
            {block.blockType === 'note' && (selected || isFocused) && (
              <div
                className="px-2 py-1.5 border-t border-slate-200/80 dark:border-slate-700/80 bg-[#F8F9FB] dark:bg-[#151821] flex flex-wrap items-center gap-1"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {/* Font Family */}
                <select
                  aria-label="Schriftart"
                  title="Schriftart"
                  value={formatState.fontFamily}
                  onChange={(e) => applyInlineSpanStyle('fontFamily', e.target.value)}
                  className="h-7 px-1.5 rounded-md bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer max-w-[116px]"
                >
                  {TEXT_FONTS.map((f) => (
                    <option key={f.id} value={f.css}>
                      {f.label}
                    </option>
                  ))}
                </select>

                {/* Font Size */}
                <select
                  aria-label="Textgröße"
                  title="Textgröße"
                  value={formatState.fontSize}
                  onChange={(e) => applyInlineSpanStyle('fontSize', `${e.target.value}px`)}
                  className="h-7 px-1.5 rounded-md bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-700 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                >
                  {TEXT_SIZES.map((sz) => (
                    <option key={sz} value={sz}>
                      {sz}px
                    </option>
                  ))}
                </select>

                <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />

                {/* Bold, Italic, Underline, Strikethrough */}
                {(
                  [
                    { cmd: 'bold', icon: Bold, label: 'Fett (Strg+B)', active: formatState.bold },
                    { cmd: 'italic', icon: Italic, label: 'Kursiv (Strg+I)', active: formatState.italic },
                    {
                      cmd: 'underline',
                      icon: Underline,
                      label: 'Unterstrichen (Strg+U)',
                      active: formatState.underline,
                    },
                    {
                      cmd: 'strikeThrough',
                      icon: Strikethrough,
                      label: 'Durchgestrichen',
                      active: formatState.strikeThrough,
                    },
                  ] as const
                ).map((btn) => {
                  const Icon = btn.icon;
                  return (
                    <button
                      key={btn.cmd}
                      type="button"
                      title={btn.label}
                      aria-label={btn.label}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        execRichCommand(btn.cmd);
                      }}
                      className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                        btn.active
                          ? 'bg-[#6B21A8] text-white'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}

                <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />

                {/* Text Color Picker Toggle */}
                <button
                  type="button"
                  title="Schriftfarbe wählen"
                  aria-label="Schriftfarbe wählen"
                  aria-expanded={textColorOpen}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    captureSelection();
                    setTextColorOpen((open) => !open);
                  }}
                  className={`h-7 px-1.5 rounded-md flex items-center gap-1 transition-colors cursor-pointer ${
                    textColorOpen
                      ? 'bg-purple-100 dark:bg-purple-950/70 text-[#6B21A8] dark:text-purple-300 ring-1 ring-[#6B21A8]/40'
                      : 'hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <span className="flex flex-col items-center justify-center">
                    <span className="text-[11px] font-bold leading-none">A</span>
                    <span
                      className="w-3.5 h-1 rounded-xs mt-0.5 border border-black/10 dark:border-white/20"
                      style={{ backgroundColor: formatState.color }}
                    />
                  </span>
                  <ChevronDown className="w-2.5 h-2.5 opacity-65" />
                </button>

                <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />

                {/* Alignment & Lists */}
                {(
                  [
                    { cmd: 'justifyLeft', icon: AlignLeft, label: 'Linksbündig' },
                    { cmd: 'justifyCenter', icon: AlignCenter, label: 'Zentriert' },
                    { cmd: 'justifyRight', icon: AlignRight, label: 'Rechtsbündig' },
                    { cmd: 'insertUnorderedList', icon: List, label: 'Aufzählung' },
                    { cmd: 'insertOrderedList', icon: ListOrdered, label: 'Nummerierte Liste' },
                    { cmd: 'removeFormat', icon: RemoveFormatting, label: 'Formatierung entfernen' },
                  ] as const
                ).map((btn) => {
                  const Icon = btn.icon;
                  return (
                    <button
                      key={btn.cmd}
                      type="button"
                      title={btn.label}
                      aria-label={btn.label}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        execRichCommand(btn.cmd);
                      }}
                      className="w-7 h-7 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}

                <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />

                <button
                  type="button"
                  title="Zu Markdown-Modus wechseln"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setTextColorOpen(false);
                    switchNoteToMarkdown();
                  }}
                  className="h-7 px-1.5 rounded-md text-[11px] font-mono font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>MD</span>
                </button>
              </div>
            )}

            {/* Expandable Rich-Text Font Color Swatch Bar */}
            {block.blockType === 'note' && (selected || isFocused) && textColorOpen && (
              <div
                className="px-2 py-1.5 border-t border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-[#111318] flex flex-wrap items-center gap-1.5"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-0.5">
                  Schriftfarbe:
                </span>
                <button
                  type="button"
                  title="Standardfarbe zurücksetzen"
                  aria-label="Standardfarbe zurücksetzen"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyInlineSpanStyle('color', '');
                  }}
                  className="h-6 px-1.5 rounded-md border border-slate-300 dark:border-slate-600 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Standard
                </button>
                {(
                  [
                    { label: 'Schwarz', value: '#111827' },
                    { label: 'Weiß', value: '#F8FAFC' },
                    { label: 'Grau', value: '#64748B' },
                    { label: 'Rot', value: '#DC2626' },
                    { label: 'Orange', value: '#EA580C' },
                    { label: 'Bernstein', value: '#D97706' },
                    { label: 'Grün', value: '#16A34A' },
                    { label: 'Türkis', value: '#0D9488' },
                    { label: 'Blau', value: '#2563EB' },
                    { label: 'Violett', value: '#6B21A8' },
                    { label: 'Pink', value: '#DB2777' },
                  ] as const
                ).map((swatch) => {
                  const active = formatState.color.toUpperCase() === swatch.value;
                  return (
                    <button
                      key={swatch.value}
                      type="button"
                      title={swatch.label}
                      aria-label={`Schriftfarbe ${swatch.label}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applyInlineSpanStyle('color', swatch.value);
                      }}
                      className={`w-6 h-6 rounded-full border transition-transform hover:scale-110 cursor-pointer ${
                        active
                          ? 'ring-2 ring-[#6B21A8] ring-offset-1 dark:ring-offset-[#111318] border-transparent'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                      style={{ backgroundColor: swatch.value }}
                    />
                  );
                })}

                <label
                  title="Eigene Schriftfarbe wählen"
                  onPointerDown={() => captureSelection()}
                  className="h-6 px-1.5 rounded-md border border-dashed border-slate-400 dark:border-slate-500 text-[10px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer relative"
                >
                  <Palette className="w-3 h-3" />
                  <span>Eigene</span>
                  <input
                    type="color"
                    aria-label="Eigene Schriftfarbe wählen"
                    value={HEX_COLOR_RE.test(formatState.color) ? formatState.color : '#111827'}
                    onInput={(e) =>
                      applyInlineSpanStyle('color', (e.target as HTMLInputElement).value.toUpperCase(), {
                        focusEditor: false,
                      })
                    }
                    onChange={(e) =>
                      applyInlineSpanStyle('color', e.target.value.toUpperCase(), {
                        focusEditor: false,
                      })
                    }
                    className="sr-only"
                  />
                </label>
              </div>
            )}

            {/* Contextual Markdown Syntax Helper Toolbar */}
            {block.blockType === 'markdown' && mdMode === 'edit' && (selected || isFocused) && (
              <div
                className="px-2 py-1.5 border-t border-slate-200/80 dark:border-slate-700/80 bg-[#F8F9FB] dark:bg-[#151821] flex flex-wrap items-center gap-1"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {(
                  [
                    { icon: Heading1, label: 'Überschrift 1', before: '# ', after: '', ph: 'Überschrift' },
                    { icon: Heading2, label: 'Überschrift 2', before: '## ', after: '', ph: 'Untertitel' },
                    { icon: Bold, label: 'Fett', before: '**', after: '**', ph: 'Fett' },
                    { icon: Italic, label: 'Kursiv', before: '*', after: '*', ph: 'Kursiv' },
                    { icon: Strikethrough, label: 'Durchgestrichen', before: '~~', after: '~~', ph: 'Text' },
                    { icon: Code2, label: 'Inline-Code', before: '`', after: '`', ph: 'code' },
                    { icon: List, label: 'Aufzählung', before: '- ', after: '', ph: 'Punkt' },
                    { icon: CheckSquare, label: 'Aufgabe', before: '- [ ] ', after: '', ph: 'Aufgabe' },
                    { icon: Quote, label: 'Zitat', before: '> ', after: '', ph: 'Zitat' },
                    { icon: Link2, label: 'Link', before: '[', after: '](https://)', ph: 'Linktext' },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      title={item.label}
                      aria-label={item.label}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        insertMarkdownSyntax(item.before, item.after, item.ph);
                      }}
                      className="w-7 h-7 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {chromeBelow && !locked && (
            <FloatingRotateHandle
              visible={showChrome}
              rotation={rotation}
              isRotating={isRotating}
              attachedInsideChromeBelow
              onRotateStart={handleRotateStart}
              onReset={() => commitRotationValue(0)}
            />
          )}
        </div>
      )}

      {appearanceOpen && interactive && canEdit && (
        <WindowAppearancePopover
          bgColor={appearance.bgColor}
          bgOpacity={appearance.bgOpacity}
          darkMode={darkMode}
          onChangeColor={(color) =>
            applyAppearanceChange({ ...appearance, bgColor: color }, true)
          }
          onChangeOpacity={(opacity) =>
            applyAppearanceChange({ ...appearance, bgOpacity: opacity }, false)
          }
          onReset={() =>
            applyAppearanceChange({ bgColor: null, bgOpacity: defaultOpacity }, true)
          }
          onClose={() => setAppearanceOpen(false)}
        />
      )}

      {layerOpen && interactive && canEdit && (
        <WindowLayerPopover
          rank={layerRank}
          total={layerTotal}
          onReorder={onReorder}
          onClose={() => setLayerOpen(false)}
        />
      )}

      {block.blockType === 'checklist' ? (
        <div className="p-3 space-y-1.5">
          {content.split('\n').map((line, idx) => {
            const checked = line.startsWith('[x] ') || line.startsWith('[X] ');
            const text = line.replace(/^\[[ xX]\]\s*/, '');
            return (
              <div key={idx} className="flex items-start gap-2.5">
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleChecklistLine(idx)}
                  className={`mt-0.5 w-5 h-5 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                    checked
                      ? 'bg-[#6B21A8] border-[#6B21A8] text-white'
                      : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111318]'
                  }`}
                >
                  {checked && <span className="text-[11px] font-bold">✓</span>}
                </button>
                <input
                  type="text"
                  value={text}
                  readOnly={!canEdit}
                  onChange={(e) => {
                    const lines = content.split('\n');
                    lines[idx] = `${checked ? '[x]' : '[ ]'} ${e.target.value}`;
                    const next = lines.join('\n');
                    setContent(next);
                    scheduleSave(next);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && canEdit) {
                      e.preventDefault();
                      const lines = content.split('\n');
                      lines.splice(idx + 1, 0, '[ ] ');
                      const next = lines.join('\n');
                      setContent(next);
                      scheduleSave(next);
                    }
                  }}
                  className={`flex-1 bg-transparent text-sm focus:outline-none ${
                    checked ? 'line-through opacity-55' : 'text-inherit'
                  }`}
                />
              </div>
            );
          })}
          {interactive && canEdit && showChrome && (
            <button
              type="button"
              onClick={() => {
                const next = `${content}\n[ ] `;
                setContent(next);
                scheduleSave(next);
              }}
              className="text-xs opacity-70 hover:opacity-100 hover:text-[#6B21A8] dark:hover:text-purple-400 pt-1 cursor-pointer"
            >
              + Eintrag hinzufügen
            </button>
          )}
        </div>
      ) : block.blockType === 'code' ? (
        <textarea
          value={content}
          readOnly={!canEdit}
          rows={lineCount}
          onChange={(e) => {
            setContent(e.target.value);
            scheduleSave(e.target.value);
          }}
          placeholder="// Code eingeben…"
          className="w-full p-3 bg-transparent resize-none focus:outline-none leading-relaxed font-mono text-xs text-inherit"
        />
      ) : block.blockType === 'markdown' ? (
        showMdPreview ? (
          <div
            ref={mdPreviewRef}
            onClick={(e) => {
              const target = (e.target as HTMLElement | null)?.closest('[data-md-toggle]') as HTMLElement | null;
              if (target && canEdit) {
                e.stopPropagation();
                const idx = Number(target.getAttribute('data-md-toggle'));
                if (Number.isFinite(idx)) {
                  toggleMarkdownTaskLine(idx);
                }
                return;
              }
              if (!content.trim() && canEdit && interactive) {
                setMdMode('edit');
              }
            }}
            onDoubleClick={() => {
              if (canEdit && interactive) {
                setMdMode('edit');
              }
            }}
            title={canEdit && interactive ? 'Doppelklick zum Bearbeiten' : undefined}
            className={`md-preview w-full min-h-[76px] p-3 text-[15px] text-inherit leading-relaxed break-words ${
              canEdit && interactive ? 'cursor-text' : ''
            }`}
          />
        ) : (
          <textarea
            ref={mdTextareaRef}
            value={content}
            readOnly={!canEdit}
            rows={Math.max(5, lineCount)}
            onChange={(e) => {
              setContent(e.target.value);
              scheduleSave(e.target.value);
            }}
            placeholder={'# Markdown eingeben…\n\n**Fett**, *Kursiv*, `Code`, - Liste, - [ ] Aufgabe'}
            className="w-full min-h-[110px] p-3 bg-transparent resize-none focus:outline-none leading-relaxed font-mono text-[13px] text-inherit placeholder:text-slate-400"
          />
        )
      ) : block.blockType === 'map' ? (
        <OsmMapBlock
          content={content}
          width={pos.width}
          zoom={zoom}
          rotation={rotation}
          canEdit={canEdit}
          interactive={interactive}
          selected={selected}
          locked={locked}
          showControls={showChrome}
          disableIframePointer={isDraggingOrResizing || isRotating}
          autoLocate={autoLocateMap}
          onAutoLocateHandled={onAutoLocateMapHandled}
          onSettingsOpenChange={setMapControlsActive}
          onRequestDragStart={canEdit && !locked ? handleDragStart : undefined}
          onChange={(nextContent, immediate) => {
            setContent(nextContent);
            if (immediate) {
              if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
              onChange({
                id: block.id,
                pageId: block.pageId,
                x: Math.round(pos.x),
                y: Math.round(pos.y),
                width: Math.round(pos.width),
                content: nextContent,
                blockType: 'map',
                bgColor: appearance.bgColor,
                bgOpacity: appearance.bgOpacity,
                locked,
                zIndex: block.zIndex ?? 1,
                rotation,
                hidden: Boolean(block.hidden),
              });
            } else {
              scheduleSave(nextContent);
            }
          }}
        />
      ) : (
        <div
          ref={editorRef}
          contentEditable={canEdit && interactive}
          suppressContentEditableWarning
          data-placeholder="Notiz eingeben…"
          onInput={() => commitRichEditorContent()}
          onKeyUp={captureSelection}
          onMouseUp={captureSelection}
          onSelect={captureSelection}
          onPaste={(e) => {
            if (!canEdit) return;
            // Let file pastes bubble up to the canvas attachment uploader
            if (e.clipboardData.files && e.clipboardData.files.length > 0) return;
            e.preventDefault();
            const html = e.clipboardData.getData('text/html');
            const text = e.clipboardData.getData('text/plain');
            if (html) {
              document.execCommand('insertHTML', false, sanitizeRichTextHtml(html));
            } else if (text) {
              document.execCommand('insertText', false, text);
            }
            commitRichEditorContent();
          }}
          className="rich-note-editor w-full min-h-[76px] p-3 text-[15px] text-inherit leading-relaxed focus:outline-none break-words"
        />
      )}

      {/* Right-Edge Width Resize Handle (visible only on hover/selected in selection mode) */}
      {interactive && canEdit && !locked && (
        <div
          onPointerDown={handleWidthResizeStart}
          title="Breite anpassen"
          className={`absolute top-1 right-0 bottom-1 w-4 md:w-2.5 cursor-ew-resize touch-none transition-opacity flex items-center justify-center ${
            showChrome ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
        >
          <span className="w-0.5 h-8 rounded-full bg-slate-400/80 dark:bg-slate-500/90" />
        </div>
      )}

      {/* Free-Rotation Handle (visible only on hover/selected in selection mode) */}
      {interactive && canEdit && !locked && !chromeBelow && (
        <FloatingRotateHandle
          visible={showChrome}
          rotation={rotation}
          isRotating={isRotating}
          onRotateStart={handleRotateStart}
          onReset={() => commitRotationValue(0)}
        />
      )}
    </div>
  );
}

// =========================================================
// DRAGGABLE & RESIZABLE MEDIA / FILE ATTACHMENT CONTAINER
// =========================================================

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface DraggableAttachmentCardProps {
  attachment: PageAttachment;
  zoom: number;
  interactive: boolean;
  selected: boolean;
  canEdit: boolean;
  darkMode: boolean;
  layerRank: number;
  layerTotal: number;
  onSelect: () => void;
  onReorder: (action: WindowLayerAction) => void;
  onUpdateLayout: (layout: {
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
  }) => void;
  onDelete: () => void;
}

function DraggableAttachmentCard({
  attachment,
  zoom,
  interactive,
  selected,
  canEdit,
  darkMode,
  layerRank,
  layerTotal,
  onSelect,
  onReorder,
  onUpdateLayout,
  onDelete,
}: DraggableAttachmentCardProps) {
  const [box, setBox] = useState({
    x: attachment.x,
    y: attachment.y,
    width: attachment.width,
    height: attachment.height,
  });
  const [rotation, setRotation] = useState<number>(() =>
    normalizeRotationDeg(attachment.rotation ?? 0)
  );
  const [appearance, setAppearance] = useState<{ bgColor: string | null; bgOpacity: number }>({
    bgColor: attachment.bgColor ?? null,
    bgOpacity: attachment.bgOpacity ?? 95,
  });
  const [locked, setLocked] = useState(Boolean(attachment.locked));
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [layerOpen, setLayerOpen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isDraggingOrResizing, setIsDraggingOrResizing] = useState(false);
  const [isRotating, setIsRotating] = useState(false);
  const cardRootRef = useRef<HTMLDivElement | null>(null);
  const appearanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setBox({
      x: attachment.x,
      y: attachment.y,
      width: attachment.width,
      height: attachment.height,
    });
    setRotation(normalizeRotationDeg(attachment.rotation ?? 0));
    setAppearance({
      bgColor: attachment.bgColor ?? null,
      bgOpacity: attachment.bgOpacity ?? 95,
    });
    setLocked(Boolean(attachment.locked));
  }, [
    attachment.x,
    attachment.y,
    attachment.width,
    attachment.height,
    attachment.rotation,
    attachment.bgColor,
    attachment.bgOpacity,
    attachment.locked,
  ]);

  useEffect(() => {
    if (!interactive) {
      setIsHovered(false);
      setAppearanceOpen(false);
      setLayerOpen(false);
    }
  }, [interactive]);

  useEffect(() => {
    if (!appearanceOpen && !layerOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (cardRootRef.current && !cardRootRef.current.contains(e.target as Node | null)) {
        setAppearanceOpen(false);
        setLayerOpen(false);
      }
    };
    window.addEventListener('pointerdown', onOutside, true);
    return () => window.removeEventListener('pointerdown', onOutside, true);
  }, [appearanceOpen, layerOpen]);

  const applyAttachmentAppearance = (
    next: { bgColor: string | null; bgOpacity: number },
    immediate = false
  ) => {
    setAppearance(next);
    if (appearanceTimerRef.current) clearTimeout(appearanceTimerRef.current);
    if (immediate) {
      onUpdateLayout({
        ...box,
        bgColor: next.bgColor,
        bgOpacity: next.bgOpacity,
        locked,
        rotation,
      });
    } else {
      appearanceTimerRef.current = setTimeout(() => {
        onUpdateLayout({
          ...box,
          bgColor: next.bgColor,
          bgOpacity: next.bgOpacity,
          locked,
          rotation,
        });
      }, 220);
    }
  };

  const toggleLocked = () => {
    if (!canEdit) return;
    const nextLocked = !locked;
    setLocked(nextLocked);
    onUpdateLayout({
      ...box,
      bgColor: appearance.bgColor,
      bgOpacity: appearance.bgOpacity,
      locked: nextLocked,
      rotation,
    });
  };

  const commitAttachmentRotation = (nextRotation: number) => {
    const cleanRotation = normalizeRotationDeg(nextRotation);
    setRotation(cleanRotation);
    onUpdateLayout({
      ...box,
      bgColor: appearance.bgColor,
      bgOpacity: appearance.bgOpacity,
      locked,
      rotation: cleanRotation,
    });
  };

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEdit || locked) return;
    e.stopPropagation();
    e.preventDefault();
    onSelect();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...box };
    setIsDraggingOrResizing(true);

    const onMove = (me: PointerEvent) => {
      if (me.pointerId !== pointerId) return;
      setBox({
        ...orig,
        x: Math.max(8, orig.x + (me.clientX - startX) / zoom),
        y: Math.max(8, orig.y + (me.clientY - startY) / zoom),
      });
    };
    const onUp = (me: PointerEvent) => {
      if (me.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setIsDraggingOrResizing(false);
      const next = {
        ...orig,
        x: Math.max(8, Math.round(orig.x + (me.clientX - startX) / zoom)),
        y: Math.max(8, Math.round(orig.y + (me.clientY - startY) / zoom)),
      };
      setBox(next);
      onUpdateLayout({
        ...next,
        bgColor: appearance.bgColor,
        bgOpacity: appearance.bgOpacity,
        locked,
        rotation,
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEdit || locked) return;
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...box };
    const rad = (rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    setIsDraggingOrResizing(true);

    const calcSize = (clientX: number, clientY: number) => {
      const worldDx = (clientX - startX) / zoom;
      const worldDy = (clientY - startY) / zoom;
      const localDx = worldDx * cos + worldDy * sin;
      const localDy = -worldDx * sin + worldDy * cos;
      return {
        width: Math.max(220, Math.min(1100, orig.width + localDx)),
        height: Math.max(120, Math.min(1100, orig.height + localDy)),
      };
    };

    const onMove = (me: PointerEvent) => {
      const sized = calcSize(me.clientX, me.clientY);
      setBox({
        ...orig,
        width: sized.width,
        height: sized.height,
      });
    };
    const onUp = (me: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setIsDraggingOrResizing(false);
      const sized = calcSize(me.clientX, me.clientY);
      const next = {
        ...orig,
        width: Math.round(sized.width),
        height: Math.round(sized.height),
      };
      setBox(next);
      onUpdateLayout({
        ...next,
        bgColor: appearance.bgColor,
        bgOpacity: appearance.bgOpacity,
        locked,
        rotation,
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleRotateStart = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!canEdit || locked || !cardRootRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    onSelect();
    const rect = cardRootRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const startAngle = Math.atan2(e.clientY - cy, e.clientX - cx) * (180 / Math.PI);
    const origRotation = rotation;
    let latestRotation = origRotation;
    setIsDraggingOrResizing(true);
    setIsRotating(true);

    const onMove = (me: PointerEvent) => {
      const currentAngle = Math.atan2(me.clientY - cy, me.clientX - cx) * (180 / Math.PI);
      latestRotation = snapInteractiveRotation(
        origRotation + (currentAngle - startAngle),
        me.shiftKey,
        me.altKey
      );
      setRotation(latestRotation);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setIsDraggingOrResizing(false);
      setIsRotating(false);
      if (latestRotation !== origRotation) {
        commitAttachmentRotation(latestRotation);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const KindIcon =
    attachment.kind === 'image'
      ? ImageIcon
      : attachment.kind === 'video'
        ? Film
        : attachment.kind === 'pdf'
          ? FileText
          : FileIcon;

  const defaultHex = darkMode ? '#161922' : '#FFFFFF';
  const effectiveHex = appearance.bgColor || defaultHex;
  const hasExplicitBg = Boolean(appearance.bgColor) || appearance.bgOpacity !== 95;
  const surfaceBg = hasExplicitBg ? hexToRgba(effectiveHex, appearance.bgOpacity) : 'transparent';
  const hasOpaqueCustomBg = Boolean(appearance.bgColor) && appearance.bgOpacity >= 40;
  const surfaceIsDark = hasOpaqueCustomBg ? isDarkHex(appearance.bgColor!) : darkMode;
  const textToneClass = hasOpaqueCustomBg
    ? surfaceIsDark
      ? 'text-slate-100'
      : 'text-slate-900'
    : 'text-slate-800 dark:text-slate-200';

  const isActive =
    interactive && (selected || appearanceOpen || layerOpen || isDraggingOrResizing || isRotating);
  const showChrome = interactive && (isHovered || isActive);
  const chromeBelow = box.y < 48;
  const frameClass = !showChrome
    ? 'border-transparent shadow-none'
    : isActive
      ? 'border-[#6B21A8]/60 dark:border-purple-400/70 shadow-sm'
      : 'border-slate-300/90 dark:border-slate-600/90';
  const computedZ =
    appearanceOpen || layerOpen
      ? 9999
      : isActive
        ? 5000 + (attachment.zIndex ?? 1)
        : isHovered && interactive
          ? 4000 + (attachment.zIndex ?? 1)
          : (attachment.zIndex ?? 1);

  return (
    <div
      ref={cardRootRef}
      className={`absolute rounded-xl border transition-colors ${
        interactive ? 'pointer-events-auto' : 'pointer-events-none'
      } ${textToneClass} ${frameClass}`}
      style={{
        left: `${box.x}px`,
        top: `${box.y}px`,
        width: `${box.width}px`,
        backgroundColor: surfaceBg,
        zIndex: computedZ,
        transform: rotation !== 0 ? `rotate(${rotation}deg)` : undefined,
        transformOrigin: 'center center',
      }}
      onPointerEnter={() => {
        if (interactive) setIsHovered(true);
      }}
      onPointerLeave={() => {
        setIsHovered(false);
      }}
      onPointerDown={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        onSelect();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Floating Header Bar (zero layout shift; shown only on hover or selection in select mode) */}
      {interactive && (
        <div
          className={`absolute left-0 right-0 z-30 transition-opacity duration-150 ${
            chromeBelow ? 'top-full pt-1' : 'bottom-full pb-1'
          } ${showChrome ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
        >
          <div
            onPointerDown={canEdit && !locked ? handleDragStart : undefined}
            className={`h-9 px-2.5 rounded-lg bg-white/95 dark:bg-[#161922]/95 backdrop-blur-xs border border-slate-200 dark:border-slate-700 shadow-md text-slate-800 dark:text-slate-100 flex items-center justify-between gap-2 touch-none ${
              canEdit && !locked ? 'cursor-move' : 'cursor-default'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {canEdit &&
                (locked ? (
                  <Lock
                    className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                    aria-label="Fixiert"
                  />
                ) : (
                  <GripHorizontal className="w-3.5 h-3.5 opacity-60 shrink-0" />
                ))}
              <KindIcon className="w-3.5 h-3.5 text-[#6B21A8] dark:text-purple-400 shrink-0" />
              <span className="text-xs font-medium truncate" title={attachment.filename}>
                {attachment.filename}
              </span>
              <span className="text-[11px] font-mono tabular-nums opacity-60 shrink-0">
                {formatFileSize(attachment.sizeBytes)}
              </span>
            </div>

            <div
              className="flex items-center gap-1 shrink-0"
              onPointerDown={(e) => e.stopPropagation()}
            >
              {canEdit && (
                <>
                  {rotation !== 0 && (
                    <button
                      type="button"
                      disabled={locked}
                      onClick={(e) => {
                        e.stopPropagation();
                        commitAttachmentRotation(0);
                      }}
                      title="Drehung auf 0° zurücksetzen"
                      aria-label="Drehung auf 0 Grad zurücksetzen"
                      className="h-6 px-1.5 rounded-md text-[10px] font-mono tabular-nums flex items-center gap-1 text-[#6B21A8] dark:text-purple-300 bg-purple-500/10 hover:bg-purple-500/20 disabled:opacity-50 disabled:cursor-default cursor-pointer"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>{formatRotationDeg(rotation)}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleLocked();
                    }}
                    title={locked ? 'Fixierung aufheben' : 'Fenster fixieren (nicht verschiebbar)'}
                    aria-label={locked ? 'Fixierung aufheben' : 'Fenster fixieren'}
                    className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                      locked
                        ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10'
                        : 'opacity-70 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                  >
                    {locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAppearanceOpen(false);
                      setLayerOpen((v) => !v);
                    }}
                    title="Anordnung ändern (Ebenen)"
                    aria-label="Anordnung ändern"
                    className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                      layerOpen
                        ? 'text-[#6B21A8] dark:text-purple-400 bg-purple-500/10'
                        : 'opacity-70 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLayerOpen(false);
                      setAppearanceOpen((v) => !v);
                    }}
                    title="Hintergrundfarbe & Transparenz"
                    aria-label="Hintergrundfarbe und Transparenz"
                    className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                      appearanceOpen || appearance.bgColor || appearance.bgOpacity !== 95
                        ? 'text-[#6B21A8] dark:text-purple-400 bg-purple-500/10'
                        : 'opacity-70 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                  >
                    <Palette className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              <a
                href={attachment.downloadUrl}
                download={attachment.filename}
                title="Datei herunterladen"
                className="w-7 h-7 rounded-md opacity-70 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center"
              >
                <Download className="w-3.5 h-3.5" />
              </a>
              {canEdit && (
                <button
                  type="button"
                  onClick={onDelete}
                  title="Anhang löschen"
                  className="w-7 h-7 rounded-md opacity-70 hover:opacity-100 hover:text-red-600 hover:bg-red-500/10 flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
          {chromeBelow && canEdit && !locked && (
            <FloatingRotateHandle
              visible={showChrome}
              rotation={rotation}
              isRotating={isRotating}
              attachedInsideChromeBelow
              onRotateStart={handleRotateStart}
              onReset={() => commitAttachmentRotation(0)}
            />
          )}
        </div>
      )}

      {appearanceOpen && interactive && canEdit && (
        <WindowAppearancePopover
          bgColor={appearance.bgColor}
          bgOpacity={appearance.bgOpacity}
          darkMode={darkMode}
          onChangeColor={(color) =>
            applyAttachmentAppearance({ ...appearance, bgColor: color }, true)
          }
          onChangeOpacity={(opacity) =>
            applyAttachmentAppearance({ ...appearance, bgOpacity: opacity }, false)
          }
          onReset={() =>
            applyAttachmentAppearance({ bgColor: null, bgOpacity: 95 }, true)
          }
          onClose={() => setAppearanceOpen(false)}
        />
      )}

      {layerOpen && interactive && canEdit && (
        <WindowLayerPopover
          rank={layerRank}
          total={layerTotal}
          onReorder={onReorder}
          onClose={() => setLayerOpen(false)}
        />
      )}

      {/* Content Body (pure content at rest) */}
      <div className="rounded-xl overflow-hidden">
        {attachment.kind === 'image' && (
          <div
            className="bg-transparent flex items-center justify-center overflow-hidden"
            style={{ height: `${box.height}px` }}
          >
            <img
              src={attachment.mediaUrl}
              alt={attachment.filename}
              referrerPolicy="no-referrer"
              draggable={false}
              className="w-full h-full object-contain select-none"
            />
          </div>
        )}

        {attachment.kind === 'video' && (
          <div className="bg-transparent" style={{ height: `${box.height}px` }}>
            <video
              controls
              playsInline
              preload="metadata"
              src={attachment.mediaUrl}
              className="w-full h-full object-contain"
            />
          </div>
        )}

        {attachment.kind === 'pdf' && (
          <div className="bg-transparent" style={{ height: `${box.height}px` }}>
            <iframe
              src={attachment.mediaUrl}
              title={attachment.filename}
              className={`w-full h-full border-0 ${
                !interactive || !selected || isDraggingOrResizing || isRotating
                  ? 'pointer-events-none'
                  : ''
              }`}
            />
          </div>
        )}

        {attachment.kind === 'file' && (
          <div className="p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileIcon className="w-5 h-5 text-[#6B21A8] dark:text-purple-400 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">
                  {attachment.filename}
                </p>
                <p className="text-xs opacity-65 font-mono tabular-nums mt-0.5">
                  {attachment.mimeType} · {formatFileSize(attachment.sizeBytes)}
                </p>
              </div>
            </div>
            {interactive && showChrome && (
              <a
                href={attachment.downloadUrl}
                download={attachment.filename}
                className="h-8 px-2.5 rounded-lg bg-[#6B21A8] hover:bg-[#581C87] text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Laden</span>
              </a>
            )}
          </div>
        )}
      </div>

      {/* Bottom-Right Resize Handle for Image/Video/PDF (visible only on hover/selected in select mode) */}
      {interactive && canEdit && !locked && attachment.kind !== 'file' && (
        <div
          onPointerDown={handleResizeStart}
          title="Größe ändern"
          className={`absolute bottom-0 right-0 w-7 h-7 md:w-5 md:h-5 cursor-nwse-resize touch-none flex items-end justify-end p-1 rounded-br-xl bg-gradient-to-tl from-slate-200/85 dark:from-slate-700/85 to-transparent transition-opacity duration-150 ${
            showChrome ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
        >
          <span className="w-2.5 h-2.5 md:w-2 md:h-2 border-r-2 border-b-2 border-slate-500 dark:border-slate-300" />
        </div>
      )}

      {/* Free-Rotation Handle (visible only on hover/selected in selection mode) */}
      {interactive && canEdit && !locked && !chromeBelow && (
        <FloatingRotateHandle
          visible={showChrome}
          rotation={rotation}
          isRotating={isRotating}
          onRotateStart={handleRotateStart}
          onReset={() => commitAttachmentRotation(0)}
        />
      )}
    </div>
  );
}

