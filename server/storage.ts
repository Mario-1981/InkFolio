import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  StorageConfigInput,
  StorageConfigPublic,
  StorageDriverType,
  StorageEncryptionStatus,
  StorageEntryInfo,
  TextBlock,
} from '../src/types.ts';
import { buildOsmViewUrl, parseOsmMapContent } from '../src/lib/osmMap.ts';
import { assertSafeExternalUrl } from './auth.ts';

export const STORAGE_DATA_DIR = path.resolve(process.cwd(), 'data');

export interface StoredStorageConfig {
  driver: StorageDriverType;
  localSubdir: string;
  s3: {
    endpoint: string;
    region: string;
    bucket: string;
    prefix: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle: boolean;
  };
  webdav: {
    url: string;
    basePath: string;
    username: string;
    password: string;
  };
}

export interface StorageObjectHead {
  size: number;
  contentType?: string;
  lastModified?: string;
}

export interface StorageRangeResult {
  buffer: Buffer;
  totalSize: number;
  start: number;
  end: number;
}

export interface StorageProvider {
  readonly driver: StorageDriverType;
  readonly encrypted?: boolean;
  putObject(key: string, data: Buffer | string, contentType?: string): Promise<void>;
  getObject(key: string): Promise<Buffer | null>;
  getObjectRange(key: string, start: number, end?: number): Promise<StorageRangeResult | null>;
  headObject(key: string): Promise<StorageObjectHead | null>;
  deleteObject(key: string): Promise<void>;
  listPrefix(prefix?: string): Promise<StorageEntryInfo[]>;
  deletePrefix(prefix: string): Promise<number>;
  isObjectEncrypted?(key: string): Promise<boolean>;
  cleanupLegacyPlaintextObjects?(): Promise<number>;
  testConnection(): Promise<{ ok: boolean; details: string }>;
}

// ---------- Path & Key Safety Helpers ----------

export function sanitizeLocalSubdir(raw?: string): string {
  const cleaned = (raw ?? 'storage')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned) return 'storage';
  const segments = cleaned.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || !/^[a-zA-Z0-9._-]+$/.test(seg)) {
      throw new Error('Ungültiger lokaler Speicherordner (nur Buchstaben, Zahlen, ., _, - erlaubt).');
    }
  }
  return segments.join('/');
}

export function resolveLocalStorageRoot(localSubdir: string): string {
  const safeSub = sanitizeLocalSubdir(localSubdir);
  const resolved = path.resolve(STORAGE_DATA_DIR, safeSub);
  if (resolved !== STORAGE_DATA_DIR && !resolved.startsWith(STORAGE_DATA_DIR + path.sep)) {
    throw new Error('Lokaler Speicherordner muss innerhalb des Datenverzeichnisses liegen.');
  }
  return resolved;
}

export function normalizeStorageKey(rawKey: string): string {
  const trimmed = rawKey.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!trimmed) {
    throw new Error('Speicherschlüssel darf nicht leer sein.');
  }
  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || /[\0\r\n]/.test(seg)) {
      throw new Error(`Ungültiger Speicherpfad: ${rawKey}`);
    }
  }
  return segments.join('/');
}

export function normalizeOptionalPrefix(rawPrefix?: string): string {
  const trimmed = (rawPrefix ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!trimmed) return '';
  const segments = trimmed.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || /[\0\r\n]/.test(seg)) {
      throw new Error('Ungültiger Präfix-/Ordnerpfad.');
    }
  }
  return segments.join('/');
}

// ---------- Deterministic Nextcloud-Style Folder Key Builders ----------

export function notebookPrefix(notebookId: string): string {
  return normalizeStorageKey(`notebooks/${notebookId}`);
}

export function notebookMetaKey(notebookId: string): string {
  return normalizeStorageKey(`notebooks/${notebookId}/notebook.json`);
}

export function sectionPrefix(notebookId: string, sectionId: string): string {
  return normalizeStorageKey(`notebooks/${notebookId}/sections/${sectionId}`);
}

export function sectionMetaKey(notebookId: string, sectionId: string): string {
  return normalizeStorageKey(`notebooks/${notebookId}/sections/${sectionId}/section.json`);
}

export function pagePrefix(notebookId: string, sectionId: string, pageId: string): string {
  return normalizeStorageKey(`notebooks/${notebookId}/sections/${sectionId}/pages/${pageId}`);
}

export function pageMetaKey(notebookId: string, sectionId: string, pageId: string): string {
  return normalizeStorageKey(`notebooks/${notebookId}/sections/${sectionId}/pages/${pageId}/page.json`);
}

export function pageBlocksKey(notebookId: string, sectionId: string, pageId: string): string {
  return normalizeStorageKey(`notebooks/${notebookId}/sections/${sectionId}/pages/${pageId}/blocks.json`);
}

export function pageMarkdownKey(notebookId: string, sectionId: string, pageId: string): string {
  return normalizeStorageKey(`notebooks/${notebookId}/sections/${sectionId}/pages/${pageId}/content.md`);
}

export function pageStrokesKey(notebookId: string, sectionId: string, pageId: string): string {
  return normalizeStorageKey(`notebooks/${notebookId}/sections/${sectionId}/pages/${pageId}/strokes.json`);
}

export function pageAttachmentKey(
  notebookId: string,
  sectionId: string,
  pageId: string,
  storedName: string
): string {
  const cleanName = path.basename(storedName);
  return normalizeStorageKey(
    `notebooks/${notebookId}/sections/${sectionId}/pages/${pageId}/attachments/${cleanName}`
  );
}

export function notebookVersionKey(
  notebookId: string,
  versionNumber: number,
  versionId: string
): string {
  const padded = String(Math.max(0, Math.round(versionNumber))).padStart(4, '0');
  return normalizeStorageKey(`notebooks/${notebookId}/versions/v${padded}_${versionId}.json`);
}

export function renderPageMarkdown(
  title: string,
  blocks: Pick<TextBlock, 'blockType' | 'content'>[],
  attachmentNames: string[] = []
): string {
  const lines: string[] = [`# ${title || 'Unbenannte Seite'}`, ''];
  for (const blk of blocks) {
    const content = (blk.content ?? '').trim();
    if (!content) continue;
    if (blk.blockType === 'code') {
      lines.push('```', content, '```', '');
    } else if (blk.blockType === 'checklist') {
      const checklistLines = content.split('\n').map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return '';
        if (/^-\s*\[[ xX]\]/.test(trimmed)) return trimmed;
        return `- [ ] ${trimmed}`;
      });
      lines.push(...checklistLines.filter(Boolean), '');
    } else if (blk.blockType === 'map') {
      const mapData = parseOsmMapContent(content);
      const label = mapData.label || 'OpenStreetMap-Ausschnitt';
      const url = buildOsmViewUrl(mapData);
      lines.push(
        `> OpenStreetMap: **${label}** (${mapData.lat.toFixed(5)}, ${mapData.lon.toFixed(5)} · Zoom ${mapData.zoom}) — [In OpenStreetMap öffnen](${url})`,
        ''
      );
    } else {
      lines.push(content, '');
    }
  }
  if (attachmentNames.length > 0) {
    lines.push('## Anhänge', '');
    for (const name of attachmentNames) {
      lines.push(`- ${name}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

// ---------- Default / Env Config Helpers ----------

function hasCompleteS3EnvConfig(): boolean {
  return Boolean(
    (process.env.S3_BUCKET || '').trim() &&
      (process.env.S3_ACCESS_KEY_ID || '').trim() &&
      (process.env.S3_SECRET_ACCESS_KEY || '').trim()
  );
}

function hasCompleteWebDavEnvConfig(): boolean {
  return Boolean((process.env.WEBDAV_URL || '').trim());
}

export function createDefaultStorageConfig(): StoredStorageConfig {
  const envDriver = (process.env.STORAGE_DRIVER || '').trim().toLowerCase();
  let driver: StorageDriverType = 'local';
  if (envDriver === 's3') {
    driver = 's3';
  } else if (envDriver === 'webdav') {
    driver = 'webdav';
  } else if (envDriver === 'local') {
    driver = 'local';
  } else if (hasCompleteS3EnvConfig()) {
    driver = 's3';
  } else if (hasCompleteWebDavEnvConfig()) {
    driver = 'webdav';
  }

  let localSubdir = 'storage';
  try {
    localSubdir = sanitizeLocalSubdir(process.env.LOCAL_STORAGE_SUBDIR || 'storage');
  } catch {
    localSubdir = 'storage';
  }

  return {
    driver,
    localSubdir,
    s3: {
      endpoint: (process.env.S3_ENDPOINT || '').trim(),
      region: (process.env.S3_REGION || 'eu-central-1').trim() || 'eu-central-1',
      bucket: (process.env.S3_BUCKET || '').trim(),
      prefix:
        process.env.S3_PREFIX !== undefined ? process.env.S3_PREFIX.trim() : 'vault',
      accessKeyId: (process.env.S3_ACCESS_KEY_ID || '').trim(),
      secretAccessKey: (process.env.S3_SECRET_ACCESS_KEY || '').trim(),
      forcePathStyle: (process.env.S3_FORCE_PATH_STYLE || 'true').toLowerCase() !== 'false',
    },
    webdav: {
      url: (process.env.WEBDAV_URL || '').trim(),
      basePath:
        process.env.WEBDAV_BASE_PATH !== undefined ? process.env.WEBDAV_BASE_PATH.trim() : 'vault',
      username: (process.env.WEBDAV_USERNAME || '').trim(),
      password: (process.env.WEBDAV_PASSWORD || '').trim(),
    },
  };
}

export function isStorageEnvControlled(): boolean {
  const envDriver = (process.env.STORAGE_DRIVER || '').trim().toLowerCase();
  if (envDriver === 's3' || envDriver === 'webdav' || envDriver === 'local') {
    return true;
  }
  return hasCompleteS3EnvConfig() || hasCompleteWebDavEnvConfig();
}

export function toPublicStorageConfig(cfg: StoredStorageConfig): StorageConfigPublic {
  return {
    driver: cfg.driver,
    localSubdir: cfg.localSubdir,
    s3: {
      endpoint: cfg.s3.endpoint,
      region: cfg.s3.region,
      bucket: cfg.s3.bucket,
      prefix: cfg.s3.prefix,
      accessKeyId: cfg.s3.accessKeyId,
      hasSecretAccessKey: Boolean(cfg.s3.secretAccessKey),
      forcePathStyle: cfg.s3.forcePathStyle,
    },
    webdav: {
      url: cfg.webdav.url,
      basePath: cfg.webdav.basePath,
      username: cfg.webdav.username,
      hasPassword: Boolean(cfg.webdav.password),
    },
  };
}

export function mergeStorageConfigInput(
  existing: StoredStorageConfig,
  input: StorageConfigInput
): StoredStorageConfig {
  const driver: StorageDriverType =
    input.driver === 's3' || input.driver === 'webdav' ? input.driver : 'local';

  const localSubdir =
    input.localSubdir !== undefined
      ? sanitizeLocalSubdir(input.localSubdir)
      : existing.localSubdir;

  const s3 = input.s3
    ? {
        endpoint: input.s3.endpoint.trim().replace(/\/+$/, ''),
        region: input.s3.region.trim() || 'eu-central-1',
        bucket: input.s3.bucket.trim(),
        prefix: normalizeOptionalPrefix(input.s3.prefix),
        accessKeyId: input.s3.accessKeyId.trim(),
        secretAccessKey:
          input.s3.secretAccessKey && input.s3.secretAccessKey.trim()
            ? input.s3.secretAccessKey.trim()
            : existing.s3.secretAccessKey,
        forcePathStyle: input.s3.forcePathStyle !== false,
      }
    : existing.s3;

  const webdav = input.webdav
    ? {
        url: input.webdav.url.trim().replace(/\/+$/, ''),
        basePath: normalizeOptionalPrefix(input.webdav.basePath),
        username: input.webdav.username.trim(),
        password:
          input.webdav.password && input.webdav.password.length > 0
            ? input.webdav.password
            : existing.webdav.password,
      }
    : existing.webdav;

  return { driver, localSubdir, s3, webdav };
}

// ---------- 1. Local Folder Storage Provider ----------

export class LocalFolderStorageProvider implements StorageProvider {
  readonly driver = 'local' as const;
  readonly rootDir: string;

  constructor(localSubdir: string) {
    this.rootDir = resolveLocalStorageRoot(localSubdir);
  }

  private resolveKeyPath(key: string): string {
    const safeKey = normalizeStorageKey(key);
    const resolved = path.resolve(this.rootDir, safeKey);
    if (!resolved.startsWith(this.rootDir + path.sep)) {
      throw new Error('Ungültiger lokaler Dateipfad');
    }
    return resolved;
  }

  async putObject(key: string, data: Buffer | string, _contentType?: string): Promise<void> {
    const target = this.resolveKeyPath(key);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.promises.writeFile(tmp, data);
    await fs.promises.rename(tmp, target);
  }

  async getObject(key: string): Promise<Buffer | null> {
    const target = this.resolveKeyPath(key);
    try {
      return await fs.promises.readFile(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async getObjectRange(
    key: string,
    start: number,
    end?: number
  ): Promise<StorageRangeResult | null> {
    const target = this.resolveKeyPath(key);
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
    const totalSize = stat.size;
    if (totalSize === 0) {
      return { buffer: Buffer.alloc(0), totalSize: 0, start: 0, end: 0 };
    }
    const clampedStart = Math.max(0, Math.min(start, totalSize - 1));
    const clampedEnd =
      end !== undefined && Number.isFinite(end)
        ? Math.max(clampedStart, Math.min(end, totalSize - 1))
        : totalSize - 1;
    const length = clampedEnd - clampedStart + 1;
    const fh = await fs.promises.open(target, 'r');
    try {
      const buf = Buffer.allocUnsafe(length);
      const { bytesRead } = await fh.read(buf, 0, length, clampedStart);
      return {
        buffer: buf.subarray(0, bytesRead),
        totalSize,
        start: clampedStart,
        end: clampedStart + Math.max(0, bytesRead - 1),
      };
    } finally {
      await fh.close();
    }
  }

  async headObject(key: string): Promise<StorageObjectHead | null> {
    const target = this.resolveKeyPath(key);
    try {
      const stat = await fs.promises.stat(target);
      if (!stat.isFile()) return null;
      return {
        size: stat.size,
        lastModified: stat.mtime.toISOString(),
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const target = this.resolveKeyPath(key);
    try {
      await fs.promises.unlink(target);
      await this.pruneEmptyParents(path.dirname(target));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  private async pruneEmptyParents(dirPath: string): Promise<void> {
    let current = dirPath;
    while (current.startsWith(this.rootDir + path.sep)) {
      try {
        const entries = await fs.promises.readdir(current);
        if (entries.length > 0) break;
        await fs.promises.rmdir(current);
        current = path.dirname(current);
      } catch {
        break;
      }
    }
  }

  async listPrefix(prefix = ''): Promise<StorageEntryInfo[]> {
    const cleanPrefix = prefix ? normalizeOptionalPrefix(prefix) : '';
    const startDir = cleanPrefix ? path.resolve(this.rootDir, cleanPrefix) : this.rootDir;
    if (startDir !== this.rootDir && !startDir.startsWith(this.rootDir + path.sep)) {
      throw new Error('Ungültiger Speicher-Präfix');
    }

    const results: StorageEntryInfo[] = [];
    const walk = async (dir: string) => {
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw err;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile() && !entry.name.endsWith('.tmp')) {
          const stat = await fs.promises.stat(full);
          const relKey = path.relative(this.rootDir, full).replace(/\\/g, '/');
          results.push({
            key: relKey,
            size: stat.size,
            lastModified: stat.mtime.toISOString(),
          });
        }
      }
    };

    await walk(startDir);
    results.sort((a, b) => a.key.localeCompare(b.key));
    return results;
  }

  async deletePrefix(prefix: string): Promise<number> {
    const cleanPrefix = normalizeStorageKey(prefix);
    const targetDir = path.resolve(this.rootDir, cleanPrefix);
    if (!targetDir.startsWith(this.rootDir + path.sep)) {
      throw new Error('Ungültiger Lösch-Präfix');
    }
    const existing = await this.listPrefix(cleanPrefix);
    await fs.promises.rm(targetDir, { recursive: true, force: true });
    await this.pruneEmptyParents(path.dirname(targetDir));
    return existing.length;
  }

  async testConnection(): Promise<{ ok: boolean; details: string }> {
    await fs.promises.mkdir(this.rootDir, { recursive: true });
    const probeKey = `.inkfolio-probe-${crypto.randomBytes(4).toString('hex')}`;
    await this.putObject(probeKey, 'ok', 'text/plain');
    const readBack = await this.getObject(probeKey);
    await this.deleteObject(probeKey);
    if (!readBack || readBack.toString('utf8') !== 'ok') {
      throw new Error('Schreib-/Lesetest im lokalen Ordner fehlgeschlagen.');
    }
    return { ok: true, details: `Lokaler Ordnerspeicher beschreibbar (${this.rootDir})` };
  }
}

// ---------- 2. S3-Compatible Storage Provider (AWS SigV4, Zero External SDK) ----------

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeS3Path(rawPath: string): string {
  return rawPath
    .split('/')
    .map((segment) => encodeRfc3986(segment))
    .join('/');
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export class S3StorageProvider implements StorageProvider {
  readonly driver = 's3' as const;
  private readonly endpointUrl: URL;
  private readonly region: string;
  private readonly bucket: string;
  private readonly prefix: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly forcePathStyle: boolean;

  constructor(cfg: StoredStorageConfig['s3']) {
    if (!cfg.bucket.trim()) {
      throw new Error('S3-Bucket darf nicht leer sein.');
    }
    if (!cfg.accessKeyId.trim() || !cfg.secretAccessKey.trim()) {
      throw new Error('S3 Access Key ID und Secret Access Key sind erforderlich.');
    }
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(cfg.bucket.trim())) {
      throw new Error('Ungültiger S3-Bucket-Name.');
    }
    const rawEndpoint = cfg.endpoint.trim()
      ? cfg.endpoint.trim()
      : `https://s3.${cfg.region.trim() || 'eu-central-1'}.amazonaws.com`;
    this.endpointUrl = assertSafeExternalUrl(rawEndpoint);
    this.region = cfg.region.trim() || 'eu-central-1';
    this.bucket = cfg.bucket.trim();
    this.prefix = normalizeOptionalPrefix(cfg.prefix);
    this.accessKeyId = cfg.accessKeyId.trim();
    this.secretAccessKey = cfg.secretAccessKey.trim();
    this.forcePathStyle = cfg.forcePathStyle !== false;
  }

  private fullKey(key: string): string {
    const safeKey = normalizeStorageKey(key);
    return this.prefix ? `${this.prefix}/${safeKey}` : safeKey;
  }

  private stripPrefix(fullKey: string): string {
    if (!this.prefix) return fullKey;
    const pref = `${this.prefix}/`;
    return fullKey.startsWith(pref) ? fullKey.slice(pref.length) : fullKey;
  }

  private buildRequestUrl(objectKey: string | null, query?: Record<string, string>): {
    url: string;
    hostHeader: string;
    canonicalUri: string;
    canonicalQuery: string;
  } {
    const basePath = this.endpointUrl.pathname.replace(/\/+$/, '');
    let hostname = this.endpointUrl.hostname;
    let uriPath: string;

    if (this.forcePathStyle) {
      const keyPart = objectKey ? `/${encodeS3Path(objectKey)}` : '';
      uriPath = `${basePath}/${encodeRfc3986(this.bucket)}${keyPart}`;
    } else {
      hostname = `${this.bucket}.${this.endpointUrl.hostname}`;
      const keyPart = objectKey ? `/${encodeS3Path(objectKey)}` : '/';
      uriPath = `${basePath}${keyPart}`;
    }
    if (!uriPath.startsWith('/')) uriPath = `/${uriPath}`;

    const portPart = this.endpointUrl.port ? `:${this.endpointUrl.port}` : '';
    const hostHeader = `${hostname}${portPart}`;

    const queryPairs = query
      ? Object.entries(query)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
      : [];
    const canonicalQuery = queryPairs.join('&');
    const url = `${this.endpointUrl.protocol}//${hostHeader}${uriPath}${
      canonicalQuery ? `?${canonicalQuery}` : ''
    }`;

    return { url, hostHeader, canonicalUri: uriPath, canonicalQuery };
  }

  private async signedFetch(
    method: 'GET' | 'PUT' | 'HEAD' | 'DELETE',
    objectKey: string | null,
    options?: {
      body?: Buffer;
      contentType?: string;
      query?: Record<string, string>;
      extraHeaders?: Record<string, string>;
    }
  ): Promise<Response> {
    const { url, hostHeader, canonicalUri, canonicalQuery } = this.buildRequestUrl(
      objectKey,
      options?.query
    );
    const body = options?.body ?? Buffer.alloc(0);
    const payloadHash = sha256Hex(body);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);

    const headersMap: Record<string, string> = {
      host: hostHeader,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    };
    if (options?.contentType) {
      headersMap['content-type'] = options.contentType;
    }
    if (options?.extraHeaders) {
      for (const [k, v] of Object.entries(options.extraHeaders)) {
        headersMap[k.toLowerCase()] = v.trim();
      }
    }

    const sortedKeys = Object.keys(headersMap).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersMap[k]}\n`).join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalRequest = [
      method,
      canonicalUri,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

    const authorization = `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const fetchHeaders: Record<string, string> = {
      Authorization: authorization,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
    };
    if (options?.contentType) fetchHeaders['Content-Type'] = options.contentType;
    if (options?.extraHeaders) {
      for (const [k, v] of Object.entries(options.extraHeaders)) {
        fetchHeaders[k] = v;
      }
    }

    return fetch(url, {
      method,
      headers: fetchHeaders,
      body: method === 'PUT' ? new Uint8Array(body) : undefined,
      redirect: 'error',
    });
  }

  async putObject(key: string, data: Buffer | string, contentType?: string): Promise<void> {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    const res = await this.signedFetch('PUT', this.fullKey(key), {
      body: buf,
      contentType: contentType || 'application/octet-stream',
    });
    if (!res.ok) {
      const msg = (await res.text()).slice(0, 300);
      throw new Error(`S3 PUT fehlgeschlagen (${res.status}): ${msg}`);
    }
  }

  async getObject(key: string): Promise<Buffer | null> {
    const res = await this.signedFetch('GET', this.fullKey(key));
    if (res.status === 404) return null;
    if (!res.ok) {
      const msg = (await res.text()).slice(0, 300);
      throw new Error(`S3 GET fehlgeschlagen (${res.status}): ${msg}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async getObjectRange(
    key: string,
    start: number,
    end?: number
  ): Promise<StorageRangeResult | null> {
    const rangeVal =
      end !== undefined && Number.isFinite(end) ? `bytes=${start}-${end}` : `bytes=${start}-`;
    const res = await this.signedFetch('GET', this.fullKey(key), {
      extraHeaders: { Range: rangeVal },
    });
    if (res.status === 404) return null;
    if (!res.ok && res.status !== 206) {
      const msg = (await res.text()).slice(0, 300);
      throw new Error(`S3 Range-GET fehlgeschlagen (${res.status}): ${msg}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const contentRange = res.headers.get('content-range');
    let totalSize = buf.length;
    let resStart = start;
    let resEnd = start + Math.max(0, buf.length - 1);
    if (contentRange) {
      const match = contentRange.match(/bytes\s+(\d+)-(\d+)\/(\d+)/i);
      if (match) {
        resStart = Number(match[1]);
        resEnd = Number(match[2]);
        totalSize = Number(match[3]);
      }
    }
    return { buffer: buf, totalSize, start: resStart, end: resEnd };
  }

  async headObject(key: string): Promise<StorageObjectHead | null> {
    const res = await this.signedFetch('HEAD', this.fullKey(key));
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`S3 HEAD fehlgeschlagen (${res.status})`);
    }
    return {
      size: Number(res.headers.get('content-length') || 0),
      contentType: res.headers.get('content-type') || undefined,
      lastModified: res.headers.get('last-modified') || undefined,
    };
  }

  async deleteObject(key: string): Promise<void> {
    const res = await this.signedFetch('DELETE', this.fullKey(key));
    if (res.status === 404) return;
    if (!res.ok) {
      const msg = (await res.text()).slice(0, 300);
      throw new Error(`S3 DELETE fehlgeschlagen (${res.status}): ${msg}`);
    }
  }

  async listPrefix(prefix = ''): Promise<StorageEntryInfo[]> {
    const cleanSub = normalizeOptionalPrefix(prefix);
    const fullPref = [this.prefix, cleanSub].filter(Boolean).join('/');
    const queryPrefix = fullPref ? `${fullPref}/` : '';

    const entries: StorageEntryInfo[] = [];
    let continuationToken: string | undefined;

    for (let page = 0; page < 50; page++) {
      const query: Record<string, string> = {
        'list-type': '2',
        'max-keys': '1000',
      };
      if (queryPrefix) query.prefix = queryPrefix;
      if (continuationToken) query['continuation-token'] = continuationToken;

      const res = await this.signedFetch('GET', null, { query });
      if (!res.ok) {
        const msg = (await res.text()).slice(0, 300);
        throw new Error(`S3 ListObjects fehlgeschlagen (${res.status}): ${msg}`);
      }
      const xml = await res.text();
      const contentsRegex = /<Contents>([\s\S]*?)<\/Contents>/g;
      let match: RegExpExecArray | null;
      while ((match = contentsRegex.exec(xml)) !== null) {
        const block = match[1];
        const keyMatch = block.match(/<Key>([\s\S]*?)<\/Key>/);
        const sizeMatch = block.match(/<Size>(\d+)<\/Size>/);
        const modMatch = block.match(/<LastModified>([\s\S]*?)<\/LastModified>/);
        if (keyMatch) {
          const fullObjKey = decodeXmlEntities(keyMatch[1]);
          if (fullObjKey.endsWith('/')) continue;
          entries.push({
            key: this.stripPrefix(fullObjKey),
            size: sizeMatch ? Number(sizeMatch[1]) : 0,
            lastModified: modMatch ? decodeXmlEntities(modMatch[1]) : undefined,
          });
        }
      }

      const truncMatch = xml.match(/<IsTruncated>(true|false)<\/IsTruncated>/i);
      const tokenMatch = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
      if (truncMatch && truncMatch[1].toLowerCase() === 'true' && tokenMatch) {
        continuationToken = decodeXmlEntities(tokenMatch[1]);
      } else {
        break;
      }
    }

    entries.sort((a, b) => a.key.localeCompare(b.key));
    return entries;
  }

  async deletePrefix(prefix: string): Promise<number> {
    const items = await this.listPrefix(prefix);
    for (const item of items) {
      await this.deleteObject(item.key);
    }
    return items.length;
  }

  async testConnection(): Promise<{ ok: boolean; details: string }> {
    const probeKey = `.inkfolio-probe-${crypto.randomBytes(4).toString('hex')}`;
    await this.putObject(probeKey, 'ok', 'text/plain');
    const data = await this.getObject(probeKey);
    await this.deleteObject(probeKey);
    if (!data || data.toString('utf8') !== 'ok') {
      throw new Error('S3 Schreib-/Lesetest fehlgeschlagen.');
    }
    return {
      ok: true,
      details: `S3-Bucket „${this.bucket}“ (${this.region}) erfolgreich verbunden`,
    };
  }
}

// ---------- 3. WebDAV Storage Provider (Nextcloud, ownCloud, Storage Box, NAS) ----------

export class WebDavStorageProvider implements StorageProvider {
  readonly driver = 'webdav' as const;
  private readonly baseUrl: URL;
  private readonly basePath: string;
  private readonly authHeader: string | null;
  private readonly ensuredDirs = new Set<string>();

  constructor(cfg: StoredStorageConfig['webdav']) {
    if (!cfg.url.trim()) {
      throw new Error('WebDAV-Server-URL darf nicht leer sein.');
    }
    this.baseUrl = assertSafeExternalUrl(cfg.url.trim());
    this.basePath = normalizeOptionalPrefix(cfg.basePath);
    if (cfg.username.trim()) {
      const creds = Buffer.from(`${cfg.username.trim()}:${cfg.password ?? ''}`, 'utf8').toString('base64');
      this.authHeader = `Basic ${creds}`;
    } else {
      this.authHeader = null;
    }
  }

  private buildUrl(relPath: string, isDir = false): string {
    const rootPath = this.baseUrl.pathname.replace(/\/+$/, '');
    const combined = [this.basePath, relPath].filter(Boolean).join('/');
    const encoded = combined ? `/${encodeS3Path(combined)}` : '';
    const suffix = isDir && !encoded.endsWith('/') ? '/' : '';
    return `${this.baseUrl.origin}${rootPath}${encoded}${suffix}`;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    if (this.authHeader) out.Authorization = this.authHeader;
    if (extra) Object.assign(out, extra);
    return out;
  }

  private async ensureParentDirs(relKey: string): Promise<void> {
    const parts = relKey.split('/').slice(0, -1);
    const allSegments = [...(this.basePath ? this.basePath.split('/') : []), ...parts];
    let current = '';
    const rootPath = this.baseUrl.pathname.replace(/\/+$/, '');

    for (const seg of allSegments) {
      current = current ? `${current}/${seg}` : seg;
      if (this.ensuredDirs.has(current)) continue;
      const dirUrl = `${this.baseUrl.origin}${rootPath}/${encodeS3Path(current)}/`;
      const res = await fetch(dirUrl, {
        method: 'MKCOL',
        headers: this.headers(),
        redirect: 'error',
      });
      // 201 Created, 405 Method Not Allowed (already exists), 301/409 (exists on some WebDAV servers)
      if (res.status === 201 || res.status === 200 || res.status === 405 || res.status === 301) {
        this.ensuredDirs.add(current);
      } else if (!res.ok && res.status !== 409) {
        throw new Error(`WebDAV MKCOL fehlgeschlagen (${res.status}) für ${current}`);
      }
    }
  }

  async putObject(key: string, data: Buffer | string, contentType?: string): Promise<void> {
    const safeKey = normalizeStorageKey(key);
    await this.ensureParentDirs(safeKey);
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    const res = await fetch(this.buildUrl(safeKey), {
      method: 'PUT',
      headers: this.headers({
        'Content-Type': contentType || 'application/octet-stream',
      }),
      body: new Uint8Array(buf),
      redirect: 'error',
    });
    if (!res.ok) {
      const msg = (await res.text()).slice(0, 300);
      throw new Error(`WebDAV PUT fehlgeschlagen (${res.status}): ${msg}`);
    }
  }

  async getObject(key: string): Promise<Buffer | null> {
    const safeKey = normalizeStorageKey(key);
    const res = await fetch(this.buildUrl(safeKey), {
      method: 'GET',
      headers: this.headers(),
      redirect: 'error',
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`WebDAV GET fehlgeschlagen (${res.status})`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async getObjectRange(
    key: string,
    start: number,
    end?: number
  ): Promise<StorageRangeResult | null> {
    const safeKey = normalizeStorageKey(key);
    const rangeVal =
      end !== undefined && Number.isFinite(end) ? `bytes=${start}-${end}` : `bytes=${start}-`;
    const res = await fetch(this.buildUrl(safeKey), {
      method: 'GET',
      headers: this.headers({ Range: rangeVal }),
      redirect: 'error',
    });
    if (res.status === 404) return null;
    if (!res.ok && res.status !== 206) {
      throw new Error(`WebDAV Range-GET fehlgeschlagen (${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const contentRange = res.headers.get('content-range');
    let totalSize = buf.length;
    let resStart = start;
    let resEnd = start + Math.max(0, buf.length - 1);
    if (contentRange) {
      const match = contentRange.match(/bytes\s+(\d+)-(\d+)\/(\d+)/i);
      if (match) {
        resStart = Number(match[1]);
        resEnd = Number(match[2]);
        totalSize = Number(match[3]);
      }
    } else if (res.status === 200) {
      // Server ignored Range header; slice locally
      totalSize = buf.length;
      const clampedStart = Math.max(0, Math.min(start, Math.max(0, totalSize - 1)));
      const clampedEnd =
        end !== undefined && Number.isFinite(end)
          ? Math.max(clampedStart, Math.min(end, Math.max(0, totalSize - 1)))
          : Math.max(0, totalSize - 1);
      const sliced = totalSize === 0 ? Buffer.alloc(0) : buf.subarray(clampedStart, clampedEnd + 1);
      return { buffer: sliced, totalSize, start: clampedStart, end: clampedEnd };
    }
    return { buffer: buf, totalSize, start: resStart, end: resEnd };
  }

  async headObject(key: string): Promise<StorageObjectHead | null> {
    const safeKey = normalizeStorageKey(key);
    const res = await fetch(this.buildUrl(safeKey), {
      method: 'HEAD',
      headers: this.headers(),
      redirect: 'error',
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`WebDAV HEAD fehlgeschlagen (${res.status})`);
    }
    return {
      size: Number(res.headers.get('content-length') || 0),
      contentType: res.headers.get('content-type') || undefined,
      lastModified: res.headers.get('last-modified') || undefined,
    };
  }

  async deleteObject(key: string): Promise<void> {
    const safeKey = normalizeStorageKey(key);
    const res = await fetch(this.buildUrl(safeKey), {
      method: 'DELETE',
      headers: this.headers(),
      redirect: 'error',
    });
    if (res.status === 404) return;
    if (!res.ok) {
      throw new Error(`WebDAV DELETE fehlgeschlagen (${res.status})`);
    }
  }

  async listPrefix(prefix = ''): Promise<StorageEntryInfo[]> {
    const cleanSub = normalizeOptionalPrefix(prefix);
    const results: StorageEntryInfo[] = [];
    const rootPath = [this.baseUrl.pathname.replace(/\/+$/, ''), this.basePath]
      .filter(Boolean)
      .join('/');
    const normalizedRoot = `/${rootPath.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/+/, '/');

    const walk = async (relDir: string, depthRemaining: number) => {
      if (depthRemaining <= 0) return;
      const targetUrl = this.buildUrl(relDir, true);
      const res = await fetch(targetUrl, {
        method: 'PROPFIND',
        headers: this.headers({
          Depth: '1',
          'Content-Type': 'application/xml; charset=utf-8',
        }),
        body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>',
        redirect: 'error',
      });
      if (res.status === 404) return;
      if (!res.ok && res.status !== 207) {
        throw new Error(`WebDAV PROPFIND fehlgeschlagen (${res.status})`);
      }

      const xml = await res.text();
      const responseRegex = /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi;
      let match: RegExpExecArray | null;
      const childDirs: string[] = [];

      while ((match = responseRegex.exec(xml)) !== null) {
        const block = match[1];
        const hrefMatch = block.match(
          /<(?:[a-zA-Z0-9_-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?href>/i
        );
        if (!hrefMatch) continue;
        let hrefRaw = decodeXmlEntities(hrefMatch[1].trim());
        try {
          if (/^https?:\/\//i.test(hrefRaw)) {
            hrefRaw = new URL(hrefRaw).pathname;
          }
        } catch {
          // keep as pathname
        }
        const decodedPath = decodeURIComponent(hrefRaw);
        const isCollection = /<(?:[a-zA-Z0-9_-]+:)?collection\b/i.test(block) || decodedPath.endsWith('/');

        let rel = decodedPath;
        if (rel.startsWith(normalizedRoot)) {
          rel = rel.slice(normalizedRoot.length);
        } else if (normalizedRoot !== '/' && `${rel}/` === normalizedRoot) {
          continue;
        } else {
          continue;
        }
        rel = rel.replace(/^\/+|\/+$/g, '');
        if (!rel || rel === relDir) continue;

        if (isCollection) {
          childDirs.push(rel);
        } else {
          const sizeMatch = block.match(
            /<(?:[a-zA-Z0-9_-]+:)?getcontentlength\b[^>]*>(\d+)<\/(?:[a-zA-Z0-9_-]+:)?getcontentlength>/i
          );
          const modMatch = block.match(
            /<(?:[a-zA-Z0-9_-]+:)?getlastmodified\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?getlastmodified>/i
          );
          results.push({
            key: rel,
            size: sizeMatch ? Number(sizeMatch[1]) : 0,
            lastModified: modMatch ? decodeXmlEntities(modMatch[1].trim()) : undefined,
          });
        }
      }

      for (const dir of childDirs) {
        await walk(dir, depthRemaining - 1);
      }
    };

    await walk(cleanSub, 10);
    results.sort((a, b) => a.key.localeCompare(b.key));
    return results;
  }

  async deletePrefix(prefix: string): Promise<number> {
    const safePrefix = normalizeStorageKey(prefix);
    const items = await this.listPrefix(safePrefix);
    const res = await fetch(this.buildUrl(safePrefix, true), {
      method: 'DELETE',
      headers: this.headers(),
      redirect: 'error',
    });
    if (res.status !== 404 && !res.ok) {
      for (const item of items) {
        await this.deleteObject(item.key);
      }
    }
    return items.length;
  }

  async testConnection(): Promise<{ ok: boolean; details: string }> {
    const probeKey = `.inkfolio-probe-${crypto.randomBytes(4).toString('hex')}`;
    await this.putObject(probeKey, 'ok', 'text/plain');
    const data = await this.getObject(probeKey);
    await this.deleteObject(probeKey);
    if (!data || data.toString('utf8') !== 'ok') {
      throw new Error('WebDAV Schreib-/Lesetest fehlgeschlagen.');
    }
    return {
      ok: true,
      details: `WebDAV-Speicher (${this.baseUrl.host}/${this.basePath || ''}) erfolgreich verbunden`,
    };
  }
}

// ---------- 4. AES-256-GCM Zero-Metadata Stealth Vault for S3 & WebDAV ----------

// Legacy v1 header constants (retained strictly for transparent read/migration of pre-existing v1 objects)
const ENCRYPTION_MAGIC = Buffer.from('INKFENC1', 'ascii'); // 8 bytes
const ENCRYPTION_VERSION = 1; // 1 byte
const ENCRYPTION_IV_BYTES = 12; // 12 bytes (NIST SP 800-38D standard GCM nonce)
const ENCRYPTION_TAG_BYTES = 16; // 16 bytes (128-bit authentication tag)
const ENCRYPTION_HEADER_BYTES =
  ENCRYPTION_MAGIC.length + 1 + ENCRYPTION_IV_BYTES + ENCRYPTION_TAG_BYTES; // 37 bytes
const SCRYPT_KEY_DERIVATION_SALT = 'inkfolio-storage-aes256-gcm-v1';

// Stealth Vault v2 constants (zero plaintext header, opaque flat hex keys, bucketized random padding)
const STEALTH_VERSION = 2; // 1 byte (stored INSIDE encrypted payload, never in plaintext)
const STEALTH_ENVELOPE_OVERHEAD = ENCRYPTION_IV_BYTES + ENCRYPTION_TAG_BYTES; // 28 bytes (IV + AuthTag only)
const STEALTH_CATALOG_LOGICAL_KEY = '__vault_catalog_v2__';
const OPAQUE_VAULT_KEY_RE = /^[0-9a-f]{2}\/[0-9a-f]{62}$/;

interface ResolvedEncryptionKey {
  configured: boolean;
  key: Buffer | null;
  keyFormat: StorageEncryptionStatus['keyFormat'];
  error?: string;
}

interface DerivedVaultKeys {
  pathKey: Buffer;
  dataKey: Buffer;
}

interface VaultCatalogEntry {
  size: number;
  lastModified: string;
}

let cachedScryptRaw: string | null = null;
let cachedScryptKey: Buffer | null = null;

export function deriveVaultKeys(masterKey: Buffer): DerivedVaultKeys {
  if (masterKey.length !== 32) {
    throw new Error('AES-256-GCM erfordert einen exakt 32 Byte langen Schlüssel.');
  }
  const pathKey = Buffer.from(
    crypto.hkdfSync('sha256', masterKey, 'inkfolio-vault-salt-v2', 'inkfolio-vault-path-v2', 32)
  );
  const dataKey = Buffer.from(
    crypto.hkdfSync('sha256', masterKey, 'inkfolio-vault-salt-v2', 'inkfolio-vault-data-v2', 32)
  );
  return { pathKey, dataKey };
}

/**
 * Maps any logical storage key (e.g. notebooks/.../Steuer.pdf) to a fixed-length,
 * flat, extensionless, lowercase hex shard path `<2-hex>/<62-hex>` via HMAC-SHA256.
 * Reveals zero filenames, zero file extensions, zero folder hierarchy, and zero app identity.
 */
export function toOpaqueVaultKey(logicalKey: string, pathKey: Buffer): string {
  const safeKey = normalizeStorageKey(logicalKey);
  const hex = crypto.createHmac('sha256', pathKey).update(safeKey, 'utf8').digest('hex');
  return `${hex.slice(0, 2)}/${hex.slice(2)}`;
}

export function isOpaqueVaultKey(key: string): boolean {
  return OPAQUE_VAULT_KEY_RE.test(key);
}

/**
 * Rounds inner encrypted payload length up to coarse size buckets so exact file/note sizes
 * are hidden from S3/WebDAV observers while keeping storage overhead low.
 */
function computeStealthBucketLength(minInnerBytes: number): number {
  if (minInnerBytes <= 4096) {
    return Math.max(512, Math.ceil(minInnerBytes / 512) * 512);
  }
  if (minInnerBytes <= 65536) {
    return Math.ceil(minInnerBytes / 4096) * 4096;
  }
  return Math.ceil(minInnerBytes / 16384) * 16384;
}

export function resolveStorageEncryptionKey(
  rawInput: string | undefined = process.env.STORAGE_ENCRYPTION_KEY
): ResolvedEncryptionKey {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) {
    return { configured: false, key: null, keyFormat: 'none' };
  }

  // 1) Exact 64-char hex string => raw 256-bit key
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return {
      configured: true,
      key: Buffer.from(trimmed, 'hex'),
      keyFormat: 'hex-256',
    };
  }

  // 2) Explicit "base64:..." or raw 32-byte base64 key
  const explicitB64 = trimmed.startsWith('base64:');
  const b64Candidate = explicitB64 ? trimmed.slice('base64:'.length).trim() : trimmed;
  if (
    /^[A-Za-z0-9+/]+={0,2}$/.test(b64Candidate) &&
    b64Candidate.length >= 43 &&
    b64Candidate.length <= 44
  ) {
    const decoded = Buffer.from(b64Candidate, 'base64');
    if (
      decoded.length === 32 &&
      decoded.toString('base64').replace(/=+$/, '') === b64Candidate.replace(/=+$/, '')
    ) {
      return {
        configured: true,
        key: decoded,
        keyFormat: 'base64-256',
      };
    }
  }
  if (explicitB64) {
    return {
      configured: false,
      key: null,
      keyFormat: 'invalid',
      error:
        'STORAGE_ENCRYPTION_KEY mit "base64:"-Präfix muss exakt 32 Byte (256 Bit) kodieren.',
    };
  }

  // 3) Passphrase >= 16 chars => scrypt-derived 256-bit key (memoized in memory)
  if (trimmed.length >= 16) {
    if (cachedScryptRaw !== trimmed || !cachedScryptKey) {
      cachedScryptKey = crypto.scryptSync(trimmed, SCRYPT_KEY_DERIVATION_SALT, 32, {
        N: 16384,
        r: 8,
        p: 1,
      });
      cachedScryptRaw = trimmed;
    }
    return {
      configured: true,
      key: cachedScryptKey,
      keyFormat: 'passphrase-scrypt',
    };
  }

  return {
    configured: false,
    key: null,
    keyFormat: 'invalid',
    error:
      'STORAGE_ENCRYPTION_KEY ist zu kurz (mindestens 16 Zeichen, 64 Hex-Zeichen oder 32-Byte Base64 erforderlich).',
  };
}

export function getStorageEncryptionStatus(
  activeDriver: StorageDriverType
): StorageEncryptionStatus {
  const resolved = resolveStorageEncryptionKey();
  const isRemote = activeDriver === 's3' || activeDriver === 'webdav';
  return {
    configured: resolved.configured,
    active: resolved.configured && isRemote,
    algorithm: 'AES-256-GCM',
    metadataObfuscated: resolved.configured && isRemote,
    keyFormat: resolved.keyFormat,
    appliesTo: ['s3', 'webdav'],
    ...(resolved.error ? { error: resolved.error } : {}),
  };
}

export function isEncryptedEnvelope(buf: Buffer): boolean {
  return (
    buf.length >= ENCRYPTION_HEADER_BYTES &&
    buf.subarray(0, ENCRYPTION_MAGIC.length).equals(ENCRYPTION_MAGIC)
  );
}

/**
 * Encrypts payload into Stealth Envelope v2:
 * Wire bytes: [12-byte random IV][16-byte GCM authTag][ciphertext]
 * Zero plaintext magic bytes — every byte on S3/WebDAV is indistinguishable from random noise.
 * Inside ciphertext: [version=2][keyLen:u16][logicalKey UTF-8][dataLen:u32][plaintext][random bucket padding]
 */
export function encryptStealthPayload(
  plaintext: Buffer,
  dataKey: Buffer,
  logicalKey: string,
  opaqueKey: string
): Buffer {
  if (dataKey.length !== 32) {
    throw new Error('AES-256-GCM erfordert einen exakt 32 Byte langen Schlüssel.');
  }
  const safeKey = normalizeStorageKey(logicalKey);
  const keyBytes = Buffer.from(safeKey, 'utf8');
  if (keyBytes.length > 65535) {
    throw new Error('Speicherschlüssel überschreitet die maximale Länge.');
  }

  const headerSize = 1 + 2 + keyBytes.length + 4;
  const minInnerLen = headerSize + plaintext.length;
  const targetInnerLen = computeStealthBucketLength(minInnerLen);
  const padLen = Math.max(0, targetInnerLen - minInnerLen);

  const inner = Buffer.allocUnsafe(targetInnerLen);
  inner[0] = STEALTH_VERSION;
  inner.writeUInt16BE(keyBytes.length, 1);
  keyBytes.copy(inner, 3);
  inner.writeUInt32BE(plaintext.length, 3 + keyBytes.length);
  plaintext.copy(inner, headerSize);
  if (padLen > 0) {
    crypto.randomFillSync(inner, headerSize + plaintext.length, padLen);
  }

  const iv = crypto.randomBytes(ENCRYPTION_IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', dataKey, iv, {
    authTagLength: ENCRYPTION_TAG_BYTES,
  });
  // Bind opaqueKey (HMAC of logicalKey) as AAD so blobs cannot be swapped across keys undetected
  cipher.setAAD(Buffer.from(opaqueKey, 'ascii'));
  const encrypted = Buffer.concat([cipher.update(inner), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]);
}

export function decryptStealthPayload(
  payload: Buffer,
  dataKey: Buffer,
  opaqueKey: string,
  expectedLogicalKey?: string
): { logicalKey: string; data: Buffer } {
  if (dataKey.length !== 32) {
    throw new Error('AES-256-GCM erfordert einen exakt 32 Byte langen Schlüssel.');
  }
  if (payload.length < STEALTH_ENVELOPE_OVERHEAD + 7) {
    throw new Error(
      'AES-256-GCM Entschlüsselung fehlgeschlagen: Ungültige oder abgeschnittene verschlüsselte Datei.'
    );
  }

  const iv = payload.subarray(0, ENCRYPTION_IV_BYTES);
  const authTag = payload.subarray(ENCRYPTION_IV_BYTES, STEALTH_ENVELOPE_OVERHEAD);
  const ciphertext = payload.subarray(STEALTH_ENVELOPE_OVERHEAD);

  let inner: Buffer;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', dataKey, iv, {
      authTagLength: ENCRYPTION_TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(opaqueKey, 'ascii'));
    decipher.setAuthTag(authTag);
    inner = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error(
      'AES-256-GCM Entschlüsselung fehlgeschlagen: Ungültiger STORAGE_ENCRYPTION_KEY oder beschädigte/manipulierte Datei.'
    );
  }

  if (inner.length < 7 || inner[0] !== STEALTH_VERSION) {
    throw new Error('Nicht unterstützte Stealth-Verschlüsselungsversion.');
  }
  const keyLen = inner.readUInt16BE(1);
  const headerSize = 1 + 2 + keyLen + 4;
  if (inner.length < headerSize) {
    throw new Error('Beschädigter verschlüsselter Schlüssel-Header.');
  }
  const embeddedKey = inner.subarray(3, 3 + keyLen).toString('utf8');
  if (expectedLogicalKey !== undefined) {
    const expectedSafe = normalizeStorageKey(expectedLogicalKey);
    if (embeddedKey !== expectedSafe) {
      throw new Error('Schlüssel-Integritätsprüfung fehlgeschlagen (Pfad-Abweichung).');
    }
  }
  const dataLen = inner.readUInt32BE(3 + keyLen);
  if (headerSize + dataLen > inner.length) {
    throw new Error('Beschädigte Nutzdatenlänge im verschlüsselten Container.');
  }
  return {
    logicalKey: embeddedKey,
    data: Buffer.from(inner.subarray(headerSize, headerSize + dataLen)),
  };
}

// Legacy v1 encrypt/decrypt helpers (kept exported for backwards compatibility & v1 migration)
export function encryptStoragePayload(
  plaintext: Buffer,
  key: Buffer,
  objectKey: string
): Buffer {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM erfordert einen exakt 32 Byte langen Schlüssel.');
  }
  const safeKey = normalizeStorageKey(objectKey);
  const iv = crypto.randomBytes(ENCRYPTION_IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: ENCRYPTION_TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(safeKey, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([
    ENCRYPTION_MAGIC,
    Buffer.from([ENCRYPTION_VERSION]),
    iv,
    authTag,
    encrypted,
  ]);
}

export function decryptStoragePayload(
  payload: Buffer,
  key: Buffer,
  objectKey: string
): Buffer {
  if (!isEncryptedEnvelope(payload)) {
    // Transparent fallback for pre-existing unencrypted legacy objects so migration/re-sync works
    return payload;
  }
  if (key.length !== 32) {
    throw new Error('AES-256-GCM erfordert einen exakt 32 Byte langen Schlüssel.');
  }
  const version = payload[ENCRYPTION_MAGIC.length];
  if (version !== ENCRYPTION_VERSION) {
    throw new Error(`Nicht unterstützte Verschlüsselungsversion: ${version}`);
  }
  const ivStart = ENCRYPTION_MAGIC.length + 1;
  const tagStart = ivStart + ENCRYPTION_IV_BYTES;
  const cipherStart = tagStart + ENCRYPTION_TAG_BYTES;

  const iv = payload.subarray(ivStart, tagStart);
  const authTag = payload.subarray(tagStart, cipherStart);
  const ciphertext = payload.subarray(cipherStart);

  const safeKey = normalizeStorageKey(objectKey);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
      authTagLength: ENCRYPTION_TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(safeKey, 'utf8'));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error(
      'AES-256-GCM Entschlüsselung fehlgeschlagen: Ungültiger STORAGE_ENCRYPTION_KEY oder beschädigte/manipulierte Datei.'
    );
  }
}

export class Aes256GcmStorageProvider implements StorageProvider {
  readonly driver: StorageDriverType;
  readonly encrypted = true;
  private readonly inner: StorageProvider;
  private readonly masterKey: Buffer;
  private readonly pathKey: Buffer;
  private readonly dataKey: Buffer;
  private readonly catalogOpaqueKey: string;
  private catalog: Map<string, VaultCatalogEntry> | null = null;
  private catalogLoadPromise: Promise<Map<string, VaultCatalogEntry>> | null = null;
  private catalogPersistPromise: Promise<void> = Promise.resolve();
  private catalogDirty = false;

  constructor(inner: StorageProvider, key: Buffer) {
    if (key.length !== 32) {
      throw new Error('AES-256-GCM erfordert einen 32-Byte-Schlüssel.');
    }
    this.inner = inner;
    this.driver = inner.driver;
    this.masterKey = key;
    const derived = deriveVaultKeys(key);
    this.pathKey = derived.pathKey;
    this.dataKey = derived.dataKey;
    this.catalogOpaqueKey = toOpaqueVaultKey(STEALTH_CATALOG_LOGICAL_KEY, this.pathKey);
  }

  private opaqueKeyFor(logicalKey: string): string {
    return toOpaqueVaultKey(logicalKey, this.pathKey);
  }

  private async loadCatalog(): Promise<Map<string, VaultCatalogEntry>> {
    if (this.catalog) return this.catalog;
    if (this.catalogLoadPromise) return this.catalogLoadPromise;

    this.catalogLoadPromise = (async () => {
      const map = new Map<string, VaultCatalogEntry>();
      try {
        const raw = await this.inner.getObject(this.catalogOpaqueKey);
        if (raw) {
          const dec = decryptStealthPayload(
            raw,
            this.dataKey,
            this.catalogOpaqueKey,
            STEALTH_CATALOG_LOGICAL_KEY
          );
          const parsed = JSON.parse(dec.data.toString('utf8')) as {
            v?: number;
            entries?: Record<string, { size?: number; lastModified?: string }>;
          };
          if (parsed && parsed.entries && typeof parsed.entries === 'object') {
            for (const [k, meta] of Object.entries(parsed.entries)) {
              if (!k || typeof meta !== 'object' || !meta) continue;
              map.set(k, {
                size: Number.isFinite(Number(meta.size)) ? Number(meta.size) : 0,
                lastModified:
                  typeof meta.lastModified === 'string'
                    ? meta.lastModified
                    : new Date().toISOString(),
              });
            }
            this.catalog = map;
            return map;
          }
        }
      } catch {
        // Fall through to self-healing rebuild if catalog is missing or unreadable
      }

      // Self-healing rebuild from existing opaque v2 blobs on remote storage
      try {
        const remoteItems = await this.inner.listPrefix('');
        let recoveredAny = false;
        for (const item of remoteItems) {
          if (item.key === this.catalogOpaqueKey) continue;
          if (!isOpaqueVaultKey(item.key)) continue;
          try {
            const rawBlob = await this.inner.getObject(item.key);
            if (!rawBlob) continue;
            const dec = decryptStealthPayload(rawBlob, this.dataKey, item.key);
            if (this.opaqueKeyFor(dec.logicalKey) !== item.key) continue;
            map.set(dec.logicalKey, {
              size: dec.data.length,
              lastModified: item.lastModified || new Date().toISOString(),
            });
            recoveredAny = true;
          } catch {
            // Skip unrelated objects or blobs encrypted with a different key
          }
        }
        this.catalog = map;
        if (recoveredAny) {
          await this.persistCatalogNow(map).catch(() => {});
        }
      } catch {
        this.catalog = map;
      }

      return this.catalog;
    })();

    try {
      return await this.catalogLoadPromise;
    } finally {
      this.catalogLoadPromise = null;
    }
  }

  private async persistCatalogNow(map: Map<string, VaultCatalogEntry>): Promise<void> {
    const entries: Record<string, VaultCatalogEntry> = {};
    for (const [k, v] of map.entries()) {
      entries[k] = v;
    }
    const jsonBuf = Buffer.from(JSON.stringify({ v: 2, entries }), 'utf8');
    const sealed = encryptStealthPayload(
      jsonBuf,
      this.dataKey,
      STEALTH_CATALOG_LOGICAL_KEY,
      this.catalogOpaqueKey
    );
    await this.inner.putObject(this.catalogOpaqueKey, sealed, 'application/octet-stream');
  }

  private scheduleCatalogPersist(): Promise<void> {
    this.catalogDirty = true;
    this.catalogPersistPromise = this.catalogPersistPromise
      .catch(() => {})
      .then(async () => {
        if (!this.catalogDirty || !this.catalog) return;
        this.catalogDirty = false;
        await this.persistCatalogNow(this.catalog);
      });
    return this.catalogPersistPromise;
  }

  async putObject(key: string, data: Buffer | string, _contentType?: string): Promise<void> {
    const safeKey = normalizeStorageKey(key);
    const plain = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    const opaqueKey = this.opaqueKeyFor(safeKey);
    const sealed = encryptStealthPayload(plain, this.dataKey, safeKey, opaqueKey);
    await this.inner.putObject(opaqueKey, sealed, 'application/octet-stream');

    if (safeKey !== STEALTH_CATALOG_LOGICAL_KEY) {
      const cat = await this.loadCatalog();
      cat.set(safeKey, {
        size: plain.length,
        lastModified: new Date().toISOString(),
      });
      await this.scheduleCatalogPersist();
    }
  }

  async getObject(key: string): Promise<Buffer | null> {
    const safeKey = normalizeStorageKey(key);
    const opaqueKey = this.opaqueKeyFor(safeKey);

    // 1) Primary: read Stealth Vault v2 opaque blob
    const stealthRaw = await this.inner.getObject(opaqueKey);
    if (stealthRaw) {
      const dec = decryptStealthPayload(stealthRaw, this.dataKey, opaqueKey, safeKey);
      return dec.data;
    }

    // 2) Transparent backwards-compatible fallback for pre-existing legacy v1 or plaintext remote keys
    const legacyRaw = await this.inner.getObject(safeKey);
    if (!legacyRaw) return null;
    return decryptStoragePayload(legacyRaw, this.masterKey, safeKey);
  }

  async getObjectRange(
    key: string,
    start: number,
    end?: number
  ): Promise<StorageRangeResult | null> {
    // Authenticate & decrypt full AEAD envelope before serving byte range (e.g., encrypted video playback)
    const plain = await this.getObject(key);
    if (!plain) return null;
    const totalSize = plain.length;
    if (totalSize === 0) {
      return { buffer: Buffer.alloc(0), totalSize: 0, start: 0, end: 0 };
    }
    const clampedStart = Math.max(0, Math.min(start, totalSize - 1));
    const clampedEnd =
      end !== undefined && Number.isFinite(end)
        ? Math.max(clampedStart, Math.min(end, totalSize - 1))
        : totalSize - 1;
    return {
      buffer: plain.subarray(clampedStart, clampedEnd + 1),
      totalSize,
      start: clampedStart,
      end: clampedEnd,
    };
  }

  async headObject(key: string): Promise<StorageObjectHead | null> {
    const safeKey = normalizeStorageKey(key);
    const opaqueKey = this.opaqueKeyFor(safeKey);
    const opaqueHead = await this.inner.headObject(opaqueKey);
    if (opaqueHead) {
      const cat = await this.loadCatalog();
      const cached = cat.get(safeKey);
      return {
        ...opaqueHead,
        size: cached ? cached.size : Math.max(0, opaqueHead.size - STEALTH_ENVELOPE_OVERHEAD),
      };
    }

    // Legacy fallback
    const legacyHead = await this.inner.headObject(safeKey);
    if (!legacyHead) return null;
    const isLegacyV1 = await this.isLegacyV1Encrypted(safeKey);
    return {
      ...legacyHead,
      size: isLegacyV1 ? Math.max(0, legacyHead.size - ENCRYPTION_HEADER_BYTES) : legacyHead.size,
    };
  }

  private async isLegacyV1Encrypted(safeKey: string): Promise<boolean> {
    try {
      const range = await this.inner.getObjectRange(safeKey, 0, ENCRYPTION_MAGIC.length - 1);
      if (!range || range.buffer.length < ENCRYPTION_MAGIC.length) return false;
      return range.buffer.subarray(0, ENCRYPTION_MAGIC.length).equals(ENCRYPTION_MAGIC);
    } catch {
      return false;
    }
  }

  /**
   * Returns true only when the object is stored as a Stealth v2 opaque blob (and no legacy
   * plaintext-path copy remains), so re-sync automatically upgrades legacy v1/plaintext objects.
   */
  async isObjectEncrypted(key: string): Promise<boolean> {
    try {
      const safeKey = normalizeStorageKey(key);
      const opaqueHead = await this.inner.headObject(this.opaqueKeyFor(safeKey));
      if (!opaqueHead) return false;
      const legacyHead = await this.inner.headObject(safeKey).catch(() => null);
      return !legacyHead;
    } catch {
      return false;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const safeKey = normalizeStorageKey(key);
    const opaqueKey = this.opaqueKeyFor(safeKey);
    await this.inner.deleteObject(opaqueKey);
    // Also remove any pre-existing legacy plaintext-path object if present
    await this.inner.deleteObject(safeKey).catch(() => {});

    const cat = await this.loadCatalog();
    if (cat.delete(safeKey)) {
      await this.scheduleCatalogPersist();
    }
  }

  async listPrefix(prefix = ''): Promise<StorageEntryInfo[]> {
    const cleanPrefix = normalizeOptionalPrefix(prefix);
    const cat = await this.loadCatalog();
    const byKey = new Map<string, StorageEntryInfo>();

    for (const [logicalKey, meta] of cat.entries()) {
      if (
        !cleanPrefix ||
        logicalKey === cleanPrefix ||
        logicalKey.startsWith(`${cleanPrefix}/`)
      ) {
        byKey.set(logicalKey, {
          key: logicalKey,
          size: meta.size,
          lastModified: meta.lastModified,
        });
      }
    }

    // Include any legacy plaintext-path objects not yet migrated so nothing appears missing before sync
    if (cleanPrefix) {
      const legacyItems = await this.inner.listPrefix(cleanPrefix).catch(() => []);
      for (const item of legacyItems) {
        if (!byKey.has(item.key) && !isOpaqueVaultKey(item.key)) {
          byKey.set(item.key, item);
        }
      }
    }

    return Array.from(byKey.values()).sort((a, b) => a.key.localeCompare(b.key));
  }

  async deletePrefix(prefix: string): Promise<number> {
    const cleanPrefix = normalizeOptionalPrefix(prefix);
    const cat = await this.loadCatalog();
    const matchingKeys: string[] = [];

    for (const logicalKey of cat.keys()) {
      if (
        !cleanPrefix ||
        logicalKey === cleanPrefix ||
        logicalKey.startsWith(`${cleanPrefix}/`)
      ) {
        matchingKeys.push(logicalKey);
      }
    }

    for (const logicalKey of matchingKeys) {
      await this.inner.deleteObject(this.opaqueKeyFor(logicalKey)).catch(() => {});
      cat.delete(logicalKey);
    }
    if (matchingKeys.length > 0) {
      await this.scheduleCatalogPersist();
    }

    // Also clean up any legacy plaintext-path objects under this prefix
    const legacyRemoved = cleanPrefix
      ? await this.inner.deletePrefix(cleanPrefix).catch(() => 0)
      : 0;
    return matchingKeys.length + legacyRemoved;
  }

  /**
   * Removes legacy plaintext-path objects (e.g. `notebooks/...` from before Stealth Vault v2)
   * without touching any opaque `<2-hex>/<62-hex>` blobs.
   */
  async cleanupLegacyPlaintextObjects(): Promise<number> {
    return this.inner.deletePrefix('notebooks').catch(() => 0);
  }

  async testConnection(): Promise<{ ok: boolean; details: string }> {
    // Use purely opaque Stealth Vault v2 probe — NEVER writes any `.inkfolio-probe` plaintext key!
    const probeLogicalKey = `__vault_probe_${crypto.randomBytes(8).toString('hex')}__`;
    const probeOpaqueKey = this.opaqueKeyFor(probeLogicalKey);
    const probePlaintext = `vault-check-${crypto.randomBytes(12).toString('hex')}`;

    const sealed = encryptStealthPayload(
      Buffer.from(probePlaintext, 'utf8'),
      this.dataKey,
      probeLogicalKey,
      probeOpaqueKey
    );
    await this.inner.putObject(probeOpaqueKey, sealed, 'application/octet-stream');

    try {
      const rawRemote = await this.inner.getObject(probeOpaqueKey);
      if (
        !rawRemote ||
        rawRemote.length < 512 + STEALTH_ENVELOPE_OVERHEAD ||
        isEncryptedEnvelope(rawRemote) ||
        rawRemote.includes(Buffer.from(probePlaintext, 'utf8')) ||
        rawRemote.includes(Buffer.from('inkfolio', 'utf8'))
      ) {
        throw new Error(
          'Stealth-Verschlüsselungsverifizierung fehlgeschlagen: Remote-Objekt entsprach nicht dem Tarnformat.'
        );
      }
      const decrypted = decryptStealthPayload(
        rawRemote,
        this.dataKey,
        probeOpaqueKey,
        probeLogicalKey
      );
      if (decrypted.data.toString('utf8') !== probePlaintext) {
        throw new Error('AES-256-GCM Entschlüsselungstest fehlgeschlagen.');
      }
    } finally {
      await this.inner.deleteObject(probeOpaqueKey).catch(() => {});
    }

    const driverLabel = this.driver === 's3' ? 'S3-Speicher' : 'WebDAV-Speicher';
    return {
      ok: true,
      details: `${driverLabel} erfolgreich verbunden · AES-256-GCM + Stealth-Tarnung (Pfade, Dateinamen, Typen & Größen verborgen) aktiv`,
    };
  }
}

class UnencryptedRemoteGuardProvider implements StorageProvider {
  readonly driver: StorageDriverType;
  readonly encrypted = false;
  private readonly inner: StorageProvider;

  constructor(inner: StorageProvider) {
    this.inner = inner;
    this.driver = inner.driver;
  }

  putObject(key: string, data: Buffer | string, contentType?: string): Promise<void> {
    return this.inner.putObject(key, data, contentType);
  }

  async getObject(key: string): Promise<Buffer | null> {
    const raw = await this.inner.getObject(key);
    if (raw && isEncryptedEnvelope(raw)) {
      throw new Error(
        'Datei ist mit AES-256-GCM verschlüsselt, aber STORAGE_ENCRYPTION_KEY ist nicht gesetzt.'
      );
    }
    return raw;
  }

  async getObjectRange(
    key: string,
    start: number,
    end?: number
  ): Promise<StorageRangeResult | null> {
    const res = await this.inner.getObjectRange(key, start, end);
    if (res && start === 0 && isEncryptedEnvelope(res.buffer)) {
      throw new Error(
        'Datei ist mit AES-256-GCM verschlüsselt, aber STORAGE_ENCRYPTION_KEY ist nicht gesetzt.'
      );
    }
    return res;
  }

  headObject(key: string): Promise<StorageObjectHead | null> {
    return this.inner.headObject(key);
  }

  deleteObject(key: string): Promise<void> {
    return this.inner.deleteObject(key);
  }

  listPrefix(prefix?: string): Promise<StorageEntryInfo[]> {
    return this.inner.listPrefix(prefix);
  }

  deletePrefix(prefix: string): Promise<number> {
    return this.inner.deletePrefix(prefix);
  }

  testConnection(): Promise<{ ok: boolean; details: string }> {
    return this.inner.testConnection();
  }
}

export class StorageUnavailableProvider implements StorageProvider {
  readonly driver: StorageDriverType;
  readonly encrypted = false;
  private readonly reason: string;

  constructor(driver: StorageDriverType, reason: string) {
    this.driver = driver;
    this.reason = reason;
  }

  async putObject(): Promise<void> {
    throw new Error(this.reason);
  }

  async getObject(): Promise<Buffer | null> {
    return null;
  }

  async getObjectRange(): Promise<StorageRangeResult | null> {
    return null;
  }

  async headObject(): Promise<StorageObjectHead | null> {
    return null;
  }

  async deleteObject(): Promise<void> {
    throw new Error(this.reason);
  }

  async listPrefix(): Promise<StorageEntryInfo[]> {
    return [];
  }

  async deletePrefix(): Promise<number> {
    return 0;
  }

  async testConnection(): Promise<{ ok: boolean; details: string }> {
    throw new Error(this.reason);
  }
}

// ---------- Factory & Active Storage Singleton ----------

export function createStorageProvider(cfg: StoredStorageConfig): StorageProvider {
  if (cfg.driver === 's3' || cfg.driver === 'webdav') {
    const rawProvider: StorageProvider =
      cfg.driver === 's3'
        ? new S3StorageProvider(cfg.s3)
        : new WebDavStorageProvider(cfg.webdav);

    const enc = resolveStorageEncryptionKey();
    if (enc.keyFormat === 'invalid') {
      throw new Error(enc.error || 'Ungültiger STORAGE_ENCRYPTION_KEY.');
    }
    if (enc.key) {
      return new Aes256GcmStorageProvider(rawProvider, enc.key);
    }
    return new UnencryptedRemoteGuardProvider(rawProvider);
  }
  return new LocalFolderStorageProvider(cfg.localSubdir);
}

let activeStorageConfig: StoredStorageConfig = createDefaultStorageConfig();
let activeStorageProvider: StorageProvider = new LocalFolderStorageProvider(
  activeStorageConfig.localSubdir
);

export function getActiveStorageConfig(): StoredStorageConfig {
  return activeStorageConfig;
}

export function getActiveStorageProvider(): StorageProvider {
  return activeStorageProvider;
}

export function setActiveStorage(cfg: StoredStorageConfig, provider?: StorageProvider): void {
  activeStorageConfig = cfg;
  activeStorageProvider = provider ?? createStorageProvider(cfg);
}
