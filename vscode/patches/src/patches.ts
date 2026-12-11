import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { parse, type Class } from 'acorn';
import { simple } from 'acorn-walk';
import { chatAutoScrollEdits } from './patches/chat-auto-scroll.ts';
import { chatCompletionNotificationEdits } from './patches/chat-completion-notifications.ts';
import { draftSessionRecoveryEdit } from './patches/copilot-draft-session-recovery.ts';
import {
  reconnectEdits,
  reconnectMarker,
} from './patches/copilot-remote-continuous-reconnect.ts';
import { mindUploadQuickOpenEdits } from './patches/mind-upload-quick-open.ts';
import { windowLocalSessionsEdit } from './patches/window-local-agent-sessions-sidebar.ts';
import { workspaceDefaultsEdits } from './patches/workspace-ui-defaults.ts';

export function patchWorkbench(source: string): string {
  if (source.includes(reconnectMarker)) {
    throw new Error('Workbench already contains the local patch marker');
  }

  const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const classes: Class[] = [];
  simple(tree, {
    ClassDeclaration: (node) => classes.push(node),
    ClassExpression: (node) => classes.push(node),
  });
  const edits: { offset: number; end?: number; text: string }[] = [
    ...reconnectEdits(tree, classes, source),
    draftSessionRecoveryEdit(classes, source),
    windowLocalSessionsEdit(tree, classes),
    ...workspaceDefaultsEdits(tree, classes, source),
    ...mindUploadQuickOpenEdits(classes),
    ...chatCompletionNotificationEdits(classes),
    ...chatAutoScrollEdits(classes, source),
  ];
  for (const { offset, end = offset, text } of edits.sort(
    (a, b) => b.offset - a.offset,
  )) {
    source = source.slice(0, offset) + text + source.slice(end);
  }
  return source;
}

export function getPatchRevision(): string {
  const hash = createHash('sha256');
  const patchFiles = readdirSync(new URL('./patches/', import.meta.url))
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .sort()
    .map((file) => `patches/${file}`);
  for (const file of [
    'patches.ts',
    'patch-ast.ts',
    ...patchFiles,
    '../package-lock.json',
  ]) {
    hash.update(file);
    hash.update(readFileSync(new URL(file, import.meta.url)));
  }
  return hash.digest('hex');
}
