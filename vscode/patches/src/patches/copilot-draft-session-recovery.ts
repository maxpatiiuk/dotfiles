import type { Class, MethodDefinition } from 'acorn';
import { simple } from 'acorn-walk';
import { exactlyOne, hasMethod, isMember } from '../patch-ast.ts';

export function draftSessionRecoveryEdit(classes: Class[], source: string) {
  const service = exactlyOne(
    classes.filter(
      (node) =>
        hasMethod(node, 'tryRebind') && hasMethod(node, '_reconcileGeneration'),
    ),
    'agent host provisional session service',
  );
  const rebind = exactlyOne(
    service.body.body.filter(
      (member): member is MethodDefinition =>
        member.type === 'MethodDefinition' &&
        !member.computed &&
        member.key.type === 'Identifier' &&
        member.key.name === 'tryRebind',
    ),
    'agent host provisional session rebind method',
  );
  const edits: { offset: number; end: number; text: string }[] = [];
  simple(rebind.value.body, {
    CatchClause({ param, body }) {
      if (param?.type !== 'Identifier') {
        return;
      }
      for (const statement of body.body) {
        if (
          statement.type !== 'IfStatement' ||
          statement.consequent.type !== 'ThrowStatement' ||
          statement.consequent.argument.type !== 'Identifier' ||
          statement.consequent.argument.name !== param.name
        ) {
          continue;
        }
        const { test } = statement;
        if (
          test.type !== 'LogicalExpression' ||
          test.operator !== '||' ||
          test.left.type !== 'UnaryExpression' ||
          test.left.operator !== '!' ||
          test.left.argument.type !== 'BinaryExpression' ||
          test.left.argument.operator !== 'instanceof' ||
          test.left.argument.left.type !== 'Identifier' ||
          test.left.argument.left.name !== param.name
        ) {
          continue;
        }
        const code = test.right;
        if (
          code.type === 'BinaryExpression' &&
          code.operator === '!==' &&
          code.left.type === 'MemberExpression' &&
          isMember(code.left, 'code') &&
          code.left.object.type === 'Identifier' &&
          code.left.object.name === param.name &&
          isMember(code.right, 'NotFound') &&
          code.right.object.type === 'Identifier'
        ) {
          edits.push({
            offset: code.start,
            end: code.end,
            text: `(${source.slice(code.start, code.end)} && ${param.name}.code !== ${code.right.object.name}.SessionNotFound)`,
          });
        }
      }
    },
  });
  return exactlyOne(
    edits,
    'agent host provisional rebind missing-backend guard',
  );
}
