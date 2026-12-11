import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { authenticateToken } from './auth.ts';
import { getPageById, getUserPagePermission } from './db.ts';
import type { InkStroke, PageAttachment, PresenceUser, TextBlock, User } from '../src/types.ts';

interface ClientMeta {
  ws: WebSocket;
  user: User | null;
  pageId: string | null;
  color: string;
  cursorX: number | null;
  cursorY: number | null;
  isDrawing: boolean;
}

const PRESENCE_PALETTE = [
  '#6B21A8',
  '#1D4ED8',
  '#0F766E',
  '#B45309',
  '#BE123C',
  '#4338CA',
  '#15803D',
  '#0369A1',
];

function colorForUser(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  return PRESENCE_PALETTE[hash % PRESENCE_PALETTE.length];
}

export class RealtimeHub {
  private wss: WebSocketServer;
  private clients = new Set<ClientMeta>();

  constructor(httpServer: HttpServer) {
    this.wss = new WebSocketServer({ noServer: true });
    this.wss.on('connection', (ws) => this.handleConnection(ws));

    httpServer.on('upgrade', (req, socket, head) => {
      const urlPath = (req.url || '').split('?')[0];
      if (urlPath === '/ws') {
        this.wss.handleUpgrade(req, socket, head, (ws) => {
          this.wss.emit('connection', ws, req);
        });
      }
    });
  }

  private handleConnection(ws: WebSocket): void {
    const client: ClientMeta = {
      ws,
      user: null,
      pageId: null,
      color: '#6B21A8',
      cursorX: null,
      cursorY: null,
      isDrawing: false,
    };
    this.clients.add(client);

    ws.on('message', (raw) => {
      void this.handleMessage(client, raw.toString());
    });

    ws.on('close', () => {
      const prevPage = client.pageId;
      this.clients.delete(client);
      if (prevPage) {
        this.broadcastPresence(prevPage);
      }
    });

    ws.on('error', () => {
      const prevPage = client.pageId;
      this.clients.delete(client);
      if (prevPage) {
        this.broadcastPresence(prevPage);
      }
    });
  }

  private send(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  private async handleMessage(client: ClientMeta, rawText: string): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'auth' && typeof msg.token === 'string') {
      const user = await authenticateToken(msg.token);
      if (!user) {
        this.send(client.ws, { type: 'auth:error', message: 'Sitzung ungültig' });
        client.ws.close(4001, 'Unauthorized');
        return;
      }
      client.user = user;
      client.color = colorForUser(user.id);
      this.send(client.ws, { type: 'auth:ok', userId: user.id });
      return;
    }

    if (!client.user) {
      return;
    }

    if (msg.type === 'page:join' && typeof msg.pageId === 'string') {
      const page = await getPageById(msg.pageId);
      if (!page) return;
      const perm = await getUserPagePermission(client.user, page.id);
      if (!perm) return;

      const prevPage = client.pageId;
      client.pageId = msg.pageId;
      client.cursorX = null;
      client.cursorY = null;
      client.isDrawing = false;
      if (prevPage && prevPage !== msg.pageId) {
        this.broadcastPresence(prevPage);
      }
      this.broadcastPresence(msg.pageId);
      return;
    }

    if (msg.type === 'cursor:move' && client.pageId) {
      client.cursorX = typeof msg.x === 'number' ? msg.x : null;
      client.cursorY = typeof msg.y === 'number' ? msg.y : null;
      client.isDrawing = Boolean(msg.isDrawing);
      this.broadcastToPage(
        client.pageId,
        {
          type: 'cursor:update',
          pageId: client.pageId,
          userId: client.user.id,
          username: client.user.username,
          displayName: client.user.displayName,
          color: client.color,
          x: client.cursorX,
          y: client.cursorY,
          isDrawing: client.isDrawing,
        },
        client
      );
      return;
    }

    if (msg.type === 'stroke:preview' && client.pageId && msg.stroke) {
      this.broadcastToPage(
        client.pageId,
        {
          type: 'stroke:preview',
          pageId: client.pageId,
          userId: client.user.id,
          stroke: msg.stroke,
        },
        client
      );
      return;
    }

    if (msg.type === 'ping') {
      this.send(client.ws, { type: 'pong' });
    }
  }

  private broadcastPresence(pageId: string): void {
    const usersMap = new Map<string, PresenceUser>();
    for (const c of this.clients) {
      if (c.user && c.pageId === pageId && c.ws.readyState === WebSocket.OPEN) {
        usersMap.set(c.user.id, {
          userId: c.user.id,
          username: c.user.username,
          displayName: c.user.displayName,
          color: c.color,
          cursorX: c.cursorX,
          cursorY: c.cursorY,
          isDrawing: c.isDrawing,
        });
      }
    }
    this.broadcastToPage(pageId, {
      type: 'presence:update',
      pageId,
      users: Array.from(usersMap.values()),
    });
  }

  public broadcastToPage(pageId: string, payload: unknown, exclude?: ClientMeta): void {
    const serialized = JSON.stringify(payload);
    for (const c of this.clients) {
      if (c === exclude) continue;
      if (c.user && c.pageId === pageId && c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(serialized);
      }
    }
  }

  public broadcastStructureChanged(notebookId?: string): void {
    const serialized = JSON.stringify({
      type: 'structure:changed',
      notebookId: notebookId ?? null,
      timestamp: Date.now(),
    });
    for (const c of this.clients) {
      if (c.user && c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(serialized);
      }
    }
  }

  public notifyStrokeAdded(pageId: string, stroke: InkStroke): void {
    this.broadcastToPage(pageId, { type: 'stroke:added', pageId, stroke });
  }

  public notifyStrokesDeleted(pageId: string, strokeIds: string[]): void {
    this.broadcastToPage(pageId, { type: 'strokes:deleted', pageId, strokeIds });
  }

  public notifyStrokesCleared(pageId: string): void {
    this.broadcastToPage(pageId, { type: 'strokes:cleared', pageId });
  }

  public notifyBlockUpserted(pageId: string, block: TextBlock): void {
    this.broadcastToPage(pageId, { type: 'block:upserted', pageId, block });
  }

  public notifyBlockDeleted(pageId: string, blockId: string): void {
    this.broadcastToPage(pageId, { type: 'block:deleted', pageId, blockId });
  }

  public notifyPageUpdated(
    pageId: string,
    patch: {
      title?: string;
      paperStyle?: string;
      backgroundColor?: string | null;
      inkLayerZIndex?: number | null;
      inkLayerHidden?: boolean;
    }
  ): void {
    this.broadcastToPage(pageId, { type: 'page:updated', pageId, patch });
    if (patch.title !== undefined || patch.paperStyle !== undefined || patch.backgroundColor !== undefined) {
      this.broadcastStructureChanged();
    }
  }

  public notifyAttachmentAdded(pageId: string, attachment: PageAttachment): void {
    this.broadcastToPage(pageId, { type: 'attachment:added', pageId, attachment });
  }

  public notifyAttachmentUpdated(pageId: string, attachment: PageAttachment): void {
    this.broadcastToPage(pageId, { type: 'attachment:updated', pageId, attachment });
  }

  public notifyAttachmentDeleted(pageId: string, attachmentId: string): void {
    this.broadcastToPage(pageId, { type: 'attachment:deleted', pageId, attachmentId });
  }
}
