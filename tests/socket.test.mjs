import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, lstat, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConnection } from 'node:net';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createSnapshotServer } from '../src/socket.mjs';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hud-ipc-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, socket: join(dir, 'pi-quota-hud/status.sock') };
}
async function connect(path, t) {
  const client = createConnection(path);
  client.on('error', () => {});
  t.after(() => client.destroy());
  await once(client, 'connect');
  return client;
}

test('Private socket streams sanitized snapshots, replays latest without alert duplication, and survives a UI disconnect', async t => {
  const f = await fixture(t), commands = [];
  const server = await createSnapshotServer(f.dir, command => commands.push(command));
  t.after(() => server.close());
  assert.equal((await lstat(f.socket)).mode & 0o777, 0o600);
  assert.equal((await lstat(join(f.dir, 'pi-quota-hud'))).mode & 0o777, 0o700);
  const first = await connect(f.socket, t);
  const received = once(first, 'data');
  server.publish({ providers: [], alerts: [{ title: 'do not replay' }] });
  assert.deepEqual(JSON.parse((await received)[0].toString()), { providers: [], alerts: [] });
  first.write('ref');
  first.write('resh\nrefresh:claude\ninterval:300\n');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(commands, ['refresh', 'refresh:claude', 'interval:300']);
  first.destroy();
  const second = createConnection(f.socket);
  t.after(() => second.destroy());
  const replay = await once(second, 'data');
  assert.deepEqual(JSON.parse(replay[0].toString()), { providers: [], alerts: [] });
});

test('Second collector cannot unlink a live service socket', async t => {
  const f = await fixture(t);
  const server = await createSnapshotServer(f.dir, () => {});
  t.after(() => server.close());
  await assert.rejects(createSnapshotServer(f.dir, () => {}), /already running/);
  const client = await connect(f.socket, t);
  const result = once(client, 'data');
  server.publish({ ok: true });
  assert.equal(JSON.parse((await result)[0].toString()).ok, true);
});

test('Socket rejects oversized input and unknown commands', async t => {
  const f = await fixture(t);
  const server = await createSnapshotServer(f.dir, () => assert.fail('Invalid command dispatched'));
  t.after(() => server.close());
  for (const input of ['shell:rm\n', 'refresh:../bad\n', 'refresh:UPPER\n', 'x'.repeat(257)]) {
    const client = await connect(f.socket, t);
    const closed = once(client, 'close');
    client.write(input);
    await closed;
  }
});

test('Socket refuses public runtime directories and ordinary files', async t => {
  const f = await fixture(t);
  const publicDir = join(f.dir, 'public');
  await mkdir(publicDir, { mode: 0o755 });
  await assert.rejects(createSnapshotServer(publicDir, () => {}), /private/);
  await mkdir(join(f.dir, 'pi-quota-hud'), { mode: 0o700 });
  await writeFile(f.socket, 'do not remove');
  await assert.rejects(createSnapshotServer(f.dir, () => {}), /non-HUD/);
});

test('Collector restart recovers an owned stale socket left by a crash', async t => {
  const f = await fixture(t);
  await mkdir(join(f.dir, 'pi-quota-hud'), { mode: 0o700 });
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    "import net from 'node:net';net.createServer().listen(process.argv[1],()=>console.log('ready'));",
    f.socket], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  await once(child.stdout, 'data');
  child.kill('SIGKILL');
  await once(child, 'exit');
  assert.ok((await lstat(f.socket)).isSocket());
  const server = await createSnapshotServer(f.dir, () => {});
  t.after(() => server.close());
  const client = await connect(f.socket, t);
  const received = once(client, 'data');
  server.publish({ restarted: true });
  assert.equal(JSON.parse((await received)[0].toString()).restarted, true);
});
