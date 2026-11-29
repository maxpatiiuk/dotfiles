import type {
  Class,
  ClassDeclaration,
  Expression,
  ObjectExpression,
  Program,
} from 'acorn';
import {
  constructorAssignments,
  constructorEnd,
  exactlyOne,
  getConstructor,
  hasMethod,
  isMember,
} from '../patch-ast.ts';

export const reconnectMarker =
  '[LocalPatches] Copilot remote reconnect enabled: continuous transient retries';

/**
 * Workaround for https://github.com/microsoft/vscode/issues/344932 to
 * keep retrying Agent Host connection rather than give up.
 */
export function reconnectEdits(
  tree: Program,
  classes: Class[],
  source: string,
) {
  const matches = classes.flatMap((node) => {
    const constructor = getConstructor(node);
    if (
      !constructor ||
      !hasMethod(node, '_connect') ||
      !hasMethod(node, 'startAgentHost')
    ) {
      return [];
    }
    return constructor.value.body.body.flatMap((statement) =>
      statement.type === 'VariableDeclaration'
        ? statement.declarations.flatMap((declaration) => {
            const init = declaration.init;
            return declaration.id.type === 'Identifier' &&
              init?.type === 'CallExpression' &&
              isMember(init.callee, 'getConnection') &&
              isMember(init.callee.object, '_remoteAgentService') &&
              init.callee.object.object.type === 'ThisExpression'
              ? [{ constructor, connection: declaration.id.name }]
              : [];
          })
        : [],
    );
  });
  const { constructor, connection } = exactlyOne(
    matches,
    'editor remote agent host constructor',
  );
  const registered = constructorAssignments(constructor).get('_protocolClient');
  if (
    registered?.type !== 'CallExpression' ||
    !isMember(registered.callee, '_register') ||
    registered.callee.object.type !== 'ThisExpression' ||
    registered.arguments.length !== 1
  ) {
    throw new Error('Remote agent host protocol client registration changed');
  }
  const create = registered.arguments[0];
  if (
    create.type !== 'CallExpression' ||
    !isMember(create.callee, 'createInstance') ||
    create.arguments.length !== 4 ||
    create.arguments[0].type !== 'Identifier' ||
    create.arguments[3].type !== 'ObjectExpression'
  ) {
    throw new Error(
      'Remote agent host protocol client constructor options changed',
    );
  }
  const options = create.arguments[3];
  if (
    options.properties.some(
      (property) =>
        property.type !== 'Property' ||
        property.computed ||
        property.key.type !== 'Identifier' ||
        property.key.name === 'reconnectPolicy',
    )
  ) {
    throw new Error(
      'Remote agent host already has a reconnect policy or unrecognized options',
    );
  }
  const protocol = topLevelBinding(tree, create.arguments[0].name);
  if (
    (protocol.type !== 'ClassExpression' &&
      protocol.type !== 'ClassDeclaration') ||
    !hasMethod(protocol, 'reconnectNow') ||
    !hasMethod(protocol, '_scheduleReconnect')
  ) {
    throw new Error('Remote agent host protocol client reconnect API changed');
  }
  const protocolConstructor = getConstructor(protocol);
  const policy =
    protocolConstructor &&
    constructorAssignments(protocolConstructor).get('_reconnectPolicy');
  if (
    policy?.type !== 'LogicalExpression' ||
    policy.operator !== '??' ||
    policy.right.type !== 'Identifier' ||
    policy.left.type !== 'ChainExpression' ||
    !isMember(policy.left.expression, 'reconnectPolicy')
  ) {
    throw new Error('Agent host default reconnect policy lookup changed');
  }
  const defaults = topLevelBinding(tree, policy.right.name);
  if (defaults.type !== 'ObjectExpression') {
    throw new Error(
      'Agent host default reconnect policy is not an object literal',
    );
  }
  const continuousPolicy = continuousReconnectPolicy(defaults, source);
  return [
    {
      offset: options.start + 1,
      text: `reconnectPolicy: ${continuousPolicy},`,
    },
    {
      offset: constructorEnd(constructor),
      text: `\n;this._register(${connection}.onDidStateChange(() => {
  if (${connection}.isConnected) {
    this._protocolClient.reconnectNow();
  }
}));
this._logService.info(${JSON.stringify(reconnectMarker)});
\n`,
    },
  ];
}

function continuousReconnectPolicy(
  policy: ObjectExpression,
  source: string,
): string {
  const values = new Map<string, number | boolean>();
  let maxAttempts: Expression | undefined;
  for (const property of policy.properties) {
    if (
      property.type !== 'Property' ||
      property.computed ||
      property.key.type !== 'Identifier' ||
      property.kind !== 'init' ||
      property.method ||
      property.shorthand
    ) {
      throw new Error(
        'Agent host reconnect policy contains a non-literal property',
      );
    }
    const name = property.key.name;
    const value = property.value;
    if (
      ![
        'autoRestore',
        'initialDelayMs',
        'maxDelayMs',
        'maxAttempts',
        'jitter',
      ].includes(name) ||
      values.has(name)
    ) {
      throw new Error(
        `Unsupported agent host reconnect policy property: ${name}`,
      );
    }
    if (
      value.type === 'Literal' &&
      (typeof value.value === 'number' || typeof value.value === 'boolean')
    ) {
      values.set(name, value.value);
    } else if (
      value.type === 'UnaryExpression' &&
      value.operator === '!' &&
      value.argument.type === 'Literal'
    ) {
      values.set(name, !value.argument.value);
    } else {
      throw new Error(
        `Agent host reconnect policy value is not a literal: ${name}`,
      );
    }
    if (name === 'maxAttempts') {
      maxAttempts = value;
    }
  }
  const initialDelay = values.get('initialDelayMs');
  const maxDelay = values.get('maxDelayMs');
  const attempts = values.get('maxAttempts');
  if (
    values.get('autoRestore') !== true ||
    typeof initialDelay !== 'number' ||
    !Number.isFinite(initialDelay) ||
    initialDelay <= 0 ||
    typeof maxDelay !== 'number' ||
    !Number.isFinite(maxDelay) ||
    maxDelay < initialDelay ||
    typeof attempts !== 'number' ||
    !Number.isSafeInteger(attempts) ||
    attempts <= 0 ||
    !maxAttempts ||
    (values.has('jitter') && typeof values.get('jitter') !== 'boolean')
  ) {
    throw new Error(
      'Agent host reconnect policy no longer has enabled, bounded-backoff retries',
    );
  }
  // Copy this build's defaults without changing the policy shared by other clients.
  // Use an expression for Infinity so a minified binding cannot shadow it.
  return (
    source.slice(policy.start, maxAttempts.start) +
    '(1 / 0)' +
    source.slice(maxAttempts.end, policy.end)
  );
}

function topLevelBinding(tree: Program, name: string) {
  const matches: (Expression | ClassDeclaration)[] = [];
  for (const statement of tree.body) {
    if (statement.type === 'ClassDeclaration' && statement.id?.name === name) {
      matches.push(statement);
    } else if (statement.type === 'VariableDeclaration') {
      for (const declaration of statement.declarations) {
        if (
          declaration.id.type === 'Identifier' &&
          declaration.id.name === name &&
          declaration.init
        ) {
          matches.push(declaration.init);
        }
      }
    }
  }
  return exactlyOne(matches, `top-level binding ${name}`);
}
