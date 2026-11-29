import type { CallExpression, Class, MethodDefinition, Program } from 'acorn';
import { simple } from 'acorn-walk';
import { exactlyOne, isMember } from '../patch-ast.ts';

/**
 * Makes Agent Sessions Sidebar toggles local to the current workbench window rather than synced.
 */
export function windowLocalSessionsEdit(tree: Program, classes: Class[]) {
  const methods = classes.flatMap((node) =>
    node.body.body.filter(
      (member): member is MethodDefinition =>
        member.type === 'MethodDefinition' &&
        !member.computed &&
        member.key.type === 'Identifier' &&
        member.key.name === 'doUpdateConfiguredSessionsViewerOrientation',
    ),
  );
  const method = exactlyOne(methods, 'sessions sidebar orientation method');
  const calls: CallExpression[] = [];
  simple(method.value.body, {
    CallExpression(node) {
      if (
        isMember(node.callee, 'updateValue') &&
        isMember(node.callee.object, 'configurationService') &&
        node.callee.object.object.type === 'ThisExpression' &&
        node.arguments[0]?.type === 'Literal' &&
        node.arguments[0].value === 'chat.viewSessions.orientation'
      ) {
        calls.push(node);
      }
    },
  });
  const call = exactlyOne(calls, 'sessions sidebar orientation setting write');
  if (
    call.arguments.length !== 2 ||
    call.arguments[1].type === 'SpreadElement'
  ) {
    throw new Error(
      'Sessions sidebar orientation setting write already has a target or changed arguments',
    );
  }

  // Resolve the inlined ConfigurationTarget.MEMORY value from this build's enum-to-string helper.
  const targets: number[] = [];
  simple(tree, {
    SwitchStatement(node) {
      const labels = node.cases.map((branch) =>
        branch.consequent.length === 1 &&
        branch.consequent[0].type === 'ReturnStatement' &&
        branch.consequent[0].argument?.type === 'Literal'
          ? branch.consequent[0].argument.value
          : undefined,
      );
      if (
        labels.includes('WORKSPACE_FOLDER') &&
        labels.includes('USER_REMOTE')
      ) {
        const branch = node.cases[labels.indexOf('MEMORY')];
        if (
          branch?.test?.type === 'Literal' &&
          typeof branch.test.value === 'number'
        ) {
          targets.push(branch.test.value);
        }
      }
    },
  });
  const target = exactlyOne(targets, 'in-memory configuration target');
  return { offset: call.arguments[1].end, text: `,${target}` };
}
