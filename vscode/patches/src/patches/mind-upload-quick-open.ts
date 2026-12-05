import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Class, Identifier } from 'acorn';
import { simple } from 'acorn-walk';
import { exactlyOne, hasMethod, isMember } from '../patch-ast.ts';

export function mindUploadQuickOpenEdits(classes: Class[]) {
  const provider = exactlyOne(
    classes.filter(
      (node) =>
        hasMethod(node, 'getEditorHistoryPicks') &&
        hasMethod(node, 'getRelativePathFileResults'),
    ),
    'Quick Open provider',
  );

  const historyQueries: Identifier[] = [];
  const fileQueries: Identifier[] = [];
  simple(provider, {
    CallExpression(node) {
      const query = node.arguments[0];
      if (query?.type !== 'Identifier') return;
      if (
        isMember(node.callee, 'getEditorHistoryPicks') &&
        node.callee.object.type === 'ThisExpression'
      ) {
        historyQueries.push(query);
      }
      if (
        isMember(node.callee, 'getFilePicks') &&
        node.callee.object.type === 'ThisExpression'
      ) {
        fileQueries.push(query);
      }
    },
  });

  const history = exactlyOne(historyQueries, 'Quick Open history query');
  const files = exactlyOne(fileQueries, 'Quick Open file lookup query');
  const target = JSON.stringify(join(homedir(), 'g/mind-upload'));
  const flag = '__localQuickOpenPathScoringOnly';
  return [
    {
      offset: history.start,
      end: history.end,
      text: `((query) => {
        if (query.normalized && !query.containsPathSeparator) {
          const folders = this.contextService.getWorkspace().folders;
          if (folders.length === 1 && folders[0].uri.scheme === "vscode-remote"
            && folders[0].uri.path.replace(/\\/$/, "") === ${target}) {
            query.containsPathSeparator = query.${flag} = true;
          }
        }
        return query;
      })(${history.name})`,
    },
    {
      offset: files.start,
      end: files.end,
      // Literal path lookup must still require a separator in the input.
      text: `${files.name}.${flag} ? { ...${files.name}, containsPathSeparator: false } : ${files.name}`,
    },
  ];
}
