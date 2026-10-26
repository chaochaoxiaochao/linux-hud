const { Adw, Gtk, Gio } = imports.gi;
const ExtensionUtils = imports.misc.extensionUtils;

function init() {}

function fillPreferencesWindow(window) {
  const settings = ExtensionUtils.getSettings();
  window.set_default_size(620, 680);
  const page = new Adw.PreferencesPage({ title: 'Quota HUD', icon_name: 'preferences-system-symbolic' });
  window.add(page);
  const display = new Adw.PreferencesGroup({
    title: '芯片', description: '设置即时保存。这里只改变 HUD，不修改任何 CLI 的登录或账号池策略。',
  });
  page.add(display);
  function toggle(group, title, key) {
    const row = new Adw.ActionRow({ title });
    const control = new Gtk.Switch({ valign: Gtk.Align.CENTER });
    settings.bind(key, control, 'active', Gio.SettingsBindFlags.DEFAULT);
    row.add_suffix(control);
    row.activatable_widget = control;
    group.add(row);
  }
  function choice(group, title, key, options, integer = false) {
    const row = new Adw.ActionRow({ title });
    const control = new Gtk.ComboBoxText({ valign: Gtk.Align.CENTER });
    for (const [id, label] of options) control.append(String(id), label);
    control.set_active_id(String(integer ? settings.get_int(key) : settings.get_string(key)));
    control.connect('changed', () => {
      const value = control.get_active_id();
      if (value !== null) integer ? settings.set_int(key, Number(value)) : settings.set_string(key, value);
    });
    row.add_suffix(control);
    row.activatable_widget = control;
    group.add(row);
  }
  choice(display, '芯片显示的账号', 'chip-mode', [['recent', '最近使用 / 首选'], ['best', '最空闲的可用账号']]);
  choice(display, '额度口径', 'display-mode', [['used', '已用额度（设计稿）'], ['remaining', '剩余额度']]);
  toggle(display, '显示重置倒计时', 'show-reset');
  toggle(display, '显示各账号状态圆点', 'show-dots');
  const behavior = new Adw.PreferencesGroup({ title: '下拉与刷新' });
  page.add(behavior);
  toggle(behavior, '悬停打开下拉', 'hover');
  choice(behavior, '悬停延迟', 'hover-delay', [[0, '0 ms'], [120, '120 ms'], [300, '300 ms']], true);
  choice(behavior, '刷新间隔', 'poll-seconds', [[60, '1 分钟'], [120, '2 分钟'], [300, '5 分钟']], true);
  toggle(behavior, '已用 90% 时发送提醒', 'notifications');
  const accounts = new Adw.PreferencesGroup({
    title: '账号由原工具管理',
    description: 'Codex“最近使用”是整台机器最近一次成功请求的账号，不代表所有 pi 会话都在使用它。',
  });
  page.add(accounts);
  accounts.add(new Adw.ActionRow({ title: 'Codex / ChatGPT 账号池', subtitle: '在 pi 中运行 /codex_pool。刷新登录：/codex_pool status' }));
  accounts.add(new Adw.ActionRow({ title: 'pi-claude-code', subtitle: '沿用 Claude Code 登录。管理命令：claude auth login' }));
}
