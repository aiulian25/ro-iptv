// One process per data directory (claimDataDir in server/lib/store.js).
//
// The store's write queues serialise writers only inside one process. Two instances
// on one volume — two containers, or two deploy directories pointed at the same
// volume — lost ~42% of updates with no error at all. Ownership is a Unix socket in
// the data directory, which stops answering the moment its owner dies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const TEMP_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'ro-iptv-owner-'));
process.env.DATA_DIR = TEMP_DATA_DIR;
const { claimDataDir, DATA_DIR_IN_USE } = await import('../lib/store.js');
const OWNER_SOCKET = path.join(TEMP_DATA_DIR, '.owner.sock');
const CHILD_TIMEOUT_MS = 10000;
test.after(() => fs.rm(TEMP_DATA_DIR, { recursive: true, force: true }));

async function runNode(args, env = {}) {
  const child = spawn(process.execPath, args, {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    signal: AbortSignal.timeout(CHILD_TIMEOUT_MS),
    killSignal: 'SIGKILL',
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const [code] = await once(child, 'exit');
  return { code, output };
}

test('a live owner keeps out a second claim and a second server', async (t) => {
  const owner = await claimDataDir();
  t.after(() => owner.close());

  await assert.rejects(claimDataDir(), { code: DATA_DIR_IN_USE });

  const second = await runNode([new URL('../index.js', import.meta.url).pathname], {
    DATA_DIR: TEMP_DATA_DIR,
    PORT: '0',
    AUTH_PASSWORD: '',
    AUTH_SESSION_SECRET: '',
    EPG_URL: '',
    EPG_SIDECAR_URL: '',
    M3U_URL: '',
    REFRESH_INTERVAL_MINUTES: '0',
    RATE_LIMIT_DISABLED: '1',
  });
  assert.equal(second.code, 1, second.output);
  assert.match(second.output, /another RO-IPTV instance is using this data directory/);
});

test('an owner killed outright does not block the next start', async () => {
  const crashed = await runNode(['-e',
    `require('net').createServer().listen(${JSON.stringify(OWNER_SOCKET)}, () => process.kill(process.pid, 'SIGKILL'))`]);
  assert.equal(crashed.code, null, crashed.output);
  assert.ok((await fs.lstat(OWNER_SOCKET)).isSocket(), 'the dead owner left its socket behind');

  const owner = await claimDataDir();
  owner.close();
});

// libuv silently truncates a socket path longer than sun_path: the marker landed outside
// the data directory, where the next start could not clear it after a crash and so
// refused to run at all.
test('a data directory too long for a socket path never locks out the next start', async (t) => {
  const longDataDir = path.join(TEMP_DATA_DIR, 'a-deeply-nested-deploy-directory-'.repeat(3));
  const storeUrl = new URL('../lib/store.js', import.meta.url).href;
  const crashed = await runNode(['--input-type=module', '-e',
    `const { claimDataDir } = await import(${JSON.stringify(storeUrl)}); await claimDataDir(); process.kill(process.pid, 'SIGKILL');`],
  { DATA_DIR: longDataDir });
  assert.equal(crashed.code, null, crashed.output);

  process.env.DATA_DIR = longDataDir;
  t.after(() => { process.env.DATA_DIR = TEMP_DATA_DIR; });
  const store = await import(`../lib/store.js?long-path=${Date.now()}`);
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));

  assert.equal(await store.claimDataDir(), null);
  assert.match(warnings[0], /too long/);
  const strays = (await fs.readdir(TEMP_DATA_DIR, { withFileTypes: true })).filter((entry) => entry.isSocket());
  assert.deepEqual(strays.map((entry) => entry.name), []);
});
