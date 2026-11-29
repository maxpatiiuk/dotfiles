import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { patchWorkbench } from '../patches.ts';

const source = readFileSync(
  new URL('../../test/fixtures/workbench.js.txt', import.meta.url),
  'utf8',
);

test('fresh workspace defaults apply only when search and Problems state is missing', () => {
  const context = vm.createContext({});
  vm.runInContext(patchWorkbench(source), context);
  const snapshots = [undefined, false, true].map((saved) => {
    const find = context.createFind({
      getBoolean: (_key: string, _scope: number, fallback: boolean) =>
        saved ?? fallback,
    });
    const initial = { ...find._state };
    find.changeModel();
    return {
      initial,
      switched: { ...find._state },
      search: {
        ...context.createSearch(
          saved === undefined
            ? {}
            : { query: { regex: saved, caseSensitive: saved } },
        ),
      },
      problems: {
        ...context.createProblems(
          saved === undefined ? {} : { activeFile: saved },
        ).filters,
      },
    };
  });
  assert.deepStrictEqual(
    snapshots,
    [true, false, true].map((enabled) => ({
      initial: { matchCase: enabled, isRegex: enabled },
      switched: { matchCase: enabled, isRegex: enabled },
      search: { regex: enabled, caseSensitive: enabled, wholeWords: false },
      problems: { activeFile: enabled },
    })),
  );
  assert.deepStrictEqual(
    Object.fromEntries(context.createViews().viewContainersCustomLocations),
    {
      'workbench.panel.chat': 0,
      'workbench.panel.markers': 2,
    },
  );
});

test('workspace defaults preserve existing profile layouts and skip the Agents window', () => {
  const context = vm.createContext({});
  vm.runInContext(patchWorkbench(source), context);
  const saved = JSON.stringify({
    viewContainerLocations: { 'custom-chat': 0 },
    viewLocations: {
      'workbench.panel.markers.view': 'workbench.panel.chat',
      'workbench.panel.chat.view.copilot': 'custom-chat',
    },
  });
  assert.deepStrictEqual(
    {
      saved: context.createViews(saved).saved,
      sessions: context.createViews(undefined, true).saved,
      registrations: { ...context.locations },
    },
    {
      saved,
      sessions: undefined,
      registrations: {
        'workbench.panel.chat': 2,
        'workbench.panel.markers': 1,
      },
    },
  );
});

test('rejects incompatible workspace default hooks', () => {
  for (const [bundle, error] of [
    [
      source.replace('loadQueryState() {', 'changedLoad() {'),
      /editor find controller, found 0/,
    ],
    [
      source.replace(
        "'editor.matchCase', 1, false",
        "'editor.matchCase', 1, true",
      ),
      /Editor find fallback changed/,
    ],
    [
      source.replace('query?.regex === true', 'query?.regex !== false'),
      /search regex default, found 0/,
    ],
    [
      source.replace(
        '!!this.panelState.activeFile',
        'this.panelState.activeFile ?? false',
      ),
      /active-file default, found 0/,
    ],
    [
      source.replace('id: chatContainerId }, 2', 'id: chatContainerId }, 1'),
      /Chat default container location changed/,
    ],
  ] as const) {
    assert.throws(() => patchWorkbench(bundle), error);
  }
});
