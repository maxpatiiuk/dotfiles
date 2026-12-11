import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { patchWorkbench } from '../patches.ts';

const source = readFileSync(
  new URL('../../test/fixtures/workbench.js.txt', import.meta.url),
  'utf8',
);

test('first send can replace a missing draft backend without losing its configuration', async () => {
  const { createProvisionalSessions, ProtocolError, AgentHostError } =
    vm.runInNewContext(
      patchWorkbench(source.replaceAll('AgentHostError', 'minifiedCodes')) +
        '\n({ createProvisionalSessions, ProtocolError, AgentHostError: minifiedCodes })',
    );
  const draft = { config: { approvalMode: 'default' } };
  for (const code of [
    AgentHostError.SessionNotFound,
    AgentHostError.NotFound,
  ]) {
    const created: (typeof draft)[] = [];
    const sessions = createProvisionalSessions({
      subscribe: () => ({
        update: async () => {
          throw new ProtocolError(code);
        },
        dispose() {},
      }),
      createSession: async (input: typeof draft) => {
        created.push(input);
        return 'replacement';
      },
    });
    assert.equal(await sessions.tryRebind('stale', draft), 'replacement');
    assert.deepEqual(created, [draft]);
  }
});

test('draft rebind still surfaces unrelated and non-protocol errors', async () => {
  const { createProvisionalSessions, ProtocolError, AgentHostError } =
    vm.runInNewContext(
      patchWorkbench(source) +
        '\n({ createProvisionalSessions, ProtocolError, AgentHostError })',
    );
  for (const failure of [
    new ProtocolError(AgentHostError.PermissionDenied),
    Object.assign(new Error('Not a protocol error'), {
      code: AgentHostError.SessionNotFound,
    }),
  ]) {
    const sessions = createProvisionalSessions({
      subscribe: () => ({
        update: async () => {
          throw failure;
        },
        dispose() {},
      }),
      createSession: () => assert.fail('Unexpected draft replacement'),
    });
    await assert.rejects(
      sessions.tryRebind('stale', { config: {} }),
      (error) => error === failure,
    );
  }
});
