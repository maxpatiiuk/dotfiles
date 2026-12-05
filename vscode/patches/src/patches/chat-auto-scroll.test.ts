import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { patchWorkbench } from '../patches.ts';

test('opening and explicit navigation scroll, but streaming, new requests, and layout do not', () => {
  const source = readFileSync(
    new URL('../../test/fixtures/workbench.js.txt', import.meta.url),
    'utf8',
  );
  const context = vm.createContext({});
  vm.runInContext(patchWorkbench(source), context);
  const chat = context.createChatWidget();

  chat.open(100);
  assert.equal(chat.listWidget.scrollTop, 100);
  chat.stream(200);
  assert.equal(chat.listWidget.scrollTop, 100);
  chat.addRequest();
  assert.equal(chat.listWidget.scrollTop, 100);
  chat.layoutDynamicChatTreeItemMode();
  assert.equal(chat.listWidget.scrollTop, 100);

  chat.listWidget.scrollToEnd();
  assert.equal(chat.listWidget.scrollTop, 200);
  chat.restoreViewState(50);
  assert.equal(chat.listWidget.scrollTop, 50);
});
