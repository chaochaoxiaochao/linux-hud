import { spawnSync } from 'node:child_process';

const uuid = 'pi-quota-hud@local';
const service = spawnSync('systemctl', ['--user', 'start', 'pi-quota-hud.service'], { encoding: 'utf8' });
if (service.status !== 0) {
  console.error('额度后台无法启动。请先运行 npm run install:gnome。');
  if (service.stderr) console.error(service.stderr.trim());
  process.exit(1);
}
const result = spawnSync('gnome-extensions', ['enable', uuid], { encoding: 'utf8' });
const info = spawnSync('gnome-extensions', ['info', uuid], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
if (result.status !== 0 || !/State: ENABLED/.test(info.stdout || '')) {
  console.error('扩展尚未启用。先运行 npm run install:gnome。首次安装后，GNOME 42 可能需要重新登录。');
  console.error('X11 可在保存工作后按 Alt+F2，输入 r，回车，再运行 npm start。此脚本不会自动重启桌面。');
  if (result.stderr) console.error(result.stderr.trim());
  if (info.stdout) console.error(info.stdout.trim());
  process.exitCode = 1;
} else console.log('Pi Quota HUD 已启用：查看 GNOME 顶栏时钟旁的 Claude / Codex 芯片。');
