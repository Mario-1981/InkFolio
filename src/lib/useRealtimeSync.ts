import { useEffect, useRef, useState, useCallback } from 'react';
import type { InkStroke, PageAttachment, PaperStyle, PresenceUser, TextBlock } from '../types.ts';

export type SyncConnectionState = 'connected' | 'reconnecting' | 'disconnected';

interface RealtimeHandlers {
  onStrokeAdded: (stroke: InkStroke) => void;
  onStrokePreview: (userId: string, stroke: InkStroke | null) => void;
  onStrokesDeleted: (strokeIds: string[]) => void;
  onStrokesCleared: () => void;
  onBlockUpserted: (block: TextBlock) => void;
  onBlockDeleted: (blockId: string) => void;
  onAttachmentAdded: (attachment: PageAttachment) => void;
  onAttachmentUpdated: (attachment: PageAttachment) => void;
  onAttachmentDeleted: (attachmentId: string) => void;
  onPageUpdated: (patch: {
    title?: string;
    paperStyle?: PaperStyle;
    backgroundColor?: string | null;
    inkLayerZIndex?: number | null;
    inkLayerHidden?: boolean;
  }) => void;
  onStructureChanged: () => void;
  onReconnected: () => void;
}

export function useRealtimeSync(
  token: string | null,
  activePageId: string | null,
  handlers: RealtimeHandlers
) {
  const [connectionState, setConnectionState] = useState<SyncConnectionState>('disconnected');
  const [presence, setPresence] = useState<PresenceUser[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const activePageRef = useRef(activePageId);
  activePageRef.current = activePageId;
  const hasConnectedOnceRef = useRef(false);

  useEffect(() => {
    if (!token) {
      setConnectionState('disconnected');
      setPresence([]);
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = 800;

    const connect = () => {
      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        ws.send(JSON.stringify({ type: 'auth', token }));
      };

      ws.onmessage = (evt) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(evt.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'auth:ok') {
          const wasReconnect = hasConnectedOnceRef.current;
          hasConnectedOnceRef.current = true;
          retryDelay = 800;
          setConnectionState('connected');
          if (activePageRef.current) {
            ws.send(JSON.stringify({ type: 'page:join', pageId: activePageRef.current }));
          }
          if (wasReconnect) {
            handlersRef.current.onReconnected();
          }
          return;
        }

        if (msg.type === 'presence:update' && msg.pageId === activePageRef.current) {
          setPresence((msg.users as PresenceUser[]) || []);
          return;
        }

        if (msg.type === 'cursor:update' && msg.pageId === activePageRef.current) {
          const uid = String(msg.userId);
          setPresence((prev) => {
            const exists = prev.some((u) => u.userId === uid);
            if (!exists) {
              return [
                ...prev,
                {
                  userId: uid,
                  username: String(msg.username || ''),
                  displayName: String(msg.displayName || ''),
                  color: String(msg.color || '#6B21A8'),
                  cursorX: typeof msg.x === 'number' ? msg.x : null,
                  cursorY: typeof msg.y === 'number' ? msg.y : null,
                  isDrawing: Boolean(msg.isDrawing),
                },
              ];
            }
            return prev.map((u) =>
              u.userId === uid
                ? {
                    ...u,
                    cursorX: typeof msg.x === 'number' ? msg.x : null,
                    cursorY: typeof msg.y === 'number' ? msg.y : null,
                    isDrawing: Boolean(msg.isDrawing),
                  }
                : u
            );
          });
          return;
        }

        if (msg.type === 'stroke:preview' && msg.pageId === activePageRef.current) {
          handlersRef.current.onStrokePreview(String(msg.userId), (msg.stroke as InkStroke) || null);
          return;
        }

        if (msg.type === 'stroke:added' && msg.pageId === activePageRef.current && msg.stroke) {
          handlersRef.current.onStrokeAdded(msg.stroke as InkStroke);
          return;
        }

        if (msg.type === 'strokes:deleted' && msg.pageId === activePageRef.current) {
          handlersRef.current.onStrokesDeleted((msg.strokeIds as string[]) || []);
          return;
        }

        if (msg.type === 'strokes:cleared' && msg.pageId === activePageRef.current) {
          handlersRef.current.onStrokesCleared();
          return;
        }

        if (msg.type === 'block:upserted' && msg.pageId === activePageRef.current && msg.block) {
          handlersRef.current.onBlockUpserted(msg.block as TextBlock);
          return;
        }

        if (msg.type === 'block:deleted' && msg.pageId === activePageRef.current) {
          handlersRef.current.onBlockDeleted(String(msg.blockId));
          return;
        }

        if (
          msg.type === 'attachment:added' &&
          msg.pageId === activePageRef.current &&
          msg.attachment
        ) {
          handlersRef.current.onAttachmentAdded(msg.attachment as PageAttachment);
          return;
        }

        if (
          msg.type === 'attachment:updated' &&
          msg.pageId === activePageRef.current &&
          msg.attachment
        ) {
          handlersRef.current.onAttachmentUpdated(msg.attachment as PageAttachment);
          return;
        }

        if (msg.type === 'attachment:deleted' && msg.pageId === activePageRef.current) {
          handlersRef.current.onAttachmentDeleted(String(msg.attachmentId));
          return;
        }

        if (msg.type === 'page:updated' && msg.pageId === activePageRef.current && msg.patch) {
          handlersRef.current.onPageUpdated(
            msg.patch as {
              title?: string;
              paperStyle?: PaperStyle;
              backgroundColor?: string | null;
              inkLayerZIndex?: number | null;
              inkLayerHidden?: boolean;
            }
          );
          return;
        }

        if (msg.type === 'structure:changed') {
          handlersRef.current.onStructureChanged();
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setConnectionState('reconnecting');
        reconnectTimer = setTimeout(() => {
          retryDelay = Math.min(8000, Math.round(retryDelay * 1.5));
          connect();
        }, retryDelay);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [token]);

  // Switch page room whenever activePageId changes
  useEffect(() => {
    setPresence([]);
    if (activePageId && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'page:join', pageId: activePageId }));
    }
  }, [activePageId]);

  const lastCursorSentRef = useRef(0);
  const sendCursor = useCallback((x: number | null, y: number | null, isDrawing: boolean) => {
    const now = performance.now();
    if (x !== null && now - lastCursorSentRef.current < 45) return;
    lastCursorSentRef.current = now;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'cursor:move', x, y, isDrawing }));
    }
  }, []);

  const lastPreviewSentRef = useRef(0);
  const sendStrokePreview = useCallback((stroke: InkStroke | null) => {
    const now = performance.now();
    if (stroke !== null && now - lastPreviewSentRef.current < 50) return;
    lastPreviewSentRef.current = now;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'stroke:preview', stroke }));
    }
  }, []);

  return {
    connectionState,
    presence,
    sendCursor,
    sendStrokePreview,
  };
}
