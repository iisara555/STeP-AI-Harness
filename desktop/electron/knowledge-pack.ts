import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import type { CatalogEntry } from './knowledge';
import type { Policy } from './policy';

/** Official STeP Knowledge Pack release manifest URL (overridable via managed policy `knowledgePack.manifestUrl`). */
export const DEFAULT_KNOWLEDGE_PACK_URL =
  'https://github.com/iisara555/STeP-AI-Harness/releases/download/knowledge-latest/knowledge-pack-manifest.json';

const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const MAX_PACK_FILES = 150;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 30_000;
const DOWNLOAD_CONCURRENCY = 4;
const UNREADABLE_DOCUMENT = new Set(['not-provided', 'superseded', 'archived', 'withdrawn', 'restricted', 'unregistered']);
const GITHUB_RELEASE_CDN_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

export type KnowledgePackFile = {
  path: string;
  sha256: string;
  bytes: number;
  url?: string;
};

export type KnowledgePackManifest = {
  schemaVersion: 1;
  packVersion: string;
  publishedAt: string;
  baseUrl?: string;
  documentsYaml: KnowledgePackFile;
  files: KnowledgePackFile[];
};

/**
 * The organization's own knowledge feed (the AI gateway of "AI ขององค์กร", docs/organization-ai.md): its manifest
 * address and the employee's organization sign-in, sent only to that gateway's origin.
 */
export type OrganizationKnowledgeSource = { manifestUrl: string; authorization: string };

export type KnowledgePackMeta = {
  packVersion: string;
  publishedAt: string;
  installedAt: string;
  manifestUrl: string;
  manifestSha256: string;
  documentCount: number;
};

export type KnowledgePackStatus = {
  enabled: boolean;
  source: 'bundled' | 'pack';
  packVersion?: string;
  publishedAt?: string;
  installedAt?: string;
  lastCheckedAt?: string;
  documentCount?: number;
  updated?: boolean;
  manifestUrl: string;
};

function sha256Hex(data: Buffer | string) {
  return createHash('sha256').update(data).digest('hex');
}

function stripYamlScalar(raw: string) {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1).trim();
  return s;
}

/** Parse manifest/documents.yaml entries with the same visibility rules as src/modules/router/metadata.js. */
export function parseDocumentsYaml(text: string): (CatalogEntry & { sensitivity?: string })[] {
  const lines = text.split(/\r?\n/);
  const results: (CatalogEntry & { sensitivity?: string })[] = [];
  let current: (CatalogEntry & { sensitivity?: string }) | null = null;
  for (const line of lines) {
    const key = /^  ([a-z0-9_-]+):\s*$/.exec(line);
    if (key) {
      current = { id: key[1], title: '', path: '', status: '', authority: '', verification: '' };
      results.push(current);
      continue;
    }
    if (!current) continue;
    const title = /^    title:\s*(.+)/.exec(line);
    if (title) current.title = stripYamlScalar(title[1]);
    const pathMatch = /^    path:\s*(.+)/.exec(line);
    if (pathMatch) current.path = stripYamlScalar(pathMatch[1]);
    const index = /^    index:\s*(.+)/.exec(line);
    if (index && !current.path) current.path = stripYamlScalar(index[1]);
    const status = /^    status:\s*(.+)/.exec(line);
    if (status) current.status = stripYamlScalar(status[1]);
    const keywords = /^    keywords:\s*\[(.*)\]/.exec(line);
    if (keywords)
      current.keywords = keywords[1]
        .split(',')
        .map(w => stripYamlScalar(w.trim()))
        .filter(Boolean);
    const gov = /^    (authority|verification|sensitivity|owner):\s*(.+)/.exec(line);
    if (gov) (current as any)[gov[1]] = stripYamlScalar(gov[2]);
  }
  return results;
}

export function readableCatalogFromYaml(text: string): CatalogEntry[] {
  return parseDocumentsYaml(text)
    .map(ref => (ref.sensitivity === 'restricted' ? { ...ref, path: '', status: 'restricted' } : ref))
    .filter(ref => ref.path && ref.title && !UNREADABLE_DOCUMENT.has(ref.status || ''));
}

function isPrivateOrBlockedHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host.startsWith('::ffff:')) return true;
  const ipKind = isIP(host);
  if (ipKind === 4) {
    const parts = host.split('.').map(Number);
    if (parts.length !== 4 || parts.some(p => !Number.isInteger(p) || p < 0 || p > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  } else if (ipKind === 6) {
    if (host === '::' || host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return true;
  }
  return false;
}

function assertSafeUrl(raw: string, allowLocalHttp: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('KNOWLEDGE_PACK_INVALID');
  }
  if (url.username || url.password || url.hash) throw new Error('KNOWLEDGE_PACK_INVALID');
  const isLocal = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname.toLowerCase());
  if (allowLocalHttp && isLocal && (url.protocol === 'http:' || url.protocol === 'https:')) {
    return url;
  }
  if (url.protocol !== 'https:') throw new Error('KNOWLEDGE_PACK_INVALID');
  if (url.port && url.port !== '443') throw new Error('KNOWLEDGE_PACK_INVALID');
  if (isPrivateOrBlockedHost(url.hostname)) throw new Error('KNOWLEDGE_PACK_INVALID');
  return url;
}

function isAllowedRedirectTarget(originUrl: URL, nextUrl: URL, allowLocalHttp: boolean): boolean {
  if (nextUrl.origin === originUrl.origin) return true;
  if (!allowLocalHttp && originUrl.hostname.toLowerCase() === 'github.com' && nextUrl.protocol === 'https:') {
    return GITHUB_RELEASE_CDN_HOSTS.has(nextUrl.hostname.toLowerCase());
  }
  return false;
}

function noSymlinkAlongPath(baseDir: string, targetPath: string): boolean {
  const rel = relative(baseDir, targetPath);
  if (isAbsolute(rel) || rel.startsWith('..')) return false;
  let cursor = baseDir;
  if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) return false;
  for (const segment of rel.split(/[\\/]/).filter(Boolean)) {
    cursor = join(cursor, segment);
    if (!existsSync(cursor)) return false;
    if (lstatSync(cursor).isSymbolicLink()) return false;
  }
  return true;
}

async function retryFs<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (error: any) {
      lastError = error;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code) || i === attempts - 1) throw error;
      await new Promise(resolveDelay => setTimeout(resolveDelay, 100 * (i + 1)));
    }
  }
  throw lastError;
}

function validateSafeDocPath(path: string, expectDocumentsYaml: boolean) {
  if (typeof path !== 'string' || path.length > 240 || path.includes('\\') || path.includes('\0'))
    throw new Error('KNOWLEDGE_PACK_INVALID');
  const normalized = posix.normalize(path);
  if (normalized !== path || normalized.startsWith('/') || normalized.startsWith('..') || normalized.includes('/../'))
    throw new Error('KNOWLEDGE_PACK_INVALID');
  if (expectDocumentsYaml) {
    if (normalized !== 'manifest/documents.yaml') throw new Error('KNOWLEDGE_PACK_INVALID');
    return normalized;
  }
  if (!/^docs\/knowledge\/[a-zA-Z0-9._/-]+\.md$/.test(normalized)) throw new Error('KNOWLEDGE_PACK_INVALID');
  return normalized;
}

function validateFileSpec(raw: unknown, expectDocumentsYaml: boolean): KnowledgePackFile {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('KNOWLEDGE_PACK_INVALID');
  const obj = raw as Record<string, unknown>;
  const path = validateSafeDocPath(String(obj.path || ''), expectDocumentsYaml);
  const sha256 = typeof obj.sha256 === 'string' ? obj.sha256 : '';
  const bytes = typeof obj.bytes === 'number' ? obj.bytes : -1;
  if (!/^[a-f0-9]{64}$/.test(sha256) || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_FILE_BYTES)
    throw new Error('KNOWLEDGE_PACK_INVALID');
  const url = obj.url === undefined ? undefined : typeof obj.url === 'string' ? obj.url : '';
  if (obj.url !== undefined && !url) throw new Error('KNOWLEDGE_PACK_INVALID');
  return { path, sha256, bytes, ...(url ? { url } : {}) };
}

export function validateKnowledgePackManifest(raw: unknown): KnowledgePackManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('KNOWLEDGE_PACK_INVALID');
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1) throw new Error('KNOWLEDGE_PACK_INVALID');
  const packVersion = typeof obj.packVersion === 'string' ? obj.packVersion.trim() : '';
  const publishedAt = typeof obj.publishedAt === 'string' ? obj.publishedAt.trim() : '';
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(packVersion) || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(publishedAt))
    throw new Error('KNOWLEDGE_PACK_INVALID');
  const baseUrl = obj.baseUrl === undefined ? undefined : typeof obj.baseUrl === 'string' ? obj.baseUrl.trim() : '';
  if (obj.baseUrl !== undefined && !baseUrl) throw new Error('KNOWLEDGE_PACK_INVALID');
  const documentsYaml = validateFileSpec(obj.documentsYaml, true);
  if (!Array.isArray(obj.files) || !obj.files.length || obj.files.length > MAX_PACK_FILES) throw new Error('KNOWLEDGE_PACK_INVALID');
  const seen = new Set<string>();
  let totalBytes = documentsYaml.bytes;
  const files = obj.files.map(entry => {
    const item = validateFileSpec(entry, false);
    if (seen.has(item.path)) throw new Error('KNOWLEDGE_PACK_INVALID');
    seen.add(item.path);
    totalBytes += item.bytes;
    return item;
  });
  if (totalBytes > MAX_TOTAL_BYTES) throw new Error('KNOWLEDGE_PACK_LIMIT');
  return {
    schemaVersion: 1,
    packVersion,
    publishedAt,
    ...(baseUrl ? { baseUrl } : {}),
    documentsYaml,
    files,
  };
}

async function fetchBoundedBytes(
  targetUrl: string,
  limit: number,
  allowLocalHttp: boolean,
  signal: AbortSignal,
  fetcher: typeof fetch,
  authorization?: OrganizationKnowledgeSource,
): Promise<Buffer> {
  const initial = assertSafeUrl(targetUrl, allowLocalHttp);
  let current = initial;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (signal.aborted) throw new Error('CANCELLED');
    let response: Response;
    try {
      // The organization's sign-in goes only to the organization's own gateway, never to a redirect elsewhere.
      const signIn = authorization && current.origin === new URL(authorization.manifestUrl).origin;
      response = await fetcher(current, {
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
        ...(signIn ? { headers: { authorization: authorization.authorization } } : {}),
      });
    } catch {
      throw new Error(signal.aborted ? 'CANCELLED' : 'KNOWLEDGE_PACK_DOWNLOAD_FAILED');
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location || hop === MAX_REDIRECTS) throw new Error('KNOWLEDGE_PACK_DOWNLOAD_FAILED');
      const next = assertSafeUrl(new URL(location, current).toString(), allowLocalHttp);
      if (!isAllowedRedirectTarget(initial, next, allowLocalHttp)) throw new Error('KNOWLEDGE_PACK_INVALID');
      current = next;
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new Error(response.status === 404 && authorization ? 'KNOWLEDGE_PACK_NOT_FOUND' : 'KNOWLEDGE_PACK_DOWNLOAD_FAILED');
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        let part: ReadableStreamReadResult<Uint8Array>;
        try {
          part = await reader.read();
        } catch {
          throw new Error(signal.aborted ? 'CANCELLED' : 'KNOWLEDGE_PACK_DOWNLOAD_FAILED');
        }
        if (part.done) break;
        size += part.value.length;
        if (size > limit) throw new Error('KNOWLEDGE_PACK_LIMIT');
        chunks.push(part.value);
      }
      return Buffer.concat(chunks);
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  throw new Error('KNOWLEDGE_PACK_DOWNLOAD_FAILED');
}

/** Build a verified KnowledgePackManifest from a repository checkout (used by scripts/build-knowledge-pack.mjs and tests). */
export async function buildKnowledgePackManifest(
  repoRoot: string,
  options: { packVersion: string; publishedAt?: string; baseUrl?: string },
): Promise<KnowledgePackManifest> {
  const yamlPath = join(repoRoot, 'manifest', 'documents.yaml');
  const yamlBytes = await readFile(yamlPath);
  const catalog = readableCatalogFromYaml(yamlBytes.toString('utf8'));
  const uniquePaths = [...new Set(catalog.map(e => e.path).filter(p => /^docs\/knowledge\/[a-zA-Z0-9._/-]+\.md$/.test(p)))].sort();
  const files: KnowledgePackFile[] = [];
  for (const rel of uniquePaths) {
    const full = resolve(repoRoot, rel);
    const check = relative(repoRoot, full);
    if (isAbsolute(check) || check.startsWith('..')) continue;
    const bytes = await readFile(full);
    files.push({ path: rel, sha256: sha256Hex(bytes), bytes: bytes.length });
  }
  return validateKnowledgePackManifest({
    schemaVersion: 1,
    packVersion: options.packVersion,
    publishedAt: options.publishedAt || new Date().toISOString().slice(0, 10),
    ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
    documentsYaml: { path: 'manifest/documents.yaml', sha256: sha256Hex(yamlBytes), bytes: yamlBytes.length },
    files,
  });
}

/**
 * Manages checksum-verified STeP organization Knowledge Packs stored in userData without modifying the bundled app.
 * Every file is verified by SHA-256 and byte size in a disposable staging folder before atomic activation.
 */
export class KnowledgePackManager {
  private active = false;
  constructor(
    private dir: string,
    private bundledRoot: string,
    private policy: () => Policy,
    private options: {
      allowLocalHttp?: boolean;
      fetcher?: typeof fetch;
      /**
       * Knowledge administrators publish on the organization's server, used instead of the public release while the
       * employee is signed in to "AI ขององค์กร". Undefined = not configured or not signed in.
       */
      organization?: () => Promise<OrganizationKnowledgeSource | undefined>;
    } = {},
  ) {}

  private currentDir() {
    return join(this.dir, 'current');
  }

  private metaPath() {
    return join(this.currentDir(), 'pack-meta.json');
  }

  private statePath() {
    return join(this.dir, 'state.json');
  }

  private readState(): { lastCheckedAt?: string; revertedManifestSha256?: string } {
    try {
      const file = this.statePath();
      if (!noSymlinkAlongPath(this.dir, file)) return {};
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      return {
        ...(typeof parsed?.lastCheckedAt === 'string' ? { lastCheckedAt: parsed.lastCheckedAt } : {}),
        ...(typeof parsed?.revertedManifestSha256 === 'string' ? { revertedManifestSha256: parsed.revertedManifestSha256 } : {}),
      };
    } catch {
      return {};
    }
  }

  private async writeState(patch: { lastCheckedAt?: string; revertedManifestSha256?: string | null }) {
    let tmp = '';
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const prev = this.readState();
      const next: Record<string, string> = {};
      const lastCheckedAt = patch.lastCheckedAt !== undefined ? patch.lastCheckedAt : prev.lastCheckedAt;
      if (lastCheckedAt) next.lastCheckedAt = lastCheckedAt;
      const reverted =
        patch.revertedManifestSha256 === null
          ? undefined
          : patch.revertedManifestSha256 !== undefined
            ? patch.revertedManifestSha256
            : prev.revertedManifestSha256;
      if (reverted) next.revertedManifestSha256 = reverted;
      tmp = join(this.dir, `state-${randomUUID()}.json`);
      const handle = await open(tmp, 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify(next), 'utf8');
      } finally {
        await handle.close();
      }
      await retryFs(() => rename(tmp, this.statePath()));
      tmp = '';
    } catch {
      if (tmp) await rm(tmp, { force: true }).catch(() => {});
      // Non-fatal: failing to record check timestamp never breaks knowledge serving.
    }
  }

  private readActiveMeta(): KnowledgePackMeta | undefined {
    try {
      const metaFile = this.metaPath();
      const yamlFile = join(this.currentDir(), 'manifest', 'documents.yaml');
      if (!noSymlinkAlongPath(this.dir, metaFile) || !noSymlinkAlongPath(this.dir, yamlFile)) return undefined;
      const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
      if (typeof meta?.packVersion !== 'string' || !meta.packVersion) return undefined;
      return meta as KnowledgePackMeta;
    } catch {
      return undefined;
    }
  }

  private isInstalledPackIntact(): boolean {
    try {
      const current = this.currentDir();
      const yamlFile = join(current, 'manifest', 'documents.yaml');
      if (!noSymlinkAlongPath(this.dir, yamlFile)) return false;
      const catalog = readableCatalogFromYaml(readFileSync(yamlFile, 'utf8'));
      const knowledgePaths = [...new Set(catalog.map(e => e.path).filter(p => p.startsWith('docs/knowledge/')))];
      if (!knowledgePaths.length) return false;
      return knowledgePaths.every(rel => noSymlinkAlongPath(current, join(current, rel)));
    } catch {
      return false;
    }
  }

  manifestUrl(): string {
    return this.policy().knowledgePack?.manifestUrl || DEFAULT_KNOWLEDGE_PACK_URL;
  }

  status(extra?: { updated?: boolean }): KnowledgePackStatus {
    const enabled = this.policy().features.knowledgePackRefresh !== false;
    const meta = enabled ? this.readActiveMeta() : undefined;
    const lastCheckedAt = this.readState().lastCheckedAt;
    return {
      enabled,
      source: meta ? 'pack' : 'bundled',
      ...(meta
        ? {
            packVersion: meta.packVersion,
            publishedAt: meta.publishedAt,
            installedAt: meta.installedAt,
            documentCount: meta.documentCount,
          }
        : {}),
      ...(lastCheckedAt ? { lastCheckedAt } : {}),
      ...(extra?.updated !== undefined ? { updated: extra.updated } : {}),
      manifestUrl: this.manifestUrl(),
    };
  }

  /** Returns the active verified Knowledge Pack directory when installed and enabled, otherwise the bundled root. */
  activeRoot(): string {
    if (this.policy().features.knowledgePackRefresh === false) return this.bundledRoot;
    return this.readActiveMeta() ? this.currentDir() : this.bundledRoot;
  }

  /** Returns the active overlay document catalog when installed, or undefined to fall back to bundled catalog. */
  async overlayDocumentCatalog(): Promise<CatalogEntry[] | undefined> {
    const root = this.activeRoot();
    if (root === this.bundledRoot) return undefined;
    try {
      const yamlFile = join(root, 'manifest', 'documents.yaml');
      if (!noSymlinkAlongPath(this.dir, yamlFile)) return undefined;
      const yaml = await readFile(yamlFile, 'utf8');
      const entries = readableCatalogFromYaml(yaml);
      return entries.length ? entries : undefined;
    } catch {
      return undefined;
    }
  }

  /** Returns overlay metadata for requested document IDs when a pack is active; retired IDs absent from the pack are unregistered. */
  async overlayDocumentMetadata(ids: string[], bundledLoader: (ids: string[]) => Promise<any[]>): Promise<any[]> {
    const root = this.activeRoot();
    if (root === this.bundledRoot || !ids.length) return bundledLoader(ids);
    try {
      const yamlFile = join(root, 'manifest', 'documents.yaml');
      if (!noSymlinkAlongPath(this.dir, yamlFile)) return bundledLoader(ids);
      const yaml = await readFile(yamlFile, 'utf8');
      const parsed = parseDocumentsYaml(yaml);
      const byId = new Map(parsed.map(item => [item.id, item]));
      return ids.map(id => {
        const hit = byId.get(id);
        if (hit) return hit.sensitivity === 'restricted' ? { ...hit, path: '', status: 'restricted' } : hit;
        return { id, title: '', path: '', status: 'unregistered', authority: 'unverified', verification: '' };
      });
    } catch {
      return bundledLoader(ids);
    }
  }

  /** Download, SHA-256 verify, and atomically install a refreshed Knowledge Pack from the configured manifest URL. */
  async refresh(
    options: { signal?: AbortSignal; fetcher?: typeof fetch; manifestUrl?: string; background?: boolean } = {},
  ): Promise<KnowledgePackStatus> {
    const pol = this.policy();
    if (pol.features.knowledgePackRefresh === false) throw new Error('KNOWLEDGE_PACK_DISABLED');
    if (pol.network?.proxyUrl && !this.options.allowLocalHttp) throw new Error('KNOWLEDGE_PACK_PROXY_UNAVAILABLE');
    if (this.active) throw new Error('COMPONENT_BUSY');
    this.active = true;
    const allowLocal = Boolean(this.options.allowLocalHttp);
    const fetcher = options.fetcher || this.options.fetcher || fetch;
    const signal = options.signal || new AbortController().signal;
    let targetManifestUrl = options.manifestUrl || this.manifestUrl();
    let stage = '';
    try {
      // A managed policy address wins; otherwise the organization's own feed, when signed in, before the public one.
      const organization = options.manifestUrl || pol.knowledgePack?.manifestUrl ? undefined : await this.options.organization?.();
      let source: OrganizationKnowledgeSource | undefined;
      let manifestBytes: Buffer;
      if (organization) {
        assertSafeUrl(organization.manifestUrl, allowLocal);
        try {
          manifestBytes = await fetchBoundedBytes(organization.manifestUrl, MAX_MANIFEST_BYTES, allowLocal, signal, fetcher, organization);
          targetManifestUrl = organization.manifestUrl;
          source = organization;
        } catch (error) {
          // 404: the organization does not publish knowledge itself, so the public release stays the source.
          if ((error as Error)?.message !== 'KNOWLEDGE_PACK_NOT_FOUND') throw error;
          manifestBytes = await fetchBoundedBytes(targetManifestUrl, MAX_MANIFEST_BYTES, allowLocal, signal, fetcher);
        }
      } else {
        manifestBytes = await fetchBoundedBytes(targetManifestUrl, MAX_MANIFEST_BYTES, allowLocal, signal, fetcher);
      }
      const manifestOrigin = assertSafeUrl(targetManifestUrl, allowLocal).origin;
      const manifestDigest = sha256Hex(manifestBytes);
      if (pol.knowledgePack?.sha256 && manifestDigest !== pol.knowledgePack.sha256) throw new Error('KNOWLEDGE_PACK_CHECKSUM_FAILED');

      const existing = this.readActiveMeta();
      if (
        existing &&
        existing.manifestSha256 === manifestDigest &&
        existing.manifestUrl === targetManifestUrl &&
        this.isInstalledPackIntact()
      ) {
        await this.writeState({ lastCheckedAt: new Date().toISOString() });
        return this.status({ updated: false });
      }
      // Respect an employee's deliberate Revert during quiet background checks until a newer manifest is published.
      if (options.background && !existing && this.readState().revertedManifestSha256 === manifestDigest) {
        await this.writeState({ lastCheckedAt: new Date().toISOString() });
        return this.status({ updated: false });
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(manifestBytes.toString('utf8'));
      } catch {
        throw new Error('KNOWLEDGE_PACK_INVALID');
      }
      const manifest = validateKnowledgePackManifest(parsed);
      const base = manifest.baseUrl
        ? assertSafeUrl(manifest.baseUrl.endsWith('/') ? manifest.baseUrl : manifest.baseUrl + '/', allowLocal)
        : new URL('./', assertSafeUrl(targetManifestUrl, allowLocal));
      if (base.origin !== manifestOrigin) throw new Error('KNOWLEDGE_PACK_INVALID');

      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      stage = await mkdtemp(join(this.dir, 'stage-'));

      const downloadAndStage = async (spec: KnowledgePackFile) => {
        if (signal.aborted) throw new Error('CANCELLED');
        const resolvedUrl = spec.url ? assertSafeUrl(spec.url, allowLocal) : new URL(spec.path, base);
        if (resolvedUrl.origin !== manifestOrigin) throw new Error('KNOWLEDGE_PACK_INVALID');
        const bytes = await fetchBoundedBytes(resolvedUrl.toString(), MAX_FILE_BYTES, allowLocal, signal, fetcher, source);
        if (bytes.length !== spec.bytes || sha256Hex(bytes) !== spec.sha256) throw new Error('KNOWLEDGE_PACK_CHECKSUM_FAILED');
        const dest = resolve(stage, spec.path);
        const rel = relative(stage, dest);
        if (isAbsolute(rel) || rel.startsWith('..')) throw new Error('KNOWLEDGE_PACK_INVALID');
        await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
        const handle = await open(dest, 'wx', 0o600);
        try {
          await handle.writeFile(bytes);
        } finally {
          await handle.close();
        }
        return bytes;
      };

      const yamlBytes = await downloadAndStage(manifest.documentsYaml);
      const readableDocs = readableCatalogFromYaml(yamlBytes.toString('utf8'));
      if (!readableDocs.length) throw new Error('KNOWLEDGE_PACK_INVALID');

      // Cross-check completeness: every readable docs/knowledge/*.md registered in documents.yaml must exist in manifest.files.
      const manifestPaths = new Set(manifest.files.map(f => f.path));
      for (const doc of readableDocs) {
        if (doc.path.startsWith('docs/knowledge/') && !manifestPaths.has(doc.path)) {
          throw new Error('KNOWLEDGE_PACK_INVALID');
        }
      }

      // Download pack files with bounded concurrency so 30+ docs finish in a few seconds without hammering the host.
      let cursor = 0;
      const workers = Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, manifest.files.length) }, async () => {
        while (cursor < manifest.files.length) {
          const index = cursor++;
          await downloadAndStage(manifest.files[index]);
        }
      });
      await Promise.all(workers);

      const meta: KnowledgePackMeta = {
        packVersion: manifest.packVersion,
        publishedAt: manifest.publishedAt,
        installedAt: new Date().toISOString(),
        manifestUrl: targetManifestUrl,
        manifestSha256: manifestDigest,
        documentCount: manifest.files.length,
      };
      const metaHandle = await open(join(stage, 'pack-meta.json'), 'wx', 0o600);
      try {
        await metaHandle.writeFile(JSON.stringify(meta, null, 2), 'utf8');
      } finally {
        await metaHandle.close();
      }

      // Atomic swap with Windows EPERM/EBUSY retries and safe backup rollback.
      const current = this.currentDir();
      const backup = join(this.dir, `prev-${randomUUID()}`);
      const hadCurrent = await stat(current)
        .then(() => true)
        .catch(() => false);
      if (hadCurrent) await retryFs(() => rename(current, backup));
      try {
        await retryFs(() => rename(stage, current));
        stage = '';
      } catch (swapError) {
        if (hadCurrent) await retryFs(() => rename(backup, current)).catch(() => {});
        throw swapError;
      }
      if (hadCurrent) await rm(backup, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
      await this.writeState({ lastCheckedAt: new Date().toISOString(), revertedManifestSha256: null });
      return this.status({ updated: true });
    } finally {
      if (stage) await rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
      this.active = false;
    }
  }

  /**
   * Quiet periodic refresh used by STeP Desktop once per day in packaged builds.
   * Skips network work when already checked within `intervalMs` or disabled by policy.
   */
  async refreshIfDue(
    intervalMs = 24 * 60 * 60 * 1000,
    options: { signal?: AbortSignal; fetcher?: typeof fetch; manifestUrl?: string; now?: number } = {},
  ): Promise<{ checked: boolean; status: KnowledgePackStatus }> {
    const current = this.status();
    if (!current.enabled) return { checked: false, status: current };
    const now = options.now ?? Date.now();
    const lastMs = current.lastCheckedAt ? Date.parse(current.lastCheckedAt) : NaN;
    if (Number.isFinite(lastMs) && now - lastMs < intervalMs) {
      return { checked: false, status: current };
    }
    const next = await this.refresh({ ...options, background: true });
    return { checked: true, status: next };
  }

  /** Remove any downloaded Knowledge Pack overlay and revert immediately to bundled app knowledge. */
  async reset(): Promise<KnowledgePackStatus> {
    if (this.active) throw new Error('COMPONENT_BUSY');
    this.active = true;
    try {
      const prevMeta = this.readActiveMeta();
      await rm(this.currentDir(), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      await this.writeState({ revertedManifestSha256: prevMeta?.manifestSha256 || null });
      return this.status();
    } finally {
      this.active = false;
    }
  }
}
