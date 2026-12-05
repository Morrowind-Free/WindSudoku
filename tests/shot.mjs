// node shot.mjs <url> <out.png> <width> <height> [waitMs]
import fs from 'fs';
const [url, out, w, h, waitMs] = [process.argv[2], process.argv[3], +process.argv[4] || 390, +process.argv[5] || 844, +process.argv[6] || 4000];
const rpc = async (p, opt) => (await fetch('http://127.0.0.1:9222' + p, opt)).json();
const target = await rpc('/json/new?' + encodeURIComponent(url), { method: 'PUT' });
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: w < 600 });
await send('Page.navigate', { url });
await new Promise((r) => setTimeout(r, waitMs));
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
console.log('saved ' + out);
try { await fetch('http://127.0.0.1:9222/json/close/' + target.id); } catch (e) {}
process.exit(0);