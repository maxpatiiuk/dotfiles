import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { activate } from './activate.ts';
import { getPatchRevision } from './patches.ts';

test('failed preparation leaves launchd and installed plists untouched', async () => {
  const commands: string[] = [];
  await assert.rejects(
    activate({
      prepare: async () => {
        throw new Error('Invalid archive');
      },
      run: async (command) => {
        commands.push(command);
        return '';
      },
    }),
    /Invalid archive/,
  );
  assert.deepEqual(commands, []);
});

test('activation replaces installer symlinks and verifies the patch service before stopping serve-web', async (t) => {
  const fixture = await setup(t);
  await activate(fixture.options);
  const revision = getPatchRevision();
  assert.deepEqual(fixture.operations, [
    'prepare',
    '-lint',
    '-lint',
    'print patches',
    'enable patches',
    'bootstrap patches',
    'ready patches',
    'print serve-web',
    'bootout serve-web',
    'enable serve-web',
    'bootstrap serve-web',
    'ready serve-web',
  ]);
  const patchPlist = await readFile(
    path.join(fixture.agents, 'uk.patii.max.vscode-patches.plist'),
    'utf8',
  );
  const webPlist = await readFile(
    path.join(fixture.agents, 'uk.patii.max.vscode-serve-web.plist'),
    'utf8',
  );
  assert.ok(patchPlist.includes(`vscode-patches-primary-${revision}"`));
  assert.ok(!webPlist.includes('--cli-data-dir'));
  assert.deepEqual(
    [
      await readFile(fixture.original, 'utf8'),
      await readFile(fixture.keyHalf, 'utf8'),
      await readdir(fixture.cliRoot),
      (await readdir(fixture.agents)).sort(),
    ],
    [
      'original plist',
      'existing-key-half',
      ['serve-web-key-half'],
      [
        'uk.patii.max.vscode-patches.plist',
        'uk.patii.max.vscode-serve-web.plist',
      ],
    ],
  );
});

test('a mismatched patch service revision does not restart the primary server', async (t) => {
  const fixture = await setup(t, 'old-revision');
  await assert.rejects(activate(fixture.options), /different revision/);
  assert.deepEqual(
    [
      fixture.operations.includes('bootout serve-web'),
      (await readdir(fixture.cliRoot)).sort(),
      await readFile(
        path.join(fixture.agents, 'uk.patii.max.vscode-serve-web.plist'),
        'utf8',
      ),
    ],
    [false, ['serve-web', 'serve-web-key-half'], 'original plist'],
  );
});

test('retries bootstrap after bootout when launchd returns transient I/O error', async (t) => {
  const fixture = await setup(t);
  let bootstrapFailures = 0;
  await activate({
    ...fixture.options,
    run: async (command, args) => {
      if (
        command === '/bin/launchctl' &&
        args[0] === 'bootstrap' &&
        args[2]?.includes('vscode-serve-web') &&
        bootstrapFailures++ === 0
      ) {
        throw Object.assign(new Error('Bootstrap failed: 5'), { code: 5 });
      }
      return fixture.options.run(command, args);
    },
  });
  assert.equal(bootstrapFailures, 2);
});

async function setup(t: TestContext, servedRevision = getPatchRevision()) {
  const home = await mkdtemp(path.join(tmpdir(), 'vscode-activation-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const agents = path.join(home, 'Library/LaunchAgents');
  await mkdir(agents, { recursive: true });
  const cliRoot = path.join(
    home,
    'Documents/code/code-portable-data/.vscode/cli',
  );
  const serveWebCache = path.join(cliRoot, 'serve-web');
  await mkdir(path.join(serveWebCache, 'commit123'), { recursive: true });
  const keyHalf = path.join(cliRoot, 'serve-web-key-half');
  await writeFile(keyHalf, 'existing-key-half');
  const original = path.join(home, 'original.plist');
  await writeFile(original, 'original plist');
  for (const label of ['vscode-patches', 'vscode-serve-web']) {
    await symlink(original, path.join(agents, `uk.patii.max.${label}.plist`));
  }
  const operations: string[] = [];
  return {
    agents,
    cliRoot,
    keyHalf,
    original,
    operations,
    options: {
      home,
      prepare: async (dataDir: string) => {
        assert.equal(
          dataDir,
          path.join(
            home,
            '.cache',
            `vscode-patches-primary-${getPatchRevision()}`,
          ),
        );
        operations.push('prepare');
      },
      run: async (command: string, args: string[]) => {
        if (command === '/usr/bin/curl') {
          const patchService = args.at(-1)?.endsWith('/status');
          operations.push(`ready ${patchService ? 'patches' : 'serve-web'}`);
          return JSON.stringify({ patchRevision: servedRevision });
        }
        if (command === '/bin/launchctl') {
          const patchService = args.at(-1)?.includes('vscode-patches');
          operations.push(
            `${args[0]} ${patchService ? 'patches' : 'serve-web'}`,
          );
          if (args[0] === 'print' && patchService) {
            throw Object.assign(new Error('Service not found'), { code: 113 });
          }
        } else {
          operations.push(args[0]);
        }
        return '';
      },
    },
  };
}
