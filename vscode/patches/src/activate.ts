import { execFile } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { createDistribution } from './distribution.ts';
import { reportFailure } from './failure-report.ts';

/** Prepares before interrupting either service; installed plists hold the cache paths. */
export async function activate({
  home = homedir(),
  run = runCommand,
  prepare = prepareRelease,
} = {}) {
  const uid = process.getuid?.();
  if (process.platform !== 'darwin' || uid === undefined) {
    throw new Error('VS Code patch activation requires macOS.');
  }
  const { getPatchRevision } = await import('./patches.ts');
  const revision = getPatchRevision();
  const dataDir = path.join(
    home,
    '.cache',
    `vscode-patches-primary-${revision}`,
  );
  await prepare(dataDir);

  const agents = path.join(home, 'Library/LaunchAgents');
  await mkdir(agents, { recursive: true });
  const stage = await mkdtemp(path.join(agents, '.vscode-patches-'));
  const labels = [
    'uk.patii.max.vscode-patches',
    'uk.patii.max.vscode-serve-web',
  ];
  const domain = `gui/${uid}`;
  try {
    for (const label of labels) {
      const template = await readFile(
        new URL(`../../../scripts/${label}.plist`, import.meta.url),
        'utf8',
      );
      const file = path.join(stage, `${label}.plist`);
      await writeFile(
        file,
        template.replaceAll('__PATCH_REVISION__', revision),
      );
      await run('/usr/bin/plutil', ['-lint', file]);
    }
    for (const label of labels) {
      const service = `${domain}/${label}`;
      let loaded = true;
      try {
        await run('/bin/launchctl', ['print', service]);
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !('code' in error) ||
          error.code !== 113
        ) {
          throw error;
        }
        loaded = false;
      }
      if (loaded) {
        await run('/bin/launchctl', ['bootout', service]);
      }
      if (label === labels[1]) {
        // Clear cached server extracts so code-tunnel fetches the new patch revision
        // while keeping the persistent CLI directory and serve-web-key-half intact.
        await rm(
          path.join(
            home,
            'Documents/code/code-portable-data/.vscode/cli/serve-web',
          ),
          { recursive: true, force: true },
        );
      }
      const file = path.join(agents, `${label}.plist`);
      // Rename replaces an existing installer symlink without changing its source.
      await rename(path.join(stage, `${label}.plist`), file);
      await run('/bin/launchctl', ['enable', service]);
      await bootstrapService(run, domain, file, loaded);
      if (label === labels[0]) {
        const status = JSON.parse(
          await run('/usr/bin/curl', [
            '--fail',
            '--silent',
            '--show-error',
            '--retry',
            '10',
            '--retry-connrefused',
            '--retry-delay',
            '1',
            '--max-time',
            '5',
            'http://127.0.0.1:48010/status',
          ]),
        );
        if (status.patchRevision !== revision) {
          throw new Error(
            'Patch service is running a different revision; web server was not restarted.',
          );
        }
      } else {
        await run('/usr/bin/curl', [
          '--fail',
          '--silent',
          '--show-error',
          '--retry',
          '10',
          '--retry-connrefused',
          '--retry-delay',
          '1',
          '--max-time',
          '30',
          'http://127.0.0.1:48000/version',
        ]);
      }
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  console.log(
    'Patched VS Code activated. Reload browser tabs with cache bypass.',
  );
}

async function bootstrapService(
  run: typeof runCommand,
  domain: string,
  file: string,
  wasLoaded: boolean,
): Promise<void> {
  const maxAttempts = wasLoaded ? 10 : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      await run('/bin/launchctl', ['bootstrap', domain, file]);
      return;
    } catch (error) {
      if (
        attempt >= maxAttempts ||
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 5
      ) {
        throw error;
      }
      // launchctl bootout can return before launchd finishes tearing down the service.
      await delay(500);
    }
  }
}

async function runCommand(command: string, args: string[]): Promise<string> {
  return (await promisify(execFile)(command, args)).stdout;
}

async function prepareRelease(dataDir: string): Promise<void> {
  const distribution = await createDistribution({ dataDir });
  await distribution.latest();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  activate().catch(async (error: unknown) => {
    console.error('VS Code patch activation failed:', error);
    await reportFailure('VS Code patch activation failed', error);
    process.exitCode = 1;
  });
}
