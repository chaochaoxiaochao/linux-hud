import { cp, mkdir, readFile, writeFile, rename, rm, access } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serviceUnit } from './service-unit.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const uuid = 'pi-quota-hud@local';
const shell = spawnSync('gnome-shell', ['--version'], { encoding: 'utf8' });
if (!/GNOME Shell 42\./.test(shell.stdout || '')) throw new Error('This build supports GNOME Shell 42 only.');
const parent = join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'gnome-shell/extensions');
const destination = join(parent, uuid);
const stage = `${destination}.stage-${process.pid}`;
const backup = `${destination}.backup-${process.pid}`;
const env = {};
for (const name of ['PI_CODING_AGENT_DIR', 'PI_CLAUDE_CODE_CONFIG_DIR', 'CLAUDE_CONFIG_DIR']) {
  if (process.env[name]) env[name] = resolve(process.env[name]);
}
const command = process.env.PI_CLAUDE_CODE_COMMAND || 'claude';
const found = command.includes('/') ? resolve(command) : spawnSync('which', [command], { encoding: 'utf8' }).stdout?.trim();
if (found) env.PI_CLAUDE_CODE_COMMAND = found;
await access(join(root, 'node_modules/@maxiaochao/pi-openai-account-pool/package.json'));
await mkdir(parent, { recursive: true });
const unitDir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd/user');
const unitPath = join(unitDir, 'pi-quota-hud.service');
const unit = serviceUnit({ node: process.execPath, installation: destination, env, path: process.env.PATH });
let existed = false;
try {
  const metadata = JSON.parse(await readFile(join(destination, 'metadata.json'), 'utf8'));
  if (metadata.uuid !== uuid) throw new Error('Refusing to overwrite an unrelated extension.');
  existed = true;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
try {
  await cp(join(root, 'extension'), stage, { recursive: true, errorOnExist: true, force: false });
  await cp(join(root, 'src'), join(stage, 'backend/src'), { recursive: true });
  await mkdir(join(stage, 'backend/extension'), { recursive: true });
  await cp(join(root, 'extension/sources.json'), join(stage, 'backend/extension/sources.json'));
  await cp(join(root, 'node_modules'), join(stage, 'backend/node_modules'), { recursive: true });
  await mkdir(join(stage, 'backend/ui'), { recursive: true });
  await cp(join(root, 'ui/demo.mjs'), join(stage, 'backend/ui/demo.mjs'));
  await cp(join(root, 'ui/sources.mjs'), join(stage, 'backend/ui/sources.mjs'));
  const compiled = spawnSync('glib-compile-schemas', [join(stage, 'schemas')], { encoding: 'utf8' });
  if (compiled.status !== 0) throw new Error(compiled.stderr || 'Could not compile GSettings schemas.');
  if (existed) {
    const stopped = spawnSync('systemctl', ['--user', 'stop', 'pi-quota-hud.service'], { encoding: 'utf8' });
    // First upgrade has no unit yet; do not hide other service-stop failures.
    if (stopped.status !== 0 && !stopped.stderr?.includes('not loaded')) throw new Error(stopped.stderr || 'Could not stop HUD service.');
    spawnSync('gnome-extensions', ['disable', uuid], { encoding: 'utf8' });
    await rename(destination, backup);
  }
  try { await rename(stage, destination); }
  catch (error) { if (existed) await rename(backup, destination); throw error; }
  if (existed) await rm(backup, { recursive: true });
} finally {
  await rm(stage, { recursive: true, force: true });
}
console.log(`Installed: ${destination}`);
await mkdir(unitDir, { recursive: true });
await writeFile(unitPath, unit, { mode: 0o600 });
for (const args of [['daemon-reload'], ['enable', '--now', 'pi-quota-hud.service']]) {
  const result = spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || `systemctl ${args.join(' ')} failed`);
}
console.log(`Installed and enabled user service: ${unitPath}`);
console.log('No credentials were copied. Run npm start to enable the panel. A new GNOME session may be required.');
console.log('Updates to extension JavaScript require a Shell restart/new login; changing display settings does not.');
