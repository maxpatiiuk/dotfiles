import { appendFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

export async function reportFailure(
  context: string,
  error: unknown,
  reportPath = path.join(homedir(), 'd', '🟥 vscode-patch.md'),
): Promise<void> {
  const timestamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const message = error instanceof Error ? error.message : String(error);
  try {
    await appendFile(
      reportPath,
      `\n## ${timestamp} UTC — ${context}\n\n${message}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
  } catch (reportError) {
    console.error(
      `Could not write VS Code patch failure report (${reportPath}):`,
      reportError,
    );
  }
}
