import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { patchWorkbench } from '../patches.ts';

test('Quick Open scores paths without a slash only in the mind-upload web workspace', () => {
  const source = readFileSync(
    new URL('../../test/fixtures/workbench.js.txt', import.meta.url),
    'utf8',
  );
  const context = vm.createContext({});
  vm.runInContext(patchWorkbench(source), context);
  const target = join(homedir(), 'g/mind-upload');
  const folder = (path: string, scheme = 'vscode-remote') => ({
    uri: { path, scheme },
  });
  const other = folder(`${target}-other`);

  for (const [folders, input, pathScoring, literalPath] of [
    [[folder(target)], 'docs', true, false],
    [[folder(target)], '', false, false],
    [[folder(target)], 'docs/readme', true, true],
    [[other], 'docs', false, false],
    [[other], 'docs/readme', true, true],
    [[folder(target), other], 'docs', false, false],
    [[folder(target, 'file')], 'docs', false, false],
  ] as const) {
    const result = context.createQuickOpen(folders).doGetPicks(input);
    assert.deepStrictEqual(
      { ...result, lookup: { ...result.lookup } },
      { history: pathScoring, pathScoring, lookup: { input, literalPath } },
    );
  }
});
