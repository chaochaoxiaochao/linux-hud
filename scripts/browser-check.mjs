// Run with a skill-managed Chrome on :9222 and npm run preview on :4173.
// Uses real CDP pointer/keyboard input. No credentials or live data are served.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const port = process.env.BROWSER_DEBUG_PORT || '9222';
const target = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent('http://127.0.0.1:4173/?demo=1')}`,
  { method: 'PUT' }).then(r => r.json());
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.addEventListener('open', resolve); socket.addEventListener('error', reject); });
let serial = 0;
const pending = new Map(), errors = [];
socket.addEventListener('message', ({ data }) => {
  const m = JSON.parse(data);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
  const request = pending.get(m.id);
  if (request) {
    pending.delete(m.id);
    clearTimeout(request.timer);
    m.error ? request.reject(new Error(m.error.message)) : request.resolve(m.result);
  }
});
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(expression) {
  for (let n = 0; n < 100; n++) {
    if (await evaluate(expression)) return;
    await sleep(50);
  }
  throw new Error(`Timed out: ${expression}`);
}
async function click(selector) {
  const rect = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...rect });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...rect });
}
async function screenshot(name) {
  await sleep(150);
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  await writeFile(`artifacts/${name}.png`, Buffer.from(data, 'base64'));
}
async function move(selector) {
  const point = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await cdp('Input.dispatchMouseEvent', {type:'mouseMoved', ...point});
}
async function key(key, code = key, windowsVirtualKeyCode = 0) {
  await cdp('Input.dispatchKeyEvent', {type:'keyDown',key,code,windowsVirtualKeyCode});
  await cdp('Input.dispatchKeyEvent', {type:'keyUp',key,code,windowsVirtualKeyCode});
}
try {
  await mkdir('artifacts', { recursive: true });
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await waitFor('document.querySelectorAll(".chip").length === 3');
  assert.equal(await evaluate('document.querySelector("#dropdown").hidden'), true);
  await screenshot('chrome-topbar');
  await click('#chip-agy');
  assert.equal(await evaluate('document.querySelector("#provider-title").textContent'), 'Antigravity · pi 账号池');
  assert.equal(await evaluate('document.querySelector("#chip-agy .availability").textContent'), '未知');
  assert.match(await evaluate('document.querySelector("#sync").textContent'), /0 个账号/);
  await key('Escape','Escape',27);
  await move('#chip-codex');
  await waitFor('document.querySelector("#chip-codex").getAttribute("aria-expanded")==="true"');
  assert.equal(await evaluate('document.querySelectorAll(".account").length'), 2);
  assert.equal(await evaluate('document.querySelectorAll("[role=progressbar]").length'), 4);
  assert.match(await evaluate('document.querySelector("#sync").textContent'), /显示已用/);
  assert.equal(await evaluate('document.querySelector("#chip-codex .availability").textContent'), '可用');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#accounts .availability")).color'), 'rgb(115, 216, 155)');
  assert.match(await evaluate('document.querySelector(".quota .reset").textContent'), /已用 · (?:\d{2}-\d{2} )?\d{2}:\d{2} 重置（北京时间）/);
  assert.match(await evaluate('document.querySelectorAll(".quota .reset")[1].textContent'), /(?:\d{2}-\d{2} )?\d{2}:\d{2} 重置（北京时间）/);
  await move('#panel');
  await sleep(350);
  assert.equal(await evaluate('document.querySelector("#dropdown").hidden'), false);
  await screenshot('chrome-codex');
  await cdp('Input.dispatchMouseEvent', {type:'mouseMoved',x:20,y:800});
  await waitFor('document.querySelector("#dropdown").hidden');
  await click('#chip-claude');
  assert.equal(await evaluate('document.querySelector("#pin").getAttribute("aria-pressed")'), 'true');
  assert.equal(await evaluate('document.querySelector("#chip-claude .availability").textContent'), '可用');
  assert.match(await evaluate('document.querySelector(".quota .reset").textContent'), /已用 · (?:\d{2}-\d{2} )?\d{2}:\d{2} 重置（北京时间）/);
  assert.match(await evaluate('document.querySelectorAll(".quota .reset")[1].textContent'), /(?:\d{2}-\d{2} )?\d{2}:\d{2} 重置（北京时间）/);
  await cdp('Input.dispatchMouseEvent', {type:'mouseMoved',x:20,y:800});
  await sleep(400);
  assert.equal(await evaluate('document.querySelector("#dropdown").hidden'), false);
  await screenshot('chrome-claude');
  await move('#chip-codex');
  await waitFor('document.querySelector("#chip-codex").getAttribute("aria-expanded")==="true"');
  assert.equal(await evaluate('document.querySelector("#pin").getAttribute("aria-pressed")'), 'false');
  await cdp('Input.dispatchMouseEvent', {type:'mouseMoved',x:20,y:800});
  await waitFor('document.querySelector("#chip-claude").getAttribute("aria-expanded")==="true"');
  assert.equal(await evaluate('document.querySelector("#pin").getAttribute("aria-pressed")'), 'true');
  await screenshot('chrome-pin-restored');
  await move('#chip-codex');
  await waitFor('document.querySelector("#chip-codex").getAttribute("aria-expanded")==="true"');
  await key('Escape','Escape',27);
  await sleep(800);
  assert.equal(await evaluate('document.querySelector("#dropdown").hidden'), true);
  assert.equal(await evaluate('document.activeElement.id'), 'chip-codex');
  // Re-enter the keyboard flow from the first chip.
  await evaluate('document.querySelector("#chip-claude").focus()');
  await key('Escape','Escape',27);
  await key('Tab','Tab',9);
  await waitFor('document.querySelector("#chip-codex").getAttribute("aria-expanded")==="true"');
  assert.equal(await evaluate('document.activeElement.id'), 'chip-codex');
  await key('Enter','Enter',13);
  assert.equal(await evaluate('document.querySelector("#pin").getAttribute("aria-pressed")'), 'true');
  await click('#refresh');
  assert.equal(await evaluate('document.querySelector("#refresh").disabled'), true);
  await waitFor('!document.querySelector("#sync").textContent.includes("正在刷新")');
  await click('#settings-open');
  assert.equal(await evaluate('document.querySelector("#settings").open'), true);
  assert.equal(await evaluate('document.querySelectorAll(".readonly-row").length'), 3);
  await screenshot('chrome-settings');
  await click('#show-dots');
  assert.equal(await evaluate('document.querySelectorAll(".dots").length'), 0);
  await click('#display-mode');
  await key('ArrowDown','ArrowDown',40);
  await key('Enter','Enter',13);
  assert.equal(await evaluate('document.querySelector("#display-mode").value'), 'remaining');
  await click('#settings-close');
  await click('#chip-codex');
  assert.match(await evaluate('document.querySelector("#sync").textContent'), /显示剩余/);
  for (const id of ['claude', 'codex']) {
    await key('Escape', 'Escape', 27);
    await evaluate(`(async()=>{const {demoSnapshot}=await import('./demo.mjs');const s=demoSnapshot();
      s.providers.find(p=>p.id===${JSON.stringify(id)}).accounts[0].windows[0].usedPercent=100;
      window.hud.receive(s)})()`);
    await click(`#chip-${id}`);
    assert.equal(await evaluate(`document.querySelector("#chip-${id} .availability").textContent`), '不可用');
    assert.equal(await evaluate('document.querySelector("#accounts .availability").textContent'), '不可用');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#accounts .availability")).color'), 'rgb(255, 107, 94)');
    await screenshot(`chrome-${id}-unavailable`);
  }
  await evaluate(`(async()=>{const {demoSnapshot}=await import('./demo.mjs');const s=demoSnapshot();
    s.providers[0].accounts[0].label='<img src=x onerror=alert(1)>';
    s.providers[0].accounts[0].status='stale';
    s.providers[0].accounts[0].notice='网络不可用；这是上次观测。';
    s.providers[0].accounts[1].windows=[];s.providers[0].accounts[1].status='unavailable';
    window.hud.receive(s)})()`);
  assert.equal(await evaluate('document.querySelector(".account-email img")'), null);
  assert.match(await evaluate('document.querySelector("#accounts").textContent'), /上次剩余/);
  assert.match(await evaluate('document.querySelector("#accounts").textContent'), /不等于未使用/);
  assert.equal(await evaluate('document.querySelector("#accounts .availability").textContent'), '未知');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#accounts .availability")).color'), 'rgb(150, 150, 150)');
  await screenshot('chrome-unavailable');
  await evaluate(`(async()=>{const {demoSnapshot}=await import('./demo.mjs');const s=demoSnapshot();
    const p=s.providers.find(p=>p.id==='agy');p.accounts=[{
      id:'demo-agy',label:'#1 · ag•••@example.com',plan:'',lastUsed:true,status:'live',notice:'',
      observedAt:Date.now(),blocked:false,windows:[
        {id:'gemini-week',label:'Gemini Models / Weekly Limit',usedPercent:12,resetsAt:null},
        {id:'gemini-five',label:'Gemini Models / Five Hour Limit',usedPercent:34,resetsAt:null},
      ]}];window.hud.receive(s)})()`);
  const agyText = await evaluate('document.querySelector("#chip-agy").textContent');
  assert.match(agyText, /Gemini 周.*\d+%.*Gemini 5h.*\d+%/);
  assert.doesNotMatch(agyText, /Weekly Limit|Five Hour Limit/);
  await screenshot('chrome-agy-compact');
  await cdp('Emulation.setDeviceMetricsOverride', {width:375,height:850,deviceScaleFactor:1,mobile:false});
  await sleep(200);
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
  assert.ok(await evaluate('document.querySelector("#panel").getBoundingClientRect().right <= innerWidth'));
  await screenshot('chrome-narrow');
  await cdp('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await key('Escape', 'Escape', 27);
  await evaluate(`(async()=>{const {demoSnapshot}=await import('./demo.mjs');const s=demoSnapshot();
    const a=s.providers.find(p=>p.id==='claude').accounts[0];
    a.status='stale';a.notice='CLI 暂未返回额度。';a.queryError='quota_unavailable';a.retryAt=Date.now()+300000;
    window.hud.receive(s)})()`);
  await click('#chip-claude');
  assert.match(await evaluate('document.querySelector("#accounts").textContent'), /暂停额度查询，最早 \d{2}:\d{2} 自动重试/);
  assert.equal(await evaluate('document.querySelector("#accounts .availability").textContent'), '未知');
  assert.match(await evaluate('document.querySelector("#accounts").textContent'), /上次剩余/);
  await screenshot('chrome-claude-retry');
  // Supply one extra registration at the module seam. No UI/core file or
  // credentials are modified; the added source has no synthetic quota.
  const sources = JSON.parse(await readFile(new URL('../extension/sources.json', import.meta.url), 'utf8'));
  sources.push({
    id: 'test-source', title: 'Test', panelTitle: '测试来源 · 合成注册',
    subtitle: 'Synthetic registration only', position: 3, accountAlias: '测试账号', accountBadge: '',
    managementTitle: 'Test', managementNotice: 'Synthetic only', reader: 'test-source.mjs',
  });
  socket.addEventListener('message', ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Fetch.requestPaused') void cdp('Fetch.fulfillRequest', {
      requestId: m.params.requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }],
      body: Buffer.from(`export default ${JSON.stringify(sources)};`).toString('base64'),
    }).catch(error => errors.push(error.message));
  });
  await cdp('Fetch.enable', {patterns:[{urlPattern:'*/sources.mjs',requestStage:'Request'}]});
  await cdp('Page.reload', {ignoreCache:true});
  await waitFor('document.querySelectorAll(".chip").length === 4');
  await click('#chip-test-source');
  assert.equal(await evaluate('document.querySelector("#provider-title").textContent'), '测试来源 · 合成注册');
  assert.equal(await evaluate('document.querySelector("#chip-test-source .availability").textContent'), '未知');
  assert.match(await evaluate('document.querySelector("#sync").textContent'), /0 个账号/);
  await screenshot('chrome-third-source');
  assert.deepEqual(errors, []);
  console.log('Chrome CDP: interaction regression, AGY panel, retry notice, and additional source without UI branches: PASS');
} finally {
  socket.close();
  await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`);
}
