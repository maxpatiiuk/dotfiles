import { createReadStream } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  createDistribution,
  platform,
  quality,
  type DistributionOptions,
} from './distribution.ts';
import { reportFailure } from './failure-report.ts';

export async function startServer({
  port = 48002,
  dataDir,
  upstreamUrl,
  fetchImpl,
  patchRevision,
  signal,
  logger = console,
  report,
}: DistributionOptions & { port?: number; report: typeof reportFailure }) {
  if (typeof report !== 'function') {
    throw new Error('A failure reporter is required');
  }
  const lifetime = new AbortController();
  signal = signal
    ? AbortSignal.any([signal, lifetime.signal])
    : lifetime.signal;
  const distribution = await createDistribution({
    dataDir,
    upstreamUrl,
    fetchImpl,
    patchRevision,
    signal,
    logger,
    report,
  });
  const server = http.createServer((request, response) => {
    handleRequest(
      server,
      distribution,
      request,
      response,
      logger,
      report,
      signal,
    ).catch(async (error: unknown) => {
      logger.error('VS Code patch service request failed:', error);
      if (!signal?.aborted) {
        await report('VS Code patch service request failed', error);
      }
      if (!response.headersSent) {
        response.writeHead(500, {
          'Content-Type': 'text/plain; charset=utf-8',
        });
        response.end('Patch service error; see its log.\n');
      } else {
        response.destroy(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    });
  });
  server.once('close', () => lifetime.abort());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  return { server, distribution };
}

async function handleRequest(
  server: http.Server,
  distribution: Awaited<ReturnType<typeof createDistribution>>,
  request: http.IncomingMessage,
  response: http.ServerResponse,
  logger: Pick<Console, 'error'>,
  report: typeof reportFailure,
  signal?: AbortSignal,
) {
  const port = getPort(server);
  if (
    request.headers.host !== `127.0.0.1:${port}` &&
    request.headers.host !== `localhost:${port}`
  ) {
    response.writeHead(400).end('Invalid host.\n');
    return;
  }
  if (request.headers['sec-fetch-site'] === 'cross-site') {
    response.writeHead(403).end('Cross-site requests are not allowed.\n');
    return;
  }
  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET' }).end('Method not allowed.\n');
    return;
  }
  if (request.url === '/status') {
    sendJson(response, 200, distribution.getStatus());
    return;
  }
  if (request.url === `/api/latest/${platform}/${quality}`) {
    try {
      sendJson(response, 200, await distribution.latest());
    } catch {
      response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(
        'VS Code patch preparation failed; see the service log and /status.\n',
      );
    }
    return;
  }
  const match = new RegExp(
    `^/commit:([a-f0-9]{40})/${platform}/${quality}$`,
  ).exec(request.url ?? '');
  if (!match) {
    response.writeHead(404).end('Not found.\n');
    return;
  }
  const archive = await distribution.archive(match[1]);
  if (!archive) {
    response.writeHead(404).end('This release has not been prepared.\n');
    return;
  }
  response.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Length': archive.size,
  });
  const stream = createReadStream(archive.file);
  stream.on('error', (error) => {
    logger.error('Could not stream patched VS Code archive:', error);
    void report('Could not stream patched VS Code archive', error);
    response.destroy(error);
  });
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}

function getPort(server: http.Server): number {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Patch service is not listening on a TCP port');
  }
  return address.port;
}

function sendJson(response: http.ServerResponse, code: number, value: object) {
  response.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '48002' },
      'data-dir': {
        type: 'string',
        default: path.join(os.homedir(), '.cache', 'vscode-local-patches'),
      },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log('Usage: npm start -- [--port 48002] [--data-dir <directory>]');
    return;
  }
  if (
    typeof values.port !== 'string' ||
    !/^\d+$/.test(values.port) ||
    Number(values.port) > 65535
  ) {
    throw new Error('Port must be an integer from 0 to 65535');
  }
  if (!values['data-dir']) {
    throw new Error('Data directory must not be empty');
  }
  const controller = new AbortController();
  const { server } = await startServer({
    port: Number(values.port),
    dataDir: path.resolve(values['data-dir']),
    signal: controller.signal,
    report: reportFailure,
  });
  const stop = () => {
    controller.abort();
    server.close();
    server.closeAllConnections();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.log(
    `VS Code patch service listening at http://127.0.0.1:${getPort(server)}`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().catch(async (error: unknown) => {
    console.error(error);
    await reportFailure('VS Code patch service failed to start', error);
    process.exitCode = 1;
  });
}
