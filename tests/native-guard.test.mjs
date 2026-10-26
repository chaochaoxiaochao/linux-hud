import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Native safety guard rejects main Shell, main dconf and foreign AT-SPI buses', () => {
  execFileSync('python3', [fileURLToPath(new URL('./fixtures/native-guard.py', import.meta.url))], {
    timeout: 10000, stdio: 'pipe',
  });
});
