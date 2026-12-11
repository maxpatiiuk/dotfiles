import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { platform, quality } from '../src/distribution.ts';
import { reportFailure } from '../src/failure-report.ts';
import { patchWorkbench } from '../src/patches.ts';
import { startServer } from '../src/server.ts';

interface ReleaseMetadata {
  version: string;
  name: string;
  sha256hash: string;
}

const execFileAsync = promisify(execFile);
const firstCommit = 'a'.repeat(40);
const secondCommit = 'b'.repeat(40);
const validBundle = await readFile(
  new URL('./fixtures/workbench.js.txt', import.meta.url),
  'utf8',
);

test('patch revisions ignore colocated tests but include patch modules', async (t) => {
  const root = await mkdtemp(
    path.join(fileURLToPath(new URL('.', import.meta.url)), '.revision-test-'),
  );
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(new URL('../src', import.meta.url), path.join(root, 'src'), {
    recursive: true,
  });
  await cp(
    new URL('../package-lock.json', import.meta.url),
    path.join(root, 'package-lock.json'),
  );
  const { getPatchRevision } = await import(
    pathToFileURL(path.join(root, 'src/patches.ts')).href
  );
  const initial = getPatchRevision();
  await writeFile(
    path.join(root, 'src/patches/copilot-remote-continuous-reconnect.test.ts'),
    'changed test',
  );
  assert.equal(getPatchRevision(), initial);
  await writeFile(
    path.join(root, 'src/patches/copilot-remote-continuous-reconnect.ts'),
    'changed patch',
  );
  assert.notEqual(getPatchRevision(), initial);
});

test('prepares once, preserves executable files and symlinks, and reuses the commit cache', async (t) => {
  const fixture = await setup(t);
  await fixture.setRelease(firstCommit, validBundle);

  const releases = await Promise.all([fixture.latest(), fixture.latest()]);
  assert.deepStrictEqual(
    releases.map((result) => result.body),
    [
      { version: firstCommit, name: '1.0.0' },
      { version: firstCommit, name: '1.0.0' },
    ],
  );
  assert.equal(fixture.downloads.get(firstCommit), 1);

  const response = await fetch(
    `${fixture.url}/commit:${firstCommit}/${platform}/${quality}`,
  );
  assert.equal(response.status, 200);
  const archive = path.join(fixture.root, 'downloaded.zip');
  await writeFile(archive, Buffer.from(await response.arrayBuffer()));
  const unpacked = path.join(fixture.root, 'downloaded');
  await execFileAsync('/usr/bin/unzip', ['-q', archive, '-d', unpacked]);
  const extracted = path.join(unpacked, 'vscode-server-darwin-arm64-web');
  const workbench = await readFile(
    path.join(extracted, 'out/vs/code/browser/workbench/workbench.js'),
    'utf8',
  );
  assert.match(workbench, /Copilot remote reconnect enabled/);
  assert.throws(
    () => patchWorkbench(workbench),
    /already contains the local patch marker/,
  );
  assert.equal(
    (await stat(path.join(extracted, 'bin/code-server'))).mode & 0o111,
    0o111,
  );
  assert.equal(
    await readlink(path.join(extracted, 'server-link')),
    'bin/code-server',
  );

  await fixture.setRelease(
    firstCommit,
    'changed upstream bytes that must not be downloaded',
  );
  fixture.metadata.sha256hash = fixture.originalSha;
  assert.equal((await fixture.latest()).status, 200);
  assert.equal(fixture.downloads.get(firstCommit), 1);
});

test('rejects invalid archives and patches without publishing them, then recovers', async (t) => {
  const fixture = await setup(t);
  await fixture.setRelease(firstCommit, validBundle);
  assert.equal((await fixture.latest()).status, 200);
  await assert.rejects(readFile(fixture.reportPath), { code: 'ENOENT' });

  await fixture.setRelease(secondCommit, 'class NotTheChatService {}');
  assert.equal((await fixture.latest()).status, 503);
  const firstReport = await readFile(fixture.reportPath, 'utf8');
  assert.match(firstReport, /VS Code patch preparation failed/);
  assert.match(
    firstReport,
    /Expected one editor remote agent host constructor/,
  );
  const failed = (await (await fetch(`${fixture.url}/status`)).json()) as {
    lastError: string;
  };
  assert.match(
    failed.lastError,
    /Expected one editor remote agent host constructor/,
  );
  assert.deepStrictEqual(
    await readdir(path.join(fixture.dataDir, 'releases')),
    [firstCommit],
  );
  assert.equal(
    (await fetch(`${fixture.url}/commit:${firstCommit}/${platform}/${quality}`))
      .status,
    200,
  );
  assert.equal(
    (
      await fetch(
        `${fixture.url}/commit:${secondCommit}/${platform}/${quality}`,
      )
    ).status,
    404,
  );

  await fixture.setRelease(secondCommit, validBundle);
  const actualHash = fixture.metadata.sha256hash;
  fixture.metadata.sha256hash = '0'.repeat(64);
  assert.equal((await fixture.latest()).status, 503);
  const report = await readFile(fixture.reportPath, 'utf8');
  assert.ok(report.startsWith(firstReport));
  assert.match(report, /SHA-256/);
  assert.deepStrictEqual(
    await readdir(path.join(fixture.dataDir, 'releases')),
    [firstCommit],
  );
  fixture.metadata.sha256hash = actualHash;
  assert.deepStrictEqual((await fixture.latest()).body, {
    version: secondCommit,
    name: '1.0.0',
  });
  const recovered = (await (await fetch(`${fixture.url}/status`)).json()) as {
    lastError: string | null;
  };
  assert.equal(recovered.lastError, null);
  assert.equal(await readFile(fixture.reportPath, 'utf8'), report);
});

test('requires a separate state directory for a new patch revision on the same commit', async (t) => {
  const fixture = await setup(t);
  await fixture.setRelease(firstCommit, validBundle);
  assert.equal((await fixture.latest()).status, 200);

  const other = await startServer({
    port: 0,
    dataDir: fixture.dataDir,
    upstreamUrl: fixture.upstreamUrl,
    patchRevision: 'f'.repeat(64),
    logger: fixture.logger,
    report: fixture.report,
  });
  t.after(() => closeServer(other.server));
  const otherUrl = serverUrl(other.server);
  assert.equal(
    (await fetch(`${otherUrl}/api/latest/${platform}/${quality}`)).status,
    503,
  );
  assert.equal(
    (await fetch(`${otherUrl}/commit:${firstCommit}/${platform}/${quality}`))
      .status,
    200,
  );
  assert.equal(fixture.downloads.get(firstCommit), 1);

  const fresh = await startServer({
    port: 0,
    dataDir: path.join(fixture.root, 'fresh'),
    upstreamUrl: fixture.upstreamUrl,
    patchRevision: 'f'.repeat(64),
    logger: fixture.logger,
    report: fixture.report,
  });
  t.after(() => closeServer(fresh.server));
  const freshUrl = serverUrl(fresh.server);
  assert.equal(
    (await fetch(`${freshUrl}/api/latest/${platform}/${quality}`)).status,
    200,
  );
  assert.equal(fixture.downloads.get(firstCommit), 2);
});

test('exposes service failures and rejects unrelated or cross-site requests', async (t) => {
  const fixture = await setup(t);
  await fixture.setRelease(firstCommit, validBundle);
  assert.equal((await fixture.latest()).status, 200);
  fixture.offline = true;
  assert.equal((await fixture.latest()).status, 503);
  const failed = (await (await fetch(`${fixture.url}/status`)).json()) as {
    lastError: string;
  };
  assert.match(failed.lastError, /HTTP 503/);
  assert.equal(
    (await fetch(`${fixture.url}/commit:${firstCommit}/${platform}/${quality}`))
      .status,
    200,
  );
  assert.equal((await fetch(`${fixture.url}/not-a-release`)).status, 404);
  assert.equal(
    await requestStatus(`${fixture.url}/status`, { host: 'example.com' }),
    400,
  );
  assert.equal(
    await requestStatus(`${fixture.url}/status`, {
      'sec-fetch-site': 'cross-site',
    }),
    403,
  );
  await rm(path.join(fixture.dataDir, 'releases', firstCommit, 'patched.zip'));
  assert.equal(
    (await fetch(`${fixture.url}/commit:${firstCommit}/${platform}/${quality}`))
      .status,
    500,
  );
  assert.match(
    await readFile(fixture.reportPath, 'utf8'),
    /VS Code patch service request failed[\s\S]*ENOENT/,
  );
});

test('retries DNS and partial archive failures on the first update check', async (t) => {
  let metadataRequests = 0;
  let archiveRequests = 0;
  const fixture = await setup(t, async (url, options) => {
    if (String(url).includes('/api/update/')) {
      if (++metadataRequests === 1) {
        throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
      }
    } else if (++archiveRequests === 1) {
      let sent = false;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent) {
              controller.error(
                new TypeError('terminated', {
                  cause: { code: 'UND_ERR_SOCKET' },
                }),
              );
            } else {
              sent = true;
              controller.enqueue(new Uint8Array([1, 2, 3]));
            }
          },
        }),
      );
    }
    return fetch(url, options);
  });
  await fixture.setRelease(firstCommit, validBundle);
  assert.equal((await fixture.latest()).status, 200);
  assert.equal(metadataRequests, 2);
  assert.equal(archiveRequests, 2);
  await assert.rejects(readFile(fixture.reportPath), { code: 'ENOENT' });
});

test(
  'serves a verified release through a DNS outage after restart and refreshes in the background',
  { timeout: 15_000 },
  async (t) => {
    const fixture = await setup(t);
    await fixture.setRelease(firstCommit, validBundle);
    assert.equal((await fixture.latest()).status, 200);
    await fixture.setRelease(secondCommit, validBundle);

    let offline = true;
    const reported = Promise.withResolvers<void>();
    const restarted = await startServer({
      port: 0,
      dataDir: fixture.dataDir,
      upstreamUrl: fixture.upstreamUrl,
      logger: fixture.logger,
      report: async (context, error) => {
        await fixture.report(context, error);
        reported.resolve();
      },
      fetchImpl: async (url, options) => {
        if (offline) {
          throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
        }
        return fetch(url, options);
      },
    });
    t.after(() => closeServer(restarted.server));
    t.mock.timers.enable({ apis: ['setTimeout'] });

    const url = `${serverUrl(restarted.server)}/api/latest/${platform}/${quality}`;
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.deepStrictEqual(await response.json(), {
      version: firstCommit,
      name: '1.0.0',
    });
    assert.match(
      restarted.distribution.getStatus().lastError ?? '',
      /ENOTFOUND/,
    );
    await assert.rejects(readFile(fixture.reportPath), { code: 'ENOENT' });

    t.mock.timers.tick(60_000);
    await reported.promise;
    const report = await readFile(fixture.reportPath, 'utf8');
    assert.match(report, /remains unreachable[\s\S]*ENOTFOUND/);

    offline = false;
    t.mock.timers.tick(60_000);
    while (restarted.distribution.getStatus().lastPrepared !== secondCommit) {
      await delay(20, undefined, { signal: t.signal });
    }
    assert.equal(restarted.distribution.getStatus().lastError, null);
    assert.equal(fixture.downloads.get(secondCommit), 1);
    assert.equal(await readFile(fixture.reportPath, 'utf8'), report);
  },
);

test('does not advertise a corrupted cached archive during a DNS outage', async (t) => {
  let offline = false;
  const fixture = await setup(t, async (url, options) => {
    if (offline) {
      throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
    }
    return fetch(url, options);
  });
  await fixture.setRelease(firstCommit, validBundle);
  assert.equal((await fixture.latest()).status, 200);
  const file = path.join(
    fixture.dataDir,
    'releases',
    firstCommit,
    'patched.zip',
  );
  await writeFile(file, Buffer.alloc((await stat(file)).size));
  offline = true;
  assert.equal((await fixture.latest()).status, 503);
  assert.match(await readFile(fixture.reportPath, 'utf8'), /archive SHA-256/);
});

test('does not report preparation cancelled by shutdown', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vscode-patches-abort-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const reportPath = path.join(root, 'report.md');
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const service = await startServer({
    port: 0,
    dataDir: root,
    signal: controller.signal,
    logger: { info() {}, error() {} },
    report: (context, error) => reportFailure(context, error, reportPath),
    fetchImpl: async (_input, init) => {
      const signal = init?.signal;
      assert.ok(signal);
      started.resolve();
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      });
    },
  });
  t.after(() => closeServer(service.server));
  const response = fetch(
    `${serverUrl(service.server)}/api/latest/${platform}/${quality}`,
  );
  await started.promise;
  controller.abort();
  assert.equal((await response).status, 503);
  await assert.rejects(readFile(reportPath), { code: 'ENOENT' });
});

test('requires an explicit reporter when starting the service', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vscode-patches-report-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const start = startServer(
    // @ts-expect-error Verify the runtime guard when Node strips TypeScript.
    { port: 0, dataDir: root },
  );
  await assert.rejects(
    start.then(async ({ server }) => closeServer(server)),
    /A failure reporter is required/,
  );
});

test('reports service startup failures and logs an unwritable report', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'vscode-patches-startup-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const run = (homeDir: string) =>
    execFileAsync(
      process.execPath,
      [
        fileURLToPath(new URL('../src/server.ts', import.meta.url)),
        '--port',
        'invalid',
      ],
      { env: { ...process.env, HOME: homeDir } },
    );
  await mkdir(path.join(home, 'd'));
  await assert.rejects(run(home), /Port must be an integer/);
  assert.match(
    await readFile(path.join(home, 'd', '🟥 vscode-patch.md'), 'utf8'),
    /VS Code patch service failed to start[\s\S]*Port must be an integer/,
  );

  const missingReportDirectory = path.join(home, 'other');
  await mkdir(missingReportDirectory);
  await assert.rejects(
    run(missingReportDirectory),
    /Could not write VS Code patch failure report/,
  );
});

test('reports patch module load failures during startup and activation', async (t) => {
  const root = await mkdtemp(
    path.join(await realpath(os.tmpdir()), 'vscode-patches-broken-'),
  );
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(new URL('../src', import.meta.url), path.join(root, 'src'), {
    recursive: true,
  });
  await writeFile(
    path.join(root, 'src/patches.ts'),
    'export const broken = ;\n',
  );
  const home = path.join(root, 'home');
  await mkdir(path.join(home, 'd'), { recursive: true });
  const reportPath = path.join(home, 'd', '🟥 vscode-patch.md');
  for (const [script, context] of [
    ['server.ts', 'VS Code patch service failed to start'],
    ['activate.ts', 'VS Code patch activation failed'],
  ]) {
    await assert.rejects(
      execFileAsync(process.execPath, [path.join(root, 'src', script)], {
        env: { ...process.env, HOME: home },
      }),
      /SyntaxError|ERR_INVALID_TYPESCRIPT_SYNTAX/,
    );
    assert.ok((await readFile(reportPath, 'utf8')).includes(context));
  }
});

async function setup(t: TestContext, fetchImpl?: typeof fetch) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vscode-patches-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const archives = new Map<string, Buffer>();
  const downloads = new Map<string, number>();
  let metadata: ReleaseMetadata | undefined;
  let originalSha: string | undefined;
  let offline = false;
  const upstream = http.createServer((request, response) => {
    if (offline) {
      response.writeHead(503).end('offline');
    } else if (request.url === `/api/update/${platform}/${quality}/latest`) {
      response
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(metadata));
    } else {
      const match = /^\/commit:([a-f0-9]{40})\//.exec(request.url ?? '');
      const archive = match && archives.get(match[1]);
      if (!archive) {
        response.writeHead(404).end();
        return;
      }
      downloads.set(match[1], (downloads.get(match[1]) || 0) + 1);
      response
        .writeHead(200, { 'Content-Length': archive.length })
        .end(archive);
    }
  });
  await listen(upstream);
  t.after(() => closeServer(upstream));
  const upstreamUrl = serverUrl(upstream);
  const dataDir = path.join(root, 'state');
  const logger = { info() {}, error() {} };
  const reportPath = path.join(root, '🟥 vscode-patch.md');
  const report = (context: string, error: unknown) =>
    reportFailure(context, error, reportPath);
  const service = await startServer({
    port: 0,
    dataDir,
    upstreamUrl,
    fetchImpl,
    logger,
    report,
  });
  t.after(() => closeServer(service.server));
  const url = serverUrl(service.server);
  return {
    root,
    downloads,
    upstreamUrl,
    dataDir,
    logger,
    report,
    reportPath,
    url,
    set offline(value: boolean) {
      offline = value;
    },
    get metadata() {
      assert.ok(metadata);
      return metadata;
    },
    get originalSha() {
      assert.ok(originalSha);
      return originalSha;
    },
    async setRelease(commit: string, bundle: string) {
      const archive = await createArchive(root, commit, bundle);
      const sha256hash = createHash('sha256').update(archive).digest('hex');
      archives.set(commit, archive);
      metadata = { version: commit, name: '1.0.0', sha256hash };
      originalSha ??= sha256hash;
    },
    async latest() {
      const response = await fetch(`${url}/api/latest/${platform}/${quality}`);
      return {
        status: response.status,
        body: response.ok ? await response.json() : await response.text(),
      };
    },
  };
}

async function createArchive(
  root: string,
  commit: string,
  bundle: string,
): Promise<Buffer> {
  const directory = await mkdtemp(path.join(root, 'archive-'));
  const serverRoot = path.join(directory, 'vscode-server-darwin-arm64-web');
  await mkdir(path.join(serverRoot, 'out/vs/code/browser/workbench'), {
    recursive: true,
  });
  await mkdir(path.join(serverRoot, 'bin'), { recursive: true });
  await writeFile(
    path.join(serverRoot, 'product.json'),
    JSON.stringify({ commit, quality }),
  );
  await writeFile(
    path.join(serverRoot, 'out/vs/code/browser/workbench/workbench.js'),
    bundle,
  );
  await writeFile(
    path.join(serverRoot, 'bin/code-server'),
    '#!/bin/sh\nexit 0\n',
  );
  await chmod(path.join(serverRoot, 'bin/code-server'), 0o755);
  await symlink('bin/code-server', path.join(serverRoot, 'server-link'));
  const file = path.join(directory, 'fixture.zip');
  await execFileAsync(
    '/usr/bin/zip',
    ['-q', '-r', '-y', file, path.basename(serverRoot)],
    { cwd: directory },
  );
  return readFile(file);
}

async function listen(server: http.Server) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
}

async function closeServer(server: http.Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

async function requestStatus(
  url: string,
  headers: Record<string, string>,
): Promise<number> {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers }, (response) => {
        response.resume();
        assert.ok(response.statusCode !== undefined);
        resolve(response.statusCode);
      })
      .on('error', reject);
  });
}

function serverUrl(server: http.Server): string {
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}`;
}
