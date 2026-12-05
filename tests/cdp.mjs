// CDP driver: node cdp.mjs <url> [expr] [timeoutMs] [width] [height]
const url = process.argv[2];
const expr = process.argv[3] || 'JSON.stringify(window.__TEST__||null)';
const timeout = Number(process.argv[4] || 180000);
const W = Number(process.argv[5] || 0);
const H = Number(process.argv[6] || 0);

const rpc = async (p, opt) => (await fetch('http://127.0.0.1:9222' + p, opt)).json();

async function main() {
  // 每个用例开新标签页，避免复用旧页面
  const target = await rpc('/json/new?' + encodeURIComponent(url), { method: 'PUT' });
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const logs = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      logs.push(m.params.args.map((a) => a.value ?? a.description ?? a.type).join(' '));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      logs.push('EXCEPTION: ' + ((d.exception && d.exception.description) || d.text));
    }
  });
  const send = (method, params = {}) => new Promise((res) => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await new Promise((res) => ws.addEventListener('open', res));
  await send('Runtime.enable');
  await send('Page.enable');
  if (W && H) await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: W < 600 });
  await send('Page.navigate', { url });

  const t0 = Date.now();
  let value = 'TIMEOUT';
  const meta = {};
  for (;;) {
    if (Date.now() - t0 > timeout) break;
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    const v = r.result && r.result.result && r.result.result.value;
    if (v) { value = v; break; }
    await new Promise((r2) => setTimeout(r2, 200));
  }
  const m = await send('Runtime.evaluate', {
    expression: 'JSON.stringify({w:innerWidth,h:innerHeight,sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight,dpr:devicePixelRatio})',
    returnByValue: true
  });
  console.log('ELAPSED_MS=' + (Date.now() - t0));
  console.log('VIEWPORT=' + (m.result.result.value || ''));
  if (logs.length) console.log('LOGS:\n' + logs.join('\n'));
  console.log('VALUE:\n' + value);
  // 关闭标签页时 CDP 可能返回纯文本（Target is closing），这里不做 JSON 解析
  try { await fetch('http://127.0.0.1:9222/json/close/' + target.id); } catch (e) { /* 忽略 */ }
  process.exit(0);
}
main().catch((e) => { console.error('ERR', e); process.exit(1); });