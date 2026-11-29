import type {
  CallExpression,
  Class,
  Expression,
  Node,
  Program,
  SpreadElement,
} from 'acorn';
import { simple } from 'acorn-walk';
import {
  exactlyOne,
  getConstructor,
  hasMethod,
  isMember,
} from '../patch-ast.ts';

/**
 * Applies preferred defaults for Find, workspace Search, Problems, and fresh
 * profile view placement.
 *
 * These defaults reduce repetitive setup in new workspaces and profiles.
 */
export function workspaceDefaultsEdits(
  tree: Program,
  classes: Class[],
  source: string,
) {
  const edits: { offset: number; end: number; text: string }[] = [];
  const replace = (node: Node, text: string) =>
    edits.push({ offset: node.start, end: node.end, text });
  const find = exactlyOne(
    classes.filter(
      (node) =>
        hasMethod(node, 'loadQueryState') && hasMethod(node, 'saveQueryState'),
    ),
    'editor find controller',
  );
  const findReads = new Map<string, CallExpression[]>();
  simple(find, {
    CallExpression(node) {
      const key = node.arguments[0];
      if (
        isMember(node.callee, 'getBoolean') &&
        isMember(node.callee.object, '_storageService') &&
        node.callee.object.object.type === 'ThisExpression' &&
        key?.type === 'Literal' &&
        (key.value === 'editor.matchCase' || key.value === 'editor.isRegex')
      ) {
        const calls = findReads.get(key.value) ?? [];
        calls.push(node);
        findReads.set(key.value, calls);
      }
    },
  });
  for (const key of ['editor.matchCase', 'editor.isRegex']) {
    const calls = findReads.get(key) ?? [];
    if (calls.length !== 2) {
      throw new Error(
        `Expected two editor find reads for ${key}, found ${calls.length}`,
      );
    }
    for (const call of calls) {
      const fallback = call.arguments[2];
      if (
        call.arguments.length !== 3 ||
        !fallback ||
        !(
          isBooleanLiteral(fallback, false) ||
          (fallback.type === 'MemberExpression' &&
            isMember(fallback, key.slice('editor.'.length)) &&
            isMember(fallback.object, '_state') &&
            fallback.object.object.type === 'ThisExpression')
        )
      ) {
        throw new Error(`Editor find fallback changed for ${key}`);
      }
      replace(fallback, 'true');
    }
  }

  const search = exactlyOne(
    classes.filter(
      (node) =>
        hasMethod(node, 'createSearchWidget') && hasMethod(node, 'saveState'),
    ),
    'workspace search view',
  );
  for (const flag of ['regex', 'caseSensitive']) {
    const matches: Expression[] = [];
    simple(search, {
      BinaryExpression(node) {
        const left = node.left;
        if (
          node.operator === '===' &&
          isBooleanLiteral(node.right, true) &&
          left.type === 'ChainExpression' &&
          isMember(left.expression, flag) &&
          isMember(left.expression.object, 'query') &&
          isMember(left.expression.object.object, 'viewletState') &&
          left.expression.object.object.object.type === 'ThisExpression'
        ) {
          matches.push(left);
        }
      },
    });
    const read = exactlyOne(matches, `workspace search ${flag} default`);
    replace(read, `(${source.slice(read.start, read.end)} ?? true)`);
  }

  const activeFiles: Expression[] = [];
  simple(tree, {
    Property(node) {
      const value = node.value;
      if (
        node.key.type === 'Identifier' &&
        node.key.name === 'activeFile' &&
        value.type === 'UnaryExpression' &&
        value.operator === '!' &&
        value.argument.type === 'UnaryExpression' &&
        value.argument.operator === '!' &&
        isMember(value.argument.argument, 'activeFile') &&
        isMember(value.argument.argument.object, 'panelState') &&
        value.argument.argument.object.object.type === 'ThisExpression'
      ) {
        activeFiles.push(value);
      }
    },
  });
  replace(
    exactlyOne(activeFiles, 'Problems active-file default'),
    '(this.panelState.activeFile ?? true)',
  );

  const chatBindings: string[] = [];
  simple(tree, {
    VariableDeclarator(node) {
      if (
        node.id.type === 'Identifier' &&
        node.init?.type === 'Literal' &&
        node.init.value === 'workbench.panel.chat'
      ) {
        chatBindings.push(node.id.name);
      }
    },
  });
  const chatBinding = exactlyOne(chatBindings, 'Chat container identifier');
  for (const [name, original] of [
    ['Chat', 2],
    ['Problems', 1],
  ] as const) {
    const locations: Node[] = [];
    simple(tree, {
      CallExpression(node) {
        if (
          !isMember(node.callee, 'registerViewContainer') ||
          node.arguments[0]?.type !== 'ObjectExpression'
        ) {
          return;
        }
        const id = node.arguments[0].properties.find(
          (property) =>
            property.type === 'Property' &&
            property.key.type === 'Identifier' &&
            property.key.name === 'id',
        );
        if (
          id?.type !== 'Property' ||
          !(name === 'Chat'
            ? id.value.type === 'Identifier' && id.value.name === chatBinding
            : id.value.type === 'MemberExpression' &&
              isMember(id.value, 'MARKERS_CONTAINER_ID'))
        ) {
          return;
        }
        const target = node.arguments[1];
        if (target?.type !== 'Literal' || target.value !== original) {
          throw new Error(`${name} default container location changed`);
        }
        locations.push(target);
      },
    });
    exactlyOne(locations, `${name} container registration`);
  }
  const views = exactlyOne(
    classes.filter(
      (node) =>
        hasMethod(node, 'getStoredViewCustomizationsValue') &&
        hasMethod(node, 'migrateToViewsCustomizationsStorage'),
    ),
    'view descriptor service',
  );
  const constructor = getConstructor(views);
  const locations: Node[] = [];
  if (constructor) {
    simple(constructor.value.body, {
      AssignmentExpression(node) {
        if (
          node.left.type === 'MemberExpression' &&
          isMember(node.left, 'viewContainersCustomLocations') &&
          node.left.object.type === 'ThisExpression'
        ) {
          locations.push(node);
        }
      },
    });
  }
  const initialization = exactlyOne(locations, 'view location initialization');
  // Seed through the owning service before it loads its maps; never reinterpret an existing layout.
  edits.push({
    offset: initialization.start,
    end: initialization.start,
    text: `(!this.isSessionsWindow && this.getStoredViewCustomizationsValue() === '{}' && (this.viewCustomizations = {
  viewContainerLocations: { 'workbench.panel.chat': 0, 'workbench.panel.markers': 2 },
  viewLocations: {}, viewContainerBadgeEnablementStates: {}
})),`,
  });
  return edits;
}

function isBooleanLiteral(
  node: Expression | SpreadElement,
  value: boolean,
): boolean {
  return (
    (node.type === 'Literal' && node.value === value) ||
    (node.type === 'UnaryExpression' &&
      node.operator === '!' &&
      node.argument.type === 'Literal' &&
      !node.argument.value === value)
  );
}
