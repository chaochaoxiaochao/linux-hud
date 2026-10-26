// Execute the real collector entry point with synthetic readers and stdio.
// Nothing touches real credentials, the network, a CLI, or a desktop.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createMonitor } from '../../src/monitor.mjs';

const signals = [], intervals = new Set();
const process = new EventEmitter(), stdout = new EventEmitter(), input = new EventEmitter();
stdout.write = () => true;
Object.assign(process, {
  env: {}, argv: [], stdout, stdin: {},
  exit: () => assert.fail('Must cancel and drain readers rather than force process.exit'),
});
input.close = () => input.emit('close');
const context = vm.createContext({
  process, console,
  setInterval: () => { const handle = {}; intervals.add(handle); return handle; },
  clearInterval: handle => intervals.delete(handle),
});
async function synthetic(exports) {
  const module = new vm.SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
  }, { context });
  await module.link(() => {});
  await module.evaluate();
  return module;
}
const makeReader = () => signal => new Promise(resolve => {
  signals.push(signal);
  signal.addEventListener('abort', () => resolve({ id: 'synthetic', accounts: [] }), { once: true });
});
const modules = {
  'node:os': await synthetic({ homedir: () => '/SYNTHETIC' }),
  'node:path': await synthetic({ join: (...parts) => parts.join('/') }),
  'node:readline': await synthetic({ createInterface: () => input }),
  'node:child_process': await synthetic({ spawn: () => assert.fail('No real notifications in fixture') }),
  './monitor.mjs': await synthetic({ createMonitor }),
  './codex.mjs': await synthetic({ createCodexReader: makeReader }),
  './claude.mjs': await synthetic({ createClaudeReader: makeReader }),
};
const module = new vm.SourceTextModule(await readFile(new URL('../../src/collector.mjs', import.meta.url), 'utf8'), {
  context, importModuleDynamically: specifier => modules[specifier],
});
await module.link(specifier => modules[specifier]);
const running = module.evaluate();
if (globalThis.process.argv.includes('startup')) {
  process.emit('SIGTERM');
  await running;
  assert.equal(signals.length, 0);
  assert.equal(intervals.size, 0);
} else {
  for (let n = 0; signals.length < 2 && n < 20; n++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(signals.length, 2);
  stdout.emit('error', new Error('SYNTHETIC_EPIPE'));
  await running;
  assert.equal(signals.every(signal => signal.aborted), true);
  assert.equal(intervals.size, 0);
  assert.equal(process.exitCode, 1);
}
