// 真实指针回归：node pointer.mjs <file-url> [width] [height]
// 需要先启动 Edge：msedge --headless=new --remote-debugging-port=9222 --user-data-dir=...
import { argv, exit } from 'node:process';

const url = argv[2];
const W = Number(argv[3] || 390);
const H = Number(argv[4] || 844);
if (!url) {
  console.error('用法: node pointer.mjs <file-url> [width] [height]');
  exit(2);
}

const rpc = async (p, opt) => (await fetch('http://127.0.0.1:9222' + p, opt)).json();

async function main() {
  const target = await rpc('/json/new?' + encodeURIComponent(url), { method: 'PUT' });
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((res) => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await new Promise((res) => ws.addEventListener('open', res));
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: W < 620 });
  await send('Page.navigate', { url });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) {
      throw new Error(r.result.exceptionDetails.text + ' ' + JSON.stringify(r.result.exceptionDetails.exception));
    }
    return r.result && r.result.result && r.result.result.value;
  };
  // 出题是分片异步的，遮罩没消失前所有输入都被 busy guard 拦下，必须等
  const waitFor = async (expression, timeoutMs = 20000) => {
    const t0 = Date.now();
    for (;;) {
      if (await ev(expression)) return true;
      if (Date.now() - t0 > timeoutMs) return false;
      await sleep(150);
    }
  };
  const click = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(120);
  };
  const center = async (sel) => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);

  const out = [];
  const ok = (name, cond, msg) => out.push({ name, ok: !!cond, msg: msg || '' });

  await ev(`(async()=>{await window.__wind.ready;await window.__wind.newGame('easy');window.__wind.closeSheet();return 1})()`);
  if (!await waitFor(`!document.querySelector('#gen.show')`)) throw new Error('出题遮罩未消失');
  await sleep(200);

  const cell = await ev(`(()=>{const g=window.__wind;for(let i=0;i<81;i++){if(!g.values[i]&&!g.markAt(i)){const r=g.cells[i].getBoundingClientRect();return {i,x:r.x+r.width/2,y:r.y+r.height/2}}}})()`);
  await click(cell.x, cell.y);
  ok('点击格子能选中', await ev(`window.__wind.selected===${cell.i}`), 'i=' + cell.i);

  const dig = await ev(`window.__wind.solution[${cell.i}]`);
  const key = await center('.key[data-d="' + dig + '"]');
  await click(key.x, key.y);
  ok('点击数字键落子', await ev(`window.__wind.values[${cell.i}]===${dig}`), `d=${dig}`);

  const undo = await center('.tool[data-act="undo"]');
  await click(undo.x, undo.y);
  ok('点击撤销可回退', await ev(`window.__wind.values[${cell.i}]===0 && window.__wind.redoStack.length===1`));

  const cell2 = await ev(`(()=>{const g=window.__wind;for(let i=80;i>=0;i--){if(!g.values[i]&&!g.markAt(i)){const r=g.cells[i].getBoundingClientRect();return {i,x:r.x+r.width/2,y:r.y+r.height/2}}}})()`);
  await ev(`window.__wind.toast('提示条遮挡测试，点下面的格子应该还能选中')`);
  await sleep(250);
  await click(cell2.x, cell2.y);
  ok('提示条不拦截格子点击', await ev(`window.__wind.selected===${cell2.i}`), 'i=' + cell2.i);

  const marked = await ev(`(()=>{const g=window.__wind;const m=g.marks[0];if(!m)return null;const r=g.cells[m.i].getBoundingClientRect();return {i:m.i,d:m.d,x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  if (marked) {
    await click(marked.x, marked.y);
    ok('点击标记格直接落子', await ev(`window.__wind.values[${marked.i}]===${marked.d}`), `i=${marked.i}`);
  } else ok('点击标记格直接落子', true, '无标记可点');

  const timer = await center('#btn-timer');
  await click(timer.x, timer.y);
  const paused = await ev(`window.__wind.paused && window.__wind.el.mask.classList.contains('show')`);
  const selBefore = await ev(`window.__wind.selected`);
  const cell3 = await ev(`(()=>{const g=window.__wind;for(let i=0;i<81;i++){if(!g.values[i]&&!g.markAt(i)){const r=g.cells[i].getBoundingClientRect();return {i,x:r.x+r.width/2,y:r.y+r.height/2}}}})()`);
  await click(cell3.x, cell3.y);
  ok('暂停遮罩拦住棋盘且点击可恢复', paused && await ev(`!window.__wind.paused && window.__wind.selected===${selBefore}`), '暂停=' + paused);

  const menu = await center('.tool[data-act="menu"]');
  await click(menu.x, menu.y);
  const opened = await ev(`window.__wind.el.modal.classList.contains('show')`);
  await click(10, 10);   // 点弹层外的遮罩关闭
  ok('菜单可开可关', opened && await ev(`!window.__wind.el.modal.classList.contains('show')`));

  const inside = await ev(`(()=>{const g=window.__wind;const b=g.el.board.getBoundingClientRect(),p=g.el.pad.getBoundingClientRect();return b.left>=0&&b.right<=innerWidth+1&&p.bottom<=innerHeight+1&&p.left>=0})()`);
  ok('棋盘与键盘都在视口内', inside, `${W}x${H}`);

  console.log(JSON.stringify(out));
  try { await fetch('http://127.0.0.1:9222/json/close/' + target.id); } catch (e) { /* 忽略 */ }
  const failed = out.filter((r) => !r.ok);
  exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.error('ERR', e); exit(1); });