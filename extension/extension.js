const { St, Clutter, Gio, GLib, Atk } = imports.gi;
const ByteArray = imports.byteArray;
const Main = imports.ui.main;
const PanelMenu = imports.ui.panelMenu;
const PopupMenu = imports.ui.popupMenu;
const ExtensionUtils = imports.misc.extensionUtils;
const Me = ExtensionUtils.getCurrentExtension();
const P = Me.imports.presentation.Presentation;
const MenuState = Me.imports.menuState.MenuState;
const Sources = Me.imports.sources.Sources;
const COLORS = {
  healthy: '#9db8ff', warning: '#f5c046', danger: '#ff6b5e', stale: '#888888',
  available: '#73d89b', unavailable: '#ff6b5e', unknown: '#888888',
};

function label(text, style = 'quota-muted', expand = false) {
  return new St.Label({ text: String(text), style_class: style, x_expand: expand, y_align: Clutter.ActorAlign.CENTER });
}
function paragraph(text, style = 'quota-muted') {
  const actor = label(text, style);
  actor.clutter_text.line_wrap = true;
  actor.clutter_text.ellipsize = 0;
  return actor;
}
function button(text, accessibleName, action) {
  const actor = new St.Button({
    label: text, style_class: 'quota-control', can_focus: true,
    accessible_name: accessibleName, y_align: Clutter.ActorAlign.CENTER,
  });
  actor.connect('clicked', action);
  return actor;
}
function bar(value, state, width = 0) {
  const actor = new St.DrawingArea({
    height: width ? 4 : 5, ...(width ? { width } : { x_expand: true }),
    y_align: Clutter.ActorAlign.CENTER,
    accessible_role: Atk.Role.PROGRESS_BAR, accessible_name: `${Math.round(value)}%`,
  });
  actor.connect('repaint', area => {
    const cr = area.get_context();
    const [w, h] = area.get_surface_size();
    cr.setSourceRGB(0.2, 0.2, 0.2);
    cr.rectangle(0, 0, w, h);
    cr.fill();
    const color = COLORS[state];
    cr.setSourceRGBA(...[1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255), state === 'stale' ? 0.4 : 1);
    cr.rectangle(0, 0, w * Math.max(0, Math.min(100, value)) / 100, h);
    cr.fill();
    cr.$dispose();
  });
  return actor;
}
function dot(state, selected = false) {
  return new St.Widget({
    style_class: `quota-dot${selected ? ' quota-dot-selected' : ''}`,
    style: `background-color: ${COLORS[state]};`, y_align: Clutter.ActorAlign.CENTER,
  });
}

class QuotaMenu extends PopupMenu.PopupMenu {
  _onKeyPress(actor, event) {
    const key = event.get_key_symbol();
    if (key === Clutter.KEY_Return || key === Clutter.KEY_space) {
      this.onPin();
      return Clutter.EVENT_STOP;
    }
    return super._onKeyPress(actor, event);
  }
}

class Indicator {
  constructor(owner, definition) {
    const { id, position } = definition;
    this.owner = owner;
    this.id = id;
    this.definition = definition;
    this.timer = 0;
    this.indicator = new PanelMenu.Button(0.5, `${id} 订阅额度`, true);
    this.indicator.can_focus = false;
    this.source = new St.Button({
      can_focus: true, track_hover: true, accessible_name: `${id} 额度`, style_class: 'quota-source',
    });
    this.indicator.add_child(this.source);
    this.menu = new QuotaMenu(this.source, 0.5, St.Side.TOP);
    this.menu.onPin = () => this.togglePin(true);
    this.indicator.setMenu(this.menu);
    this.menu.actor.add_style_class_name('quota-panel');
    this.source.connect('button-press-event', (_actor, event) => {
      if (event.get_button() === 1) this.togglePin(true);
      return Clutter.EVENT_STOP;
    });
    this.source.connect('enter-event', () => {
      this.cancelTimer();
      if (this.hoverDismissed) return Clutter.EVENT_PROPAGATE;
      if (owner.prefs.hover) this.delay(owner.prefs.hoverDelay, () => owner.showMenu(id));
      return Clutter.EVENT_PROPAGATE;
    });
    this.source.connect('leave-event', () => {
      // Ignore synthetic grab transitions while the pointer has not moved out.
      if (!this.inside(this.source)) this.hoverDismissed = false;
      this.leave();
      return Clutter.EVENT_PROPAGATE;
    });
    this.source.connect('key-focus-in', () => {
      if (this.ignoreRestoredFocus) return;
      this.cancelTimer();
      owner.showMenu(id);
    });
    this.menu.actor.connect('key-press-event', (_actor, event) => {
      // Opening from Tab transfers focus to the modal menu actor, not its
      // source button. Handle Enter there without intercepting child buttons.
      const key = event.get_key_symbol();
      if (global.stage.get_key_focus() === this.menu.actor &&
          (key === Clutter.KEY_Return || key === Clutter.KEY_space)) {
        this.togglePin(true);
        return Clutter.EVENT_STOP;
      }
      return Clutter.EVENT_PROPAGATE;
    });
    this.menu.actor.connect('enter-event', () => {
      // A modal grab also emits synthetic enter events outside the popup.
      if (this.inside(this.menu.actor)) this.cancelTimer();
      return Clutter.EVENT_PROPAGATE;
    });
    this.menu.actor.connect('leave-event', () => { this.leave(); return Clutter.EVENT_PROPAGATE; });
    this.menu.connect('open-state-changed', (_menu, open) => {
      if (open) owner.menuState.enter(id);
      else {
        const explicitDismiss = owner.menuState.openId === id;
        owner.menuState.closed(id);
        if (explicitDismiss) owner.suppressAutomaticOpen();
      }
      if (!open) {
        // PopupMenuManager restores the source's focus while releasing its
        // modal grab. Reopening here would leave a hidden grab over settings.
        this.suppressRestoredFocus();
        this.cancelTimer();
      }
      owner.syncPins();
    });
    this.buildPanel();
    Main.panel.addToStatusArea(`${Me.uuid}-${id}`, this.indicator, position, 'center');
    this.update({ ...definition, accounts: [], message: '正在连接额度源…' });
  }
  cancelTimer() {
    if (this.timer) GLib.Source.remove(this.timer);
    this.timer = 0;
  }
  suppressRestoredFocus() {
    this.ignoreRestoredFocus = true;
    if (this.focusIdle) GLib.Source.remove(this.focusIdle);
    this.focusIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
      this.ignoreRestoredFocus = false;
      this.focusIdle = 0;
      return GLib.SOURCE_REMOVE;
    });
  }
  delay(ms, action) {
    this.cancelTimer();
    if (!this.owner.alive) return;
    this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      this.timer = 0;
      action();
      return GLib.SOURCE_REMOVE;
    });
  }
  inside(actor) {
    if (!actor.visible) return false;
    const [x, y] = global.get_pointer();
    const [ax, ay] = actor.get_transformed_position();
    const [w, h] = actor.get_transformed_size();
    return x >= ax && x < ax + w && y >= ay && y < ay + h;
  }
  leave() {
    this.delay(280, () => {
      if (!this.inside(this.source) && !this.inside(this.menu.actor)) {
        this.owner.menuState.leave(this.id);
        this.owner.applyMenus();
      }
    });
  }
  togglePin(closeOnUnpin = false) {
    this.cancelTimer();
    this.hoverDismissed = false; // A click/keypress is an explicit open action.
    this.owner.menuState.pin(this.id, closeOnUnpin);
    if (!this.owner.menuState.openId) this.owner.suppressAutomaticOpen();
    this.owner.applyMenus();
  }
  syncPin() {
    if (!this.pin) return;
    const pinned = this.owner.menuState.pinnedId === this.id;
    this.pin.set_style_class_name(`quota-control${pinned ? ' pinned' : ''}`);
    this.pin.accessible_name = pinned ? '取消固定下拉' : '固定下拉';
  }
  buildPanel() {
    const item = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
    item.set_style('padding: 0;');
    item.setOrnament(PopupMenu.Ornament.HIDDEN);
    this.body = new St.BoxLayout({ vertical: true, style_class: 'quota-container' });
    item.add_child(this.body);
    this.menu.addMenuItem(item);
    const header = new St.BoxLayout({ style_class: 'quota-header' });
    const titles = new St.BoxLayout({ vertical: true, x_expand: true });
    titles.add_child(label(this.definition.panelTitle, 'quota-title'));
    this.syncText = label('等待首次查询');
    titles.add_child(this.syncText);
    header.add_child(titles);
    this.pin = button('⌖', '固定下拉', () => this.togglePin());
    this.refresh = button('↻', '立即刷新额度', () => this.owner.send(`refresh:${this.id}`));
    header.add_child(this.pin);
    header.add_child(this.refresh);
    this.body.add_child(header);
    this.notice = paragraph('', 'quota-notice');
    this.body.add_child(this.notice);
    const scroll = new St.ScrollView({ overlay_scrollbars: true, hscrollbar_policy: St.PolicyType.NEVER });
    const maxHeight = Math.max(180, Math.min(650, Main.layoutManager.primaryMonitor.height - 240));
    scroll.set_style(`max-height: ${maxHeight}px;`);
    this.accountsBox = new St.BoxLayout({ vertical: true, style_class: 'quota-accounts' });
    scroll.add_actor(this.accountsBox);
    this.body.add_child(scroll);
    const footer = new St.BoxLayout({ style_class: 'quota-footer' });
    footer.add_child(label('悬停打开 · 点击固定 · Esc 关闭', 'quota-muted', true));
    footer.add_child(button('设置', '额度显示设置', () => {
      this.owner.menuState.dismiss();
      this.owner.applyMenus();
      ExtensionUtils.openPrefs();
    }));
    this.body.add_child(footer);
    this.body.add_child(paragraph('只读监控。账号管理继续使用 pi / Claude Code / AGY。'));
  }
  accountCard(account, selected) {
    const card = new St.BoxLayout({
      vertical: true, style_class: `quota-account${selected ? ' quota-account-selected' : ''}`,
    });
    const info = new St.BoxLayout({ style_class: 'quota-account-heading' });
    const status = P.availability(account);
    info.add_child(dot(status.state));
    info.add_child(label(P.alias(account, this.provider), 'quota-account-name'));
    if (account.plan) info.add_child(label(account.plan.toUpperCase(), 'quota-plan'));
    const availability = label(status.label, 'quota-availability');
    availability.set_style(`color: ${COLORS[status.state]};`);
    info.add_child(availability);
    info.add_child(new St.Widget({ x_expand: true }));
    const badge = P.accountBadge(account, this.provider);
    if (badge) info.add_child(label(badge, 'quota-badge'));
    card.add_child(info);
    card.add_child(label(account.label));
    const notice = P.queryNotice(account);
    if (notice) card.add_child(paragraph(notice, 'quota-notice'));
    if (account.blocked) card.add_child(paragraph('服务商报告限额中', 'quota-notice'));
    if (!account.windows.length) card.add_child(paragraph('— 暂无额度数据，不等于未使用。', 'quota-notice'));
    let row;
    account.windows.forEach((window, index) => {
      if (index % 2 === 0) {
        row = new St.BoxLayout({ style_class: 'quota-windows' });
        row.get_layout_manager().set_homogeneous(true);
        card.add_child(row);
      }
      const m = P.metric(account, window, this.owner.prefs);
      const column = new St.BoxLayout({ vertical: true, x_expand: true, style_class: 'quota-window' });
      const heading = new St.BoxLayout();
      heading.add_child(label(m.label, 'quota-muted', true));
      const amount = label(m.percent, 'quota-window-value');
      amount.set_style(`color: ${m.state === 'healthy' ? '#f0f0f0' : COLORS[m.state]};`);
      heading.add_child(amount);
      column.add_child(heading);
      column.add_child(bar(m.value, m.state));
      column.add_child(label(`${m.caption} · ${m.reset}`));
      row.add_child(column);
    });
    return card;
  }
  update(provider) {
    this.provider = provider = { ...this.definition, ...provider };
    const prefs = this.owner.prefs;
    const chip = P.chip(provider, prefs);
    const box = new St.BoxLayout({ style_class: 'quota-chip' });
    box.add_child(label(provider.title, 'quota-chip-name'));
    box.add_child(label(chip.alias, 'quota-alias'));
    const availability = label(chip.availability.label, 'quota-availability');
    availability.set_style(`color: ${COLORS[chip.availability.state]};`);
    box.add_child(availability);
    for (const m of chip.metrics) {
      const group = new St.BoxLayout({ style_class: 'quota-metric-chip' });
      group.add_child(label(m.short, 'quota-short'));
      group.add_child(bar(m.value, m.state, 20));
      const value = label(m.state === 'stale' ? '—' : m.percent, 'quota-number');
      value.set_style(`color: ${m.state === 'healthy' ? '#f0f0f0' : COLORS[m.state]};`);
      group.add_child(value);
      box.add_child(group);
    }
    if (!chip.metrics.length) box.add_child(label('—'));
    if (prefs.showReset) box.add_child(label(`◷ ${chip.reset}`, 'quota-reset'));
    if (prefs.showDots) for (const d of chip.dots) box.add_child(dot(d.state, d.selected));
    box.add_child(label('⌄'));
    this.source.set_child(box);
    this.source.accessible_name = `${provider.title} ${chip.alias} ${chip.availability.label} ${chip.metrics.map(m => `${m.label} ${m.caption} ${m.percent}`).join('；')}`;
    this.accountsBox.destroy_all_children();
    for (const a of provider.accounts) this.accountsBox.add_child(this.accountCard(a, a.id === chip.shown?.id));
    this.notice.text = provider.message || '';
    this.notice.visible = !!provider.message;
    const observed = provider.accounts.map(a => a.observedAt).filter(Boolean);
    const refreshing = provider.refreshing ?? Boolean(this.owner.snapshot?.refreshing);
    this.syncText.text = `${provider.accounts.length} 个账号 · ${prefs.displayMode === 'used' ? '显示已用' : '显示剩余'} · ${
      refreshing ? '正在刷新…'
        : observed.length ? `${new Date(Math.min(...observed)).toLocaleTimeString()} 观测` : '暂无观测'}`;
    this.refresh.reactive = !refreshing;
    this.refresh.can_focus = this.refresh.reactive;
  }
  destroy() {
    this.cancelTimer();
    this.indicator.destroy();
    if (this.focusIdle) GLib.Source.remove(this.focusIdle);
    this.focusIdle = 0;
  }
}

class Extension {
  enable() {
    this.alive = true;
    this.menuState = new MenuState();
    this.settings = ExtensionUtils.getSettings();
    this.readPrefs();
    this.indicators = [];
    for (const source of [...Sources].sort((a, b) => a.position - b.position))
      this.indicators.push(new Indicator(this, source));
    this.settingsSignal = this.settings.connect('changed', () => {
      const old = this.prefs;
      this.readPrefs();
      if (old.pollSeconds !== this.prefs.pollSeconds) this.send(`interval:${this.prefs.pollSeconds}`);
      if (old.notifications !== this.prefs.notifications) this.send(this.prefs.notifications ? 'alerts-on' : 'alerts-off');
      this.render();
    });
    this.tick = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
      this.render();
      return GLib.SOURCE_CONTINUE;
    });
    this.startReader();
  }
  readPrefs() {
    const s = this.settings;
    this.prefs = {
      chipMode: s.get_string('chip-mode'), displayMode: s.get_string('display-mode'),
      showReset: s.get_boolean('show-reset'), showDots: s.get_boolean('show-dots'),
      hover: s.get_boolean('hover'), hoverDelay: s.get_int('hover-delay'),
      pollSeconds: s.get_int('poll-seconds'), notifications: s.get_boolean('notifications'),
    };
  }
  showMenu(id) {
    this.menuState.enter(id);
    this.applyMenus();
  }
  suppressAutomaticOpen() {
    // Esc/outside dismissal must survive grab-release enter/focus events.
    // A physically fresh leave/enter or an explicit click can open again.
    for (const indicator of this.indicators) {
      indicator.hoverDismissed = indicator.inside(indicator.source);
      indicator.cancelTimer();
      indicator.suppressRestoredFocus();
    }
  }
  syncPins() {
    if (this.alive) for (const indicator of this.indicators) indicator.syncPin();
  }
  applyMenus() {
    if (!this.alive) return;
    const id = this.menuState.openId;
    // Close first, allowing the previous modal grab to finish releasing.
    for (const indicator of this.indicators)
      if (indicator.id !== id && indicator.menu.isOpen) indicator.menu.close(false);
    if (id) this.indicators.find(indicator => indicator.id === id).menu.open(false);
    this.syncPins();
  }
  render() {
    for (const indicator of this.indicators) {
      const provider = this.snapshot?.providers.find(p => p.id === indicator.id) || indicator.provider;
      if (provider) indicator.update(provider);
    }
  }
  startReader() {
    const cancel = new Gio.Cancellable();
    this.cancel = cancel;
    const client = new Gio.SocketClient();
    const address = new Gio.UnixSocketAddress({
      path: GLib.build_filenamev([GLib.get_user_runtime_dir(), 'pi-quota-hud', 'status.sock']),
    });
    client.connect_async(address, cancel, (source, result) => {
      let connection;
      try {
        connection = source.connect_finish(result);
        if (!this.alive || this.cancel !== cancel) { connection.close(null); return; }
        this.connection = connection;
        this.input = connection.get_output_stream();
        this.send(`interval:${this.prefs.pollSeconds}`);
        this.send(this.prefs.notifications ? 'alerts-on' : 'alerts-off');
        this.readLine(new Gio.DataInputStream({ base_stream: connection.get_input_stream() }));
      } catch {
        if (this.alive && this.cancel === cancel) this.failed();
      }
    });
  }
  readLine(stream) {
    const connection = this.connection;
    stream.read_line_async(GLib.PRIORITY_DEFAULT, this.cancel, (reader, result) => {
      if (!this.alive || this.connection !== connection) return;
      try {
        const [bytes] = reader.read_line_finish(result);
        if (bytes === null || bytes.length > 1024 * 1024) throw new Error('Reader stopped');
        this.snapshot = JSON.parse(ByteArray.toString(bytes));
        this.render();
        this.readLine(stream);
      } catch { this.failed(); }
    });
  }
  send(command) {
    try { this.input.write_all(ByteArray.fromString(`${command}\n`), null); }
    catch { this.failed(); }
  }
  failed() {
    if (!this.alive) return;
    this.cancel?.cancel();
    try { this.connection?.close(null); } catch { /* Already closed. */ }
    this.connection = null;
    this.input = null;
    this.snapshot = null;
    for (const indicator of this.indicators) indicator.update({
      ...indicator.provider, message: '后台未连接，正在重试。检查 systemctl --user status pi-quota-hud.service。',
      accounts: indicator.provider.accounts.map(a => ({ ...a, status: 'stale' })),
    });
    if (!this.reconnect) this.reconnect = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
      this.reconnect = 0;
      this.startReader();
      return GLib.SOURCE_REMOVE;
    });
  }
  disable() {
    this.alive = false;
    this.menuState.dismiss();
    this.cancel?.cancel();
    if (this.tick) GLib.Source.remove(this.tick);
    this.tick = 0;
    if (this.reconnect) GLib.Source.remove(this.reconnect);
    this.reconnect = 0;
    if (this.settingsSignal) this.settings.disconnect(this.settingsSignal);
    this.settingsSignal = 0;
    try { this.connection?.close(null); } catch { /* Already closed. */ }
    this.indicators?.forEach(indicator => indicator.destroy());
    this.indicators = [];
    this.connection = null;
    this.input = null;
    this.snapshot = null;
  }
}

function init() { return new Extension(); }
