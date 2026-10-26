import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serviceUnit, quoteUnit } from '../scripts/service-unit.mjs';
import { servicePreferences } from '../src/preferences.mjs';

test('User service binds to graphical login, restarts failures, and kills the whole collector group', () => {
  const unit = serviceUnit({ node: '/node/bin/node', installation: '/home/user/HUD files', env: { CLAUDE_CONFIG_DIR: '/home/user/Claude files' } });
  assert.match(unit, /WantedBy=graphical-session.target/);
  assert.match(unit, /PartOf=graphical-session.target/);
  assert.match(unit, /Restart=on-failure/);
  assert.match(unit, /KillMode=control-group/);
  assert.match(unit, /UMask=0077/);
  assert.match(unit, /"\/home\/user\/HUD files\/backend\/src\/collector.mjs" --serve/);
  assert.match(unit, /Environment="CLAUDE_CONFIG_DIR=\/home\/user\/Claude files"/);
  assert.doesNotMatch(unit, /sudo|auth.json|refresh-token/);
});

test('Service quoting preserves environment dollars, escapes command dollars and rejects line injection', () => {
  assert.equal(quoteUnit('/a%/b"$'), '"/a%%/b\\"$"');
  assert.equal(quoteUnit('/a$/b', true), '"/a$$/b"');
  assert.throws(() => quoteUnit('a\nExecStart=bad'), /control/);
  assert.throws(() => serviceUnit({ node: 'relative', installation: '/tmp' }), /absolute/);
});

test('Service loads saved polling/notification preferences read-only', () => {
  const commands = [];
  const prefs = servicePreferences('/schema path', (command, args) => {
    commands.push([command, args]);
    return args.at(-1) === 'poll-seconds' ? '300\n' : 'false\n';
  });
  assert.deepEqual(prefs, { pollSeconds: 300, notifications: false });
  assert.ok(commands.every(([command, args]) => command === 'gsettings' && args[2] === 'get'));
  assert.throws(() => servicePreferences('/schema', () => 'invalid'), /Invalid/);
});
