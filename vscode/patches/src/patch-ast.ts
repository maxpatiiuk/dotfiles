import type {
  Class,
  Expression,
  MemberExpression,
  MethodDefinition,
  Super,
} from 'acorn';

export function getConstructor(node: Class): MethodDefinition | undefined {
  return node.body.body.find(
    (member): member is MethodDefinition =>
      member.type === 'MethodDefinition' && member.kind === 'constructor',
  );
}

export function hasMethod(node: Class, name: string): boolean {
  return node.body.body.some(
    (member) =>
      member.type === 'MethodDefinition' &&
      !member.computed &&
      member.key.type === 'Identifier' &&
      member.key.name === name,
  );
}

export function constructorAssignments(
  constructor: MethodDefinition,
): Map<string, Expression | null> {
  const assignments = new Map<string, Expression | null>();
  for (const statement of constructor.value.body.body) {
    if (statement.type !== 'ExpressionStatement') {
      continue;
    }
    for (const expression of flattenSequence(statement.expression)) {
      const member =
        expression.type === 'AssignmentExpression' &&
        expression.operator === '=' &&
        expression.left;
      if (
        member &&
        member.type === 'MemberExpression' &&
        !member.computed &&
        member.object.type === 'ThisExpression' &&
        member.property.type === 'Identifier'
      ) {
        const name = member.property.name;
        assignments.set(name, assignments.has(name) ? null : expression.right);
      }
    }
  }
  return assignments;
}

export function isMember(
  node: Expression | Super,
  property: string,
): node is MemberExpression {
  return (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.property.type === 'Identifier' &&
    node.property.name === property
  );
}

export function constructorEnd(constructor: MethodDefinition): number {
  if (constructor.value.body.body.at(-1)?.type === 'ReturnStatement') {
    throw new Error('Constructor returns before the patch location');
  }
  return constructor.value.body.end - 1;
}

export function exactlyOne<T>(matches: T[], description: string): T {
  if (matches.length !== 1) {
    throw new Error(`Expected one ${description}, found ${matches.length}`);
  }
  return matches[0];
}

function flattenSequence(expression: Expression): Expression[] {
  if (expression.type !== 'SequenceExpression') {
    return [expression];
  }
  return expression.expressions.flatMap(flattenSequence);
}
