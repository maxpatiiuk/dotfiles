import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

export interface DistributionOptions {
  dataDir: string;
  upstreamUrl?: string;
  fetchImpl?: typeof fetch;
  patchRevision?: string;
  signal?: AbortSignal;
  logger?: Pick<Console, 'info' | 'error'>;
}

interface Release {
  name: string;
  commit: string;
  sha256: string;
}

interface ReleaseManifest {
  schemaVersion: number;
  platform: string;
  quality: string;
  commit: string;
  name: string;
  patchRevision: string;
  patches: string[];
  upstreamSha256: string;
  originalWorkbenchSha256: string;
  patchedWorkbenchSha256: string;
  archiveSha256: string;
  archiveSize: number;
}

interface VerifiedArchive {
  size: number;
  mtimeMs: number;
  sha256: string;
}

export const platform = 'server-darwin-arm64-web';
export const quality = 'stable';
const officialUpdateService = 'https://update.code.visualstudio.com';
const execFileAsync = promisify(execFile);
const workbenchPath = 'out/vs/code/browser/workbench/workbench.js';
const offlineRetryDelay = 60_000;
const preparationFailure = 'VS Code patch preparation failed';

class UpstreamTransportError extends Error {}

export async function createDistribution({
  dataDir,
  upstreamUrl = officialUpdateService,
  fetchImpl = fetch,
  patchRevision: requestedRevision,
  signal,
  logger = console,
  report,
}: DistributionOptions & {
  report?: (context: string, error: unknown) => Promise<void>;
}) {
  // Load patch modules here so entry points can report import failures.
  const { getPatchRevision, patchWorkbench } = await import('./patches.ts');
  const patchRevision = requestedRevision ?? getPatchRevision();
  await mkdir(path.join(dataDir, 'releases'), { recursive: true, mode: 0o700 });
  const verified = new Map<string, VerifiedArchive>();
  const status: {
    patchRevision: string;
    preparing: string[];
    lastPrepared: string | null;
    lastError: string | null;
  } = {
    patchRevision,
    preparing: [],
    lastPrepared: null,
    lastError: null,
  };
  const latestFile = path.join(dataDir, 'latest');
  let outage: { reported: boolean } | undefined;
  let retryTimer: NodeJS.Timeout | undefined;
  let refresh: ReturnType<typeof updateLatest> | undefined;
  signal?.addEventListener('abort', stopRetry, { once: true });

  return {
    getStatus() {
      return { ...status };
    },

    async latest() {
      if (!outage) return refreshLatest();
      try {
        const cached = await readLatest();
        if (!cached) throw new Error('No verified VS Code release to serve');
        return cached;
      } catch (error) {
        return failLatest(error);
      }
    },

    async archive(commit: string) {
      if (!/^[a-f0-9]{40}$/.test(commit)) {
        throw new Error('Invalid VS Code commit');
      }
      const release = await readRelease(dataDir, commit, verified);
      return (
        release && { file: release.file, size: release.manifest.archiveSize }
      );
    },
  };

  function refreshLatest() {
    return (refresh ??= updateLatest().finally(() => {
      refresh = undefined;
    }));
  }

  async function updateLatest() {
    let manifest: ReleaseManifest;
    try {
      const release = await fetchLatest(upstreamUrl, fetchImpl, signal);
      manifest = await prepare(release);
      signal?.throwIfAborted();
      if (manifest.commit !== status.lastPrepared) {
        await writeLatestCommit(latestFile, manifest.commit);
      }
    } catch (error) {
      if (
        report &&
        error instanceof UpstreamTransportError &&
        !signal?.aborted
      ) {
        let cached;
        try {
          cached = await readLatest();
        } catch (cacheError) {
          return failLatest(cacheError);
        }
        if (cached) {
          status.lastPrepared = cached.version;
          status.lastError = error.message;
          scheduleRetry();
          if (!outage) {
            outage = { reported: false };
            logger.error(
              'Upstream VS Code unavailable; serving the verified release:',
              error,
            );
          } else if (!outage.reported) {
            outage.reported = true;
            await report(
              'VS Code update service remains unreachable; serving the verified release',
              error,
            );
          }
          return cached;
        }
      }
      return failLatest(error);
    }

    status.lastPrepared = manifest.commit;
    status.lastError = null;
    outage = undefined;
    stopRetry();
    return { version: manifest.commit, name: manifest.name };
  }

  async function readLatest() {
    const commit = status.lastPrepared ?? (await readLatestCommit(latestFile));
    if (!commit) return;
    const release = await readRelease(dataDir, commit, verified);
    if (!release || release.manifest.patchRevision !== patchRevision) {
      throw new Error(
        `Cached VS Code release ${commit} is missing or uses a different patch revision`,
      );
    }
    return { version: commit, name: release.manifest.name };
  }

  async function failLatest(error: unknown): Promise<never> {
    if (!signal?.aborted) {
      outage = undefined;
      stopRetry();
      status.lastError = error instanceof Error ? error.message : String(error);
      logger.error(`${preparationFailure}:`, error);
      await report?.(preparationFailure, error);
    }
    throw error;
  }

  function scheduleRetry() {
    if (signal?.aborted) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void refreshLatest().catch((error: unknown) => {
        if (!signal?.aborted)
          logger.error('Background VS Code update check failed:', error);
      });
    }, offlineRetryDelay);
    retryTimer.unref();
  }

  function stopRetry() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }

  async function prepare(release: Release): Promise<ReleaseManifest> {
    const existing = await readRelease(dataDir, release.commit, verified);
    if (existing) {
      if (existing.manifest.patchRevision !== patchRevision) {
        throw new Error(
          'This commit was prepared with a different patch revision; use a fresh patch data directory and CLI cache',
        );
      }
      if (existing.manifest.upstreamSha256 !== release.sha256) {
        throw new Error(
          'Microsoft supplied a different archive checksum for an already prepared commit',
        );
      }
      return existing.manifest;
    }

    logger.info(`Preparing VS Code ${release.name} (${release.commit})`);
    status.preparing = [release.commit];
    try {
      const manifest = await buildRelease({
        dataDir,
        upstreamUrl,
        fetchImpl,
        patchRevision,
        patchWorkbench,
        release,
        signal,
      });
      logger.info(`Prepared VS Code ${manifest.name} (${manifest.commit})`);
      return manifest;
    } finally {
      status.preparing = [];
    }
  }
}

async function writeLatestCommit(file: string, commit: string) {
  const temporary = `${file}.${randomUUID()}`;
  try {
    await writeFile(temporary, `${commit}\n`, { mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readLatestCommit(file: string) {
  let commit: string;
  try {
    commit = (await readFile(file, 'utf8')).trim();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return;
    }
    throw error;
  }
  if (!/^[a-f0-9]{40}$/.test(commit)) {
    throw new Error('Cached VS Code release has an invalid commit');
  }
  return commit;
}

async function fetchLatest(
  upstreamUrl: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<Release> {
  const url = `${upstreamUrl}/api/update/${platform}/${quality}/latest`;
  const metadata: unknown = await retryUpstream(
    'Microsoft update metadata',
    30_000,
    signal,
    async (attemptSignal) => {
      const response = await fetchImpl(url, { signal: attemptSignal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    },
  );
  if (
    !metadata ||
    typeof metadata !== 'object' ||
    !('name' in metadata) ||
    typeof metadata.name !== 'string' ||
    !metadata.name ||
    !('version' in metadata) ||
    typeof metadata.version !== 'string' ||
    !/^[a-f0-9]{40}$/.test(metadata.version) ||
    !('sha256hash' in metadata) ||
    typeof metadata.sha256hash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(metadata.sha256hash)
  ) {
    throw new Error(
      'Microsoft update metadata has an invalid name, commit, or SHA-256',
    );
  }
  return {
    name: metadata.name,
    commit: metadata.version,
    sha256: metadata.sha256hash,
  };
}

async function buildRelease({
  dataDir,
  upstreamUrl,
  fetchImpl,
  patchRevision,
  patchWorkbench,
  release,
  signal,
}: {
  dataDir: string;
  upstreamUrl: string;
  fetchImpl: typeof fetch;
  patchRevision: string;
  patchWorkbench: (source: string) => string;
  release: Release;
  signal?: AbortSignal;
}): Promise<ReleaseManifest> {
  const stage = await mkdtemp(path.join(dataDir, '.staging-'));
  const upstreamFile = path.join(stage, 'upstream.zip');
  const archiveFile = path.join(stage, 'patched.zip');
  const unpacked = path.join(stage, 'unpacked');

  try {
    await downloadArchive(
      upstreamUrl,
      fetchImpl,
      release,
      upstreamFile,
      signal,
    );
    await mkdir(unpacked);
    await run(
      '/usr/bin/unzip',
      ['-q', upstreamFile, '-d', unpacked],
      undefined,
      signal,
    );

    const entries = await readdir(unpacked, { withFileTypes: true });
    if (entries.length !== 1 || !entries[0].isDirectory()) {
      throw new Error(
        'Expected the Microsoft archive to contain one server directory',
      );
    }
    const root = path.join(unpacked, entries[0].name);
    const product = JSON.parse(
      await readFile(path.join(root, 'product.json'), 'utf8'),
    );
    if (product.commit !== release.commit || product.quality !== quality) {
      throw new Error(
        'Extracted server product identity does not match the requested release',
      );
    }

    const bundle = path.join(root, workbenchPath);
    const original = await readFile(bundle, 'utf8');
    const patched = patchWorkbench(original);
    await writeFile(bundle, patched);
    await run(process.execPath, ['--check', bundle], undefined, signal);
    await run(
      '/usr/bin/zip',
      ['-q', '-r', '-y', archiveFile, entries[0].name],
      unpacked,
      signal,
    );
    await run('/usr/bin/unzip', ['-tq', archiveFile], undefined, signal);

    const manifest: ReleaseManifest = {
      schemaVersion: 1,
      platform,
      quality,
      commit: release.commit,
      name: release.name,
      patchRevision,
      patches: [
        'copilot-remote-continuous-reconnect',
        'window-local-agent-sessions-sidebar',
        'workspace-ui-defaults',
      ],
      upstreamSha256: release.sha256,
      originalWorkbenchSha256: hashString(original),
      patchedWorkbenchSha256: hashString(patched),
      archiveSha256: await hashFile(archiveFile),
      archiveSize: (await stat(archiveFile)).size,
    };
    await writeFile(
      path.join(stage, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { mode: 0o600 },
    );
    await rm(unpacked, { recursive: true });
    await rename(stage, path.join(dataDir, 'releases', release.commit));
    return manifest;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function downloadArchive(
  upstreamUrl: string,
  fetchImpl: typeof fetch,
  release: Release,
  target: string,
  signal?: AbortSignal,
) {
  const url = `${upstreamUrl}/commit:${release.commit}/${platform}/${quality}`;
  const sha256 = await retryUpstream(
    'Microsoft archive download',
    600_000,
    signal,
    async (attemptSignal) => {
      const response = await fetchImpl(url, { signal: attemptSignal });
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}`);
      }
      const hash = createHash('sha256');
      const hasher = new Transform({
        transform(chunk, encoding, callback) {
          hash.update(chunk);
          callback(null, chunk);
        },
      });
      await pipeline(
        Readable.fromWeb(response.body),
        hasher,
        createWriteStream(target, { mode: 0o600 }),
      );
      return hash.digest('hex');
    },
  );
  if (sha256 !== release.sha256) {
    throw new Error(
      'Microsoft archive SHA-256 does not match its update metadata',
    );
  }
}

async function readRelease(
  dataDir: string,
  commit: string,
  verified: Map<string, VerifiedArchive>,
) {
  const directory = path.join(dataDir, 'releases', commit);
  let content;
  try {
    content = await readFile(path.join(directory, 'manifest.json'), 'utf8');
  } catch (error) {
    if (!(
      error instanceof Error &&
      'code' in error &&
      error.code === 'ENOENT'
    )) {
      throw error;
    }
    try {
      await stat(directory);
    } catch (directoryError) {
      if (
        directoryError instanceof Error &&
        'code' in directoryError &&
        directoryError.code === 'ENOENT'
      ) {
        return undefined;
      }
      throw directoryError;
    }
    throw new Error(`Prepared release ${commit} is missing its manifest`);
  }

  const manifest: ReleaseManifest = JSON.parse(content);
  if (
    manifest.schemaVersion !== 1 ||
    manifest.platform !== platform ||
    manifest.quality !== quality ||
    manifest.commit !== commit ||
    typeof manifest.name !== 'string' ||
    !/^[a-f0-9]{64}$/.test(manifest.patchRevision) ||
    !/^[a-f0-9]{64}$/.test(manifest.upstreamSha256) ||
    !/^[a-f0-9]{64}$/.test(manifest.archiveSha256) ||
    !Number.isSafeInteger(manifest.archiveSize) ||
    manifest.archiveSize <= 0
  ) {
    throw new Error(`Prepared release ${commit} has an invalid manifest`);
  }

  const file = path.join(directory, 'patched.zip');
  const fileStat = await stat(file);
  if (!fileStat.isFile() || fileStat.size !== manifest.archiveSize) {
    throw new Error(
      `Prepared release ${commit} has a missing or invalid archive`,
    );
  }
  const previous = verified.get(commit);
  if (
    !previous ||
    previous.size !== fileStat.size ||
    previous.mtimeMs !== fileStat.mtimeMs ||
    previous.sha256 !== manifest.archiveSha256
  ) {
    if ((await hashFile(file)) !== manifest.archiveSha256) {
      throw new Error(
        `Prepared release ${commit} failed its archive SHA-256 check`,
      );
    }
    verified.set(commit, {
      size: fileStat.size,
      mtimeMs: fileStat.mtimeMs,
      sha256: manifest.archiveSha256,
    });
  }
  return { file, manifest };
}

async function run(
  command: string,
  args: string[],
  cwd?: string,
  signal?: AbortSignal,
) {
  try {
    await execFileAsync(command, args, { cwd, signal, maxBuffer: 1024 * 1024 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const stderr =
      error &&
      typeof error === 'object' &&
      'stderr' in error &&
      typeof error.stderr === 'string'
        ? error.stderr
        : undefined;
    throw new Error(`${path.basename(command)} failed: ${stderr || message}`, {
      cause: error,
    });
  }
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

function hashString(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function retryUpstream<T>(
  stage: string,
  milliseconds: number,
  signal: AbortSignal | undefined,
  read: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(milliseconds);
    try {
      return await read(signal ? AbortSignal.any([signal, timeout]) : timeout);
    } catch (error) {
      signal?.throwIfAborted();
      const code = upstreamTransportCode(error);
      if (!code || attempt === 2) {
        const message = error instanceof Error ? error.message : String(error);
        const Failure = code ? UpstreamTransportError : Error;
        throw new Failure(`${stage}: ${message}${code ? ` (${code})` : ''}`, {
          cause: error,
        });
      }
    }
    await delay(500 * 2 ** attempt, undefined, { signal });
  }
}

function upstreamTransportCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return;
  if (error.name === 'TimeoutError') return error.name;
  for (const candidate of [error, error.cause]) {
    if (!candidate || typeof candidate !== 'object' || !('code' in candidate))
      continue;
    const { code } = candidate;
    if (
      typeof code === 'string' &&
      [
        'ENOTFOUND',
        'EAI_AGAIN',
        'EHOSTUNREACH',
        'ENETUNREACH',
        'ETIMEDOUT',
        'ECONNREFUSED',
        'ECONNRESET',
        'UND_ERR_CONNECT_TIMEOUT',
        'UND_ERR_SOCKET',
      ].includes(code)
    )
      return code;
  }
}
