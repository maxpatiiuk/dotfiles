import type { CallExpression, Class, MethodDefinition } from 'acorn';
import { simple } from 'acorn-walk';
import { exactlyOne, hasMethod, isMember } from '../patch-ast.ts';

export function chatAutoScrollEdits(classes: Class[], source: string) {
  const list = exactlyOne(
    classes.filter(
      (node) =>
        hasMethod(node, 'acquireAutoScrollHold') &&
        hasMethod(node, '_withPersistedAutoScroll'),
    ),
    'chat list widget',
  );
  const hold = chatMethod(list, 'isAutoScrollHeld');
  const [statement] = hold.value.body.body;
  if (
    hold.kind !== 'get' ||
    hold.value.body.body.length !== 1 ||
    statement.type !== 'ReturnStatement' ||
    !statement.argument ||
    !isMember(statement.argument, 'isHeld') ||
    !isMember(statement.argument.object, '_autoScrollHolds') ||
    statement.argument.object.object.type !== 'ThisExpression'
  ) {
    throw new Error('Chat list auto-scroll hold changed');
  }

  const widget = exactlyOne(
    classes.filter(
      (node) =>
        hasMethod(node, 'layoutDynamicChatTreeItemMode') &&
        hasMethod(node, 'restoreViewState'),
    ),
    'chat widget',
  );
  const calls: CallExpression[] = [];
  simple(chatMethod(widget, 'layoutDynamicChatTreeItemMode').value.body, {
    CallExpression(node) {
      if (
        isMember(node.callee, 'scrollToEnd') &&
        isMember(node.callee.object, 'listWidget') &&
        node.callee.object.object.type === 'ThisExpression'
      ) {
        calls.push(node);
      }
    },
  });
  const scroll = exactlyOne(calls, 'chat dynamic layout bottom scroll');
  return [
    {
      offset: statement.argument.start,
      end: statement.argument.end,
      text: 'true',
    },
    {
      offset: scroll.start,
      end: scroll.end,
      text: `(!this.listWidget.isAutoScrollHeld && ${source.slice(scroll.start, scroll.end)})`,
    },
  ];
}

function chatMethod(node: Class, name: string): MethodDefinition {
  return exactlyOne(
    node.body.body.filter(
      (member): member is MethodDefinition =>
        member.type === 'MethodDefinition' &&
        !member.computed &&
        member.key.type === 'Identifier' &&
        member.key.name === name,
    ),
    `chat ${name} method`,
  );
}
