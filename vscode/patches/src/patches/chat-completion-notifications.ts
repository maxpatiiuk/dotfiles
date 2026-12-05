import type { Class, MethodDefinition } from 'acorn';
import { exactlyOne, hasMethod, isMember } from '../patch-ast.ts';

export function chatCompletionNotificationEdits(classes: Class[]) {
  const notifier = exactlyOne(
    classes.filter(
      (node) =>
        hasMethod(node, '_trackModel') &&
        hasMethod(node, '_notifyIdleIfNeeded') &&
        hasMethod(node, '_clearNotification'),
    ),
    'chat window notifier',
  );
  const method = exactlyOne(
    notifier.body.body.filter(
      (member): member is MethodDefinition =>
        member.type === 'MethodDefinition' &&
        !member.computed &&
        member.key.type === 'Identifier' &&
        member.key.name === '_notifyIdleIfNeeded',
    ),
    'chat completion notification method',
  );
  const [model, , watchingSince] = method.value.params;
  if (model?.type !== 'Identifier' || watchingSince?.type !== 'Identifier') {
    throw new Error('Chat completion notification parameters changed');
  }
  const focusCheck = exactlyOne(
    method.value.body.body.filter(
      (statement) =>
        statement.type === 'VariableDeclaration' &&
        statement.declarations.some(
          ({ init }) =>
            init?.type === 'CallExpression' &&
            isMember(init.callee, 'hasFocus') &&
            isMember(init.callee.object, 'document'),
        ),
    ),
    'chat completion notification focus check',
  );

  return [
    {
      offset: notifier.body.start + 1,
      text: '#localHandledChatCompletions = new WeakMap();',
    },
    {
      offset: focusCheck.start,
      // A reconnect can replay the same request into the still-watched model.
      text: `{
        const request = ${model.name}.lastRequest;
        const completedAt = request?.response?.completionTimestamp;
        if (completedAt === undefined || completedAt < ${watchingSince.name}) return;
        let handled = this.#localHandledChatCompletions.get(${model.name});
        if (!handled) this.#localHandledChatCompletions.set(${model.name}, handled = new Map());
        if (completedAt <= (handled.get(request.id) ?? -Infinity)) return;
        handled.set(request.id, completedAt);
      }
      `,
    },
  ];
}
