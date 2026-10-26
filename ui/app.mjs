import { demoSnapshot } from './demo.mjs';
import sources from './sources.mjs';
const P = globalThis.Presentation;
const $ = selector => document.querySelector(selector);
let snapshot = demoSnapshot(), prefs = { ...P.defaults };
const menu = new globalThis.MenuState();
let timer = null, suppressFocus = false, refreshUntil = 0;
const chips = new Map();
function element(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
function cancelTimer() { clearTimeout(timer); timer = null; }
function open(id) {
  cancelTimer();
  menu.enter(id);
  render();
}
function close() {
  cancelTimer();
  menu.dismiss();
  render();
}
function togglePin(id) {
  cancelTimer();
  menu.pin(id);
  render();
}
function positionPanel() {
  if (!menu.openId) return;
  const source = chips.get(menu.openId).getBoundingClientRect();
  const nav = $('#chips').getBoundingClientRect();
  const width = $('#dropdown').getBoundingClientRect().width;
  const left = Math.min(innerWidth - width - 8, Math.max(8, source.x + source.width / 2 - width / 2));
  $('#dropdown').style.left = `${left - nav.x}px`;
}
function renderChip(provider) {
  const model = P.chip(provider, prefs);
  const chip = chips.get(provider.id);
  chip.replaceChildren(element('span', 'chip-name', provider.title), element('span', 'chip-alias', model.alias));
  chip.append(element('span', `availability ${model.availability.state}`, model.availability.label));
  for (const m of model.metrics) {
    const metric = element('span', `chip-metric ${m.state}`);
    const track = element('span', 'mini-track'), fill = element('span', 'mini-fill');
    fill.style.width = `${m.value}%`;
    track.append(fill);
    metric.append(element('span', 'chip-short', m.short), track,
      element('span', 'chip-number mono', m.state === 'stale' ? '—' : m.percent));
    chip.append(metric);
  }
  if (!model.metrics.length) chip.append(element('span', 'chip-number', '—'));
  if (prefs.showReset) chip.append(element('span', 'chip-reset mono', `◷ ${model.reset}`));
  if (prefs.showDots) {
    const dots = element('span', 'dots');
    for (const d of model.dots) dots.append(element('span', `dot ${d.state}${d.selected ? ' selected' : ''}`));
    chip.append(dots);
  }
  chip.append(element('span', 'arrow', '⌄'));
  chip.setAttribute('aria-expanded', String(menu.openId === provider.id));
  chip.setAttribute('aria-label', `${provider.title} ${model.alias} ${model.availability.label} ${model.metrics.map(m => m.label + m.caption + m.percent).join('，')}`);
}
function accountCard(account, provider) {
  const selected = P.select(provider, prefs)?.id === account.id;
  const card = element('article', `account${selected ? ' selected' : ''}`);
  const head = element('div', 'account-heading'), info = element('div', 'account-info'), top = element('div', 'account-top');
  const status = P.availability(account);
  head.append(element('span', `dot ${status.state}`));
  top.append(element('span', 'account-name', P.alias(account, provider)));
  if (account.plan) top.append(element('span', 'plan', account.plan.toUpperCase()));
  top.append(element('span', `availability ${status.state}`, status.label));
  info.append(top, element('span', 'account-email', account.label));
  head.append(info);
  const badge = P.accountBadge(account, provider);
  if (badge) head.append(element('span', 'badge', badge));
  card.append(head);
  const notice = P.queryNotice(account);
  if (notice) card.append(element('p', 'notice', notice));
  if (account.blocked) card.append(element('p', 'notice', '服务商报告限额中'));
  const windows = element('div', 'windows');
  for (const window of account.windows) {
    const m = P.metric(account, window, prefs);
    const row = element('div', `quota ${m.state}`), header = element('div', 'quota-heading');
    header.append(element('span', 'quota-label', m.label), element('span', 'quota-number mono', m.percent));
    const track = element('div', 'track'), fill = element('div', 'fill');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', m.label + m.caption);
    track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', '100'); track.setAttribute('aria-valuenow', String(m.value));
    fill.style.width = `${m.value}%`; track.append(fill);
    row.append(header, track, element('span', 'reset mono', `${m.caption} · ${m.reset}`));
    windows.append(row);
  }
  card.append(windows);
  if (!account.windows.length) card.append(element('p', 'notice', '— 暂无额度数据，不等于未使用。'));
  return card;
}
function render() {
  for (const provider of snapshot.providers) renderChip(provider);
  $('#dropdown').hidden = !menu.openId;
  if (!menu.openId) return;
  const provider = snapshot.providers.find(p => p.id === menu.openId);
  $('#provider-title').textContent = provider.panelTitle;
  const observed = provider.accounts.map(a => a.observedAt).filter(Boolean);
  $('#sync').textContent = `${provider.accounts.length} 个账号 · ${prefs.displayMode === 'used' ? '显示已用' : '显示剩余'} · ${snapshot.refreshing ? '正在刷新…' : observed.length ? new Date(Math.min(...observed)).toLocaleTimeString('zh-CN') + ' 观测' : '暂无观测'}`;
  $('#pin').setAttribute('aria-pressed', String(menu.pinnedId === menu.openId));
  $('#pin').setAttribute('aria-label', menu.pinnedId === menu.openId ? '取消固定下拉' : '固定下拉');
  $('#refresh').disabled = snapshot.refreshing || Date.now() < refreshUntil;
  $('#accounts').replaceChildren(...provider.accounts.map(a => accountCard(a, provider)));
  $('#notice').textContent = provider.message || '';
  $('#notice').hidden = !provider.message;
  positionPanel();
}
for (const { id } of [...sources].sort((a, b) => a.position - b.position)) {
  const chip = element('button', 'chip');
  chip.id = `chip-${id}`;
  chip.setAttribute('aria-controls', 'panel'); chip.setAttribute('aria-haspopup', 'true');
  chip.addEventListener('mouseenter', () => {
    cancelTimer(); if (prefs.hover) timer = setTimeout(() => open(id), prefs.hoverDelay);
  });
  // Pointer focus must not rebuild a pressed button before its click arrives.
  chip.addEventListener('focus', () => { if (!suppressFocus && chip.matches(':focus-visible')) open(id); });
  chip.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      togglePin(id);
    }
  });
  chip.addEventListener('click', () => togglePin(id));
  chips.set(id, chip); $('#chip-buttons').append(chip);
}
$('#chips').addEventListener('mouseleave', () => {
  cancelTimer(); timer = setTimeout(() => { menu.leave(menu.openId); render(); }, 280);
});
$('#dropdown').addEventListener('mouseenter', cancelTimer);
$('#pin').addEventListener('click', () => { menu.pin(menu.openId, false); render(); });
$('#refresh').addEventListener('click', () => {
  refreshUntil = Date.now() + 10000; snapshot.refreshing = true; render();
  setTimeout(() => { snapshot = demoSnapshot(); render(); }, 450);
  setTimeout(render, 10100);
});
$('#settings-open').addEventListener('click', () => {
  $('#readonly-accounts').replaceChildren(...snapshot.providers.flatMap(p => p.accounts.map(a => {
    const row = element('div', 'readonly-row');
    row.append(element('span', '', p.title + ' · ' + a.label), element('span', '', a.plan.toUpperCase()));
    return row;
  })));
  close(); $('#settings').showModal();
});
$('#settings-close').addEventListener('click', () => $('#settings').close());
for (const [id, key, type] of [
  ['chip-mode','chipMode','string'],['display-mode','displayMode','string'],['show-reset','showReset','boolean'],
  ['show-dots','showDots','boolean'],['hover','hover','boolean'],['hover-delay','hoverDelay','number'],
  ['poll-seconds','pollSeconds','number'],['notifications','notifications','boolean'],
]) {
  $('#'+id).addEventListener('change', event => {
    prefs[key] = type === 'boolean' ? event.target.checked : type === 'number' ? Number(event.target.value) : event.target.value;
    render();
  });
}
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || $('#settings').open) return;
  const id = menu.openId; close();
  if (id) { suppressFocus = true; chips.get(id).focus(); suppressFocus = false; }
});
document.addEventListener('pointerdown', event => {
  if (!$('#chips').contains(event.target) && !$('#settings').open) close();
});
globalThis.hud = { receive(value) { snapshot = value; render(); } };
$('#clock').textContent = new Date().toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
window.addEventListener('resize', positionPanel);
render();
