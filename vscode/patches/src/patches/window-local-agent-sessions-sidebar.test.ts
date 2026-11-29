import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { patchWorkbench } from '../patches.ts';

const source = readFileSync(
  new URL('../../test/fixtures/workbench.js.txt', import.meta.url),
  'utf8',
);

test('sidebar toggles use the build-specific memory target while preserving layout and configuration reads', () => {
  const context = vm.createContext({});
  vm.runInContext(
    patchWorkbench(source.replace('case 8:', 'case 42:')),
    context,
  );
  const writes: [string, string, number][] = [];
  const view = context.createChatView({
    getValue: () => 'sideBySide',
    updateValue: (key: string, value: string, target: number) =>
      writes.push([key, value, target]),
  });
  view.updateConfiguredSessionsViewerOrientation('stacked');
  view.updateConfiguredSessionsViewerOrientation('sideBySide');
  view.doUpdateConfiguredSessionsViewerOrientation('stacked', {
    updateConfiguration: false,
    layout: true,
  });
  assert.deepStrictEqual(
    {
      writes,
      layouts: view.layouts,
      orientation: view.sessionsViewerOrientationConfiguration,
    },
    {
      writes: [
        ['chat.viewSessions.orientation', 'stacked', 42],
        ['chat.viewSessions.orientation', 'sideBySide', 42],
      ],
      layouts: 3,
      orientation: 'stacked',
    },
  );
});

test('rejects changed or ambiguous sidebar patch hooks', () => {
  const chatClass = source.slice(
    source.indexOf('class ChatView'),
    source.indexOf('globalThis.createChatView'),
  );
  for (const [bundle, error] of [
    [
      source.replaceAll(
        'doUpdateConfiguredSessionsViewerOrientation',
        'changedOrientationMethod',
      ),
      /orientation method, found 0/,
    ],
    [
      source + chatClass.replaceAll('ChatView', 'OtherChatView'),
      /orientation method, found 2/,
    ],
    [
      source.replace(
        "updateValue('chat.viewSessions.orientation', validated)",
        "updateValue('chat.viewSessions.orientation', validated, 2)",
      ),
      /already has a target/,
    ],
    [
      source.replace("return 'MEMORY'", "return 'CHANGED'"),
      /in-memory configuration target, found 0/,
    ],
  ] as const) {
    assert.throws(() => patchWorkbench(bundle), error);
  }
});
