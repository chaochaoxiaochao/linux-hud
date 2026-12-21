import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('Installer packages matching registry and demo imports without depending on the checkout', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hud-install-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  await mkdir(bin);
  // Never call the actual desktop or systemd. Schema compilation is real.
  for (const [name, body] of Object.entries({
    'gnome-shell': 'printf "GNOME Shell 42.9\\n"',
    systemctl: 'exit 0',
    'gnome-extensions': 'exit 0',
  })) await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o700 });
  const env = {
    ...process.env, XDG_DATA_HOME: join(dir, 'data'), XDG_CONFIG_HOME: join(dir, 'config'),
    PI_CLAUDE_CODE_COMMAND: join(bin, 'legacy-claude'), PATH: `${bin}:${process.env.PATH}`,
  };
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/install.mjs', import.meta.url))],
    { env, timeout: 20000, stdio: 'pipe' });
  const installation = join(env.XDG_DATA_HOME, 'gnome-shell/extensions/pi-quota-hud@local');
  assert.equal(await readFile(join(installation, 'sources.json'), 'utf8'),
    await readFile(join(installation, 'backend/extension/sources.json'), 'utf8'));
  const backend = join(installation, 'backend');
  assert.equal(await readFile(join(backend, 'src/claude-terminal.py'), 'utf8'),
    await readFile(new URL('../src/claude-terminal.py', import.meta.url), 'utf8'));
  await assert.rejects(readFile(join(backend, 'src/__pycache__')), { code: 'ENOENT' });
  const unit = await readFile(join(env.XDG_CONFIG_HOME, 'systemd/user/pi-quota-hud.service'), 'utf8');
  assert.doesNotMatch(unit, /PI_CLAUDE_CODE_|CLAUDE_CONFIG_DIR/);
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    const {createReaders,SOURCES}=await import('./src/sources.mjs');
    const {demoSnapshot}=await import('./ui/demo.mjs');
    const readers=await createReaders();
    console.log(JSON.stringify({readers:Object.keys(readers),demo:demoSnapshot().providers.map(p=>p.id),sources:SOURCES.map(s=>s.id)}));
  `], { cwd: backend, env, timeout: 10000, encoding: 'utf8' });
  const result = JSON.parse(output);
  assert.deepEqual(result.readers, result.sources);
  assert.deepEqual(result.demo, result.sources);
  // A real new module plus one registration, in an isolated installation.
  // Existing source readers are constructed, but never queried.
  const registryPath = join(backend, 'extension/sources.json');
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));
  registry.push({
    id: 'third', title: 'Third', panelTitle: 'Third quota', subtitle: 'Synthetic',
    position: 3, accountAlias: 'Third account', accountBadge: '',
    managementTitle: 'Third', managementNotice: 'Synthetic only', reader: 'third.mjs',
  });
  await writeFile(registryPath, JSON.stringify(registry));
  await writeFile(join(backend, 'src/third.mjs'), `
    import {provider} from './model.mjs';
    export function createReader({env}) {
      if(env.TEST_SOURCE !== 'yes') throw new Error('Missing source configuration');
      return async signal => {
        signal.throwIfAborted();
        return provider('third', [], 'Synthetic only');
      };
    }
  `);
  const third = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
    const {createReaders}=await import('./src/sources.mjs');
    const {createMonitor}=await import('./src/monitor.mjs');
    const readers=await createReaders({env:{TEST_SOURCE:'yes'}});
    let snapshot;
    const monitor=createMonitor({third:readers.third},value=>{snapshot=value});
    await monitor.refresh();monitor.stop();
    console.log(JSON.stringify(snapshot.providers[0]));
  `], { cwd: backend, env, timeout: 10000, encoding: 'utf8' }));
  assert.equal(third.id, 'third');
  assert.equal(third.panelTitle, 'Third quota');
  assert.equal(third.message, 'Synthetic only');
});
