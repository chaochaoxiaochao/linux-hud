import { execFileSync } from 'node:child_process';

// Read existing display preferences; the collector never writes GSettings.
export function servicePreferences(schemaDir, run = execFileSync) {
  if (!schemaDir) return {};
  const read = key => run('gsettings', ['--schemadir', schemaDir, 'get',
    'org.gnome.shell.extensions.pi-quota-hud', key], { encoding: 'utf8', timeout: 5000 }).trim();
  const seconds = Number(read('poll-seconds'));
  const notifications = read('notifications');
  if (!Number.isInteger(seconds) || seconds < 60 || seconds > 3600 || !['true', 'false'].includes(notifications)) {
    throw new Error('Invalid saved HUD preferences.');
  }
  return { pollSeconds: seconds, notifications: notifications === 'true' };
}
