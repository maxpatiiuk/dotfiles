import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { patchWorkbench } from '../patches.ts';

test('replayed completions do not notify again, but unseen completions still notify', async () => {
  const source = readFileSync(
    new URL('../../test/fixtures/workbench.js.txt', import.meta.url),
    'utf8',
  );
  const context = vm.createContext({});
  vm.runInContext(patchWorkbench(source), context);

  let focused = false;
  const notifications: string[] = [];
  const notifier = context.createChatWindowNotifier(
    () => focused,
    (model: { sessionResource: string }) =>
      notifications.push(model.sessionResource),
  );
  const chat = { sessionResource: 'chat', lastRequest: turn('first', 10) };
  const other = { sessionResource: 'other', lastRequest: turn('first', 10) };
  const notify = (model: typeof chat) =>
    notifier._notifyIdleIfNeeded(model, true, 1);

  await Promise.all([notify(chat), notify(chat)]);
  chat.lastRequest = turn('first', 10);
  await notify(chat);
  await notify(other);
  chat.lastRequest = turn('first', 20); // The same request can finish again after being resumed.
  await notify(chat);
  chat.lastRequest = turn('first', 10);
  await notify(chat);

  focused = true;
  chat.lastRequest = turn('second', 30);
  await notify(chat);
  focused = false;
  await notify(chat);
  chat.lastRequest = turn('third', 40);
  await notify(chat);

  assert.deepEqual(notifications, ['chat', 'other', 'chat', 'chat']);
});

function turn(id: string, completionTimestamp: number) {
  return { id, response: { completionTimestamp } };
}
