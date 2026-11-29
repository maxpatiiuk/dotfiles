import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { patchWorkbench } from '../patches.ts';

const source = readFileSync(
  new URL('../../test/fixtures/workbench.js.txt', import.meta.url),
  'utf8',
);

test('continuous retries are scoped to the remote client and accelerate only when management is connected', () => {
  const renamed = source
    .replaceAll('Protocol', 'MinifiedProtocol')
    .replaceAll('defaultPolicy', 'minifiedPolicy')
    .replaceAll('connection', 'remotePipe')
    .replace('autoRestore: true', 'autoRestore: !0');
  const context = vm.createContext({});
  vm.runInContext(patchWorkbench(renamed), context);
  const listeners = new Set<() => void>();
  const connection = {
    isConnected: false,
    onDidStateChange(listener: () => void) {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
  };
  const messages: string[] = [];
  const remote = context.createRemoteService(connection, {
    info: (message: string) => messages.push(message),
  });
  const other = context.createOtherClient();
  for (const listener of listeners) {
    listener();
  }
  assert.equal(remote._protocolClient.accelerations, 0);
  connection.isConnected = true;
  for (const listener of listeners) {
    listener();
  }
  assert.deepStrictEqual(
    {
      remotePolicy: { ...remote._protocolClient._reconnectPolicy },
      otherPolicy: { ...other._reconnectPolicy },
      originalOption: remote._protocolClient.options.clientInfo,
      accelerations: remote._protocolClient.accelerations,
      messages,
    },
    {
      remotePolicy: {
        autoRestore: true,
        initialDelayMs: 1000,
        maxDelayMs: 30000,
        maxAttempts: Infinity,
      },
      otherPolicy: {
        autoRestore: true,
        initialDelayMs: 1000,
        maxDelayMs: 30000,
        maxAttempts: 10,
      },
      originalOption: 'fixture',
      accelerations: 1,
      messages: [
        '[LocalPatches] Copilot remote reconnect enabled: continuous transient retries',
      ],
    },
  );
  remote.dispose();
  assert.equal(listeners.size, 0);
  assert.doesNotThrow(() => context.createRemoteService(undefined));
});

test('rejects missing or ambiguous remote clients and changed reconnect contracts', () => {
  const remoteClass = source.slice(
    source.indexOf('class RemoteService'),
    source.indexOf('globalThis.createService'),
  );
  for (const [bundle, error] of [
    [
      source.replace(
        'this._remoteAgentService.getConnection()',
        'otherConnection()',
      ),
      /remote agent host constructor, found 0/,
    ],
    [
      source +
        remoteClass.replaceAll('RemoteService', 'DuplicateRemoteService'),
      /remote agent host constructor, found 2/,
    ],
    [
      source.replace('reconnectNow()', 'differentReconnect()'),
      /reconnect API changed/,
    ],
    [
      source.replace(
        "clientInfo: 'fixture'",
        "clientInfo: 'fixture', reconnectPolicy: {}",
      ),
      /already has a reconnect policy/,
    ],
    [
      source.replace(
        'maxAttempts: 10',
        'maxAttempts: 10, maxElapsedTimeMs: 1000',
      ),
      /Unsupported.*maxElapsedTimeMs/,
    ],
    [
      source.replace('autoRestore: true', 'autoRestore: false'),
      /enabled, bounded-backoff/,
    ],
    [
      source.replace('maxDelayMs: 30000', 'maxDelayMs: getDelay()'),
      /not a literal/,
    ],
  ] as const) {
    assert.throws(() => patchWorkbench(bundle), error);
  }
});
