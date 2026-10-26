import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Collector cancels in-flight readers and clears polling on stdout EPIPE', () => {
  execFileSync(process.execPath, [
    '--experimental-vm-modules',
    fileURLToPath(new URL('./fixtures/collector-cleanup.mjs', import.meta.url)),
  ], { timeout: 10000, stdio: 'pipe' });
});

test('Collector shutdown during startup does not start new readers or polling', () => {
  execFileSync(process.execPath, [
    '--experimental-vm-modules',
    fileURLToPath(new URL('./fixtures/collector-cleanup.mjs', import.meta.url)), 'startup',
  ], { timeout: 10000, stdio: 'pipe' });
});
