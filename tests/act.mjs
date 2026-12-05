// node act.mjs <url> <out.png> <w> <h> <js> [waitMs]
import fs from 'fs';
const [url, out, w, h, js, waitMs] = [process.argv[2], process.argv[3], +process.argv[4] || 390, +process.argv[5] || 844, process.argv[6] || '', +process.argv[7] || 3000];
const rpc = async (p, opt) => (await fetch('http://127.0.0.1:9222' + p, opt)).json();
const target = await rpc('/json/new?' + encodeURIComponent(url), { method: 'PUT' });
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const pending = new Map(); const logs = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + ((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text));
  if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.args.map((a) => a.value ?? a.description ?? a.type).join(' '));
});
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: w < 600 });
await send('Page.navigate', { url });
await new Promise((r) => setTimeout(r, waitMs));
if (js) {
  const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true });
  if (r.result.exceptionDetails) console.log('JS ERR ' + JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  else console.log('JS RESULT ' + JSON.stringify(r.result.result.value));
  await new Promise((r2) => setTimeout(r2, 600));
}
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
if (logs.length) console.log('LOGS ' + logs.join(' | ').slice(0, 800));
console.log('saved ' + out);
try { await fetch('http://127.0.0.1:9222/json/close/' + target.id); } catch (e) {}
process.exit(0);