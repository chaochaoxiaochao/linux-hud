import { createServer, createConnection } from 'node:net';
import { mkdir, lstat, chmod, unlink } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';

export async function createSnapshotServer(runtimeDir, onCommand) {
  if (!runtimeDir || !isAbsolute(runtimeDir)) throw new Error('XDG_RUNTIME_DIR must be absolute.');
  const root = await lstat(runtimeDir);
  if (!root.isDirectory() || root.uid !== process.getuid() || (root.mode & 0o077)) {
    throw new Error('Runtime directory must be private and owned by the current user.');
  }
  const dir = join(runtimeDir, 'pi-quota-hud');
  await mkdir(dir, { mode: 0o700, recursive: true });
  return openServer(dir, onCommand);
}

async function openServer(dir, onCommand) {
  const info = await lstat(dir);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw new Error('HUD runtime directory must be private and owned by the current user.');
  }
  const path = join(dir, 'status.sock');
  let old;
  try { old = await lstat(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (old) {
    if (!old.isSocket() || old.uid !== process.getuid()) throw new Error('Refusing to replace a non-HUD socket.');
    await new Promise((resolve, reject) => {
      const probe = createConnection(path);
      probe.setTimeout(1000, () => { probe.destroy(); reject(new Error('Socket probe timed out.')); });
      probe.on('connect', () => { probe.destroy(); reject(new Error('Another HUD collector is already running.')); });
      probe.on('error', error => error.code === 'ECONNREFUSED' ? resolve() : reject(error));
    });
    const current = await lstat(path);
    if (current.ino !== old.ino || current.dev !== old.dev) throw new Error('Socket changed during startup.');
    await unlink(path);
  }
  let latest;
  const clients = new Set();
  function write(client, line) {
    if (client.writableLength + Buffer.byteLength(line) > 1024 * 1024) client.destroy();
    else client.write(line);
  }
  const server = createServer(client => {
    if (clients.size >= 8) { client.destroy(); return; }
    clients.add(client);
    client.setEncoding('utf8');
    let buffer = '';
    client.on('data', data => {
      buffer += data;
      if (buffer.length > 256) { client.destroy(); return; }
      for (let at; (at = buffer.indexOf('\n')) >= 0;) {
        const command = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        if (/^(refresh(?::[a-z][a-z0-9-]{0,31})?|alerts-on|alerts-off|interval:\d{2,4})$/.test(command)) onCommand(command);
        else { client.destroy(); return; }
      }
    });
    client.on('error', () => {});
    client.on('close', () => clients.delete(client));
    if (latest) write(client, latest);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, resolve);
  });
  await chmod(path, 0o600);
  return {
    publish(snapshot) {
      latest = `${JSON.stringify({ ...snapshot, alerts: [] })}\n`;
      for (const client of clients) write(client, latest);
    },
    async close() {
      for (const client of clients) client.destroy();
      await new Promise(resolve => server.close(resolve));
    },
  };
}
