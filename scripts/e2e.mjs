#!/usr/bin/env node
/**
 * 端到端回归：拉起本机 Edge / Chrome 的无头实例，用真实鼠标事件跑 tests/pointer.mjs。
 *
 *   node scripts/e2e.mjs             跑默认视口矩阵（竖屏 + 横屏 + 桌面）
 *   node scripts/e2e.mjs --shots     顺便把 README 用的截图写到 docs/images/
 *   node scripts/e2e.mjs --browser "C:\...\msedge.exe"
 *
 * 需要 Node 22+（内置 WebSocket 与 fetch），不需要装 Playwright / Puppeteer。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 9222;
const URL_ = pathToFileURL(join(ROOT, 'dist', 'index.html')).href;
const SHOTS = process.argv.includes('--shots');
const argBrowser = (() => {
  const i = process.argv.indexOf('--browser');
  return i > -1 ? process.argv[i + 1] : null;
})();

const VIEWPORTS = [
  [320, 568, 'iPhone SE'],
  [375, 667, 'iPhone 8'],
  [390, 844, 'iPhone 14'],
  [412, 915, 'Pixel 7'],
  [768, 1024, 'iPad 竖屏'],
  [844, 390, '手机横屏'],
  [1280, 800, '笔记本'],
  [1920, 1080, '桌面']
];

function findBrowser() {
  const env = process.env;
  const candidates = [
    argBrowser,
    env.BROWSER,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Microsoft\\Edge\\Application\\msedge.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForDevtools(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) return await res.json();
    } catch {
      /* 还没起来 */
    }
    await sleep(200);
  }
  throw new Error(`浏览器没有在 ${timeoutMs}ms 内暴露 CDP 端口 ${PORT}`);
}

/** 开一个标签页，交给 fn 操作，结束后关掉（CDP 的 close 可能返回纯文本，不解析） */
async function withPage(fn) {
  const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let id = 0;
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  });
  const send = (method, params = {}) =>
    new Promise((res) => {
      const mid = ++id;
      pending.set(mid, res);
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
  await new Promise((res) => ws.addEventListener('open', res));
  try {
    return await fn(send);
  } finally {
    try {
      ws.close();
    } catch {
      /* 忽略 */
    }
    try {
      await fetch(`http://127.0.0.1:${PORT}/json/close/${target.id}`);
    } catch {
      /* 忽略 */
    }
  }
}

async function capture({ width, height, theme, out }) {
  await withPage(async (send) => {
    await send('Page.enable');
    await send('Runtime.enable');
    // 主题与存档都写进 localStorage，必须在页面脚本运行前设好；顺手清掉上一张截图留下的存档
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source:
        'try{' +
        "Object.keys(localStorage).filter((k)=>k.indexOf('wind_sudoku_')===0).forEach((k)=>localStorage.removeItem(k));" +
        (theme === 'dark' ? "localStorage.setItem('wind_sudoku_theme','dark');" : '') +
        '}catch(e){}'
    });
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 2,
      mobile: width < 620
    });
    await send('Page.navigate', { url: URL_ });

    // 等到开局完成、出题遮罩消失，并确认盘面是正方形（布局按 px 写入，可能晚一拍）
    let square = false;
    for (let i = 0; i < 60; i++) {
      const r = await send('Runtime.evaluate', {
        expression:
          '(async()=>{if(!window.__wind||!window.__wind.ready)return "";' +
          'await window.__wind.ready;' +
          "if(document.querySelector('#gen.show'))return '';" +
          'const b=document.querySelector(".board").getBoundingClientRect();' +
          'return Math.abs(b.width-b.height)<=1 && b.width>200 ? "ok" : ""})()',
        awaitPromise: true,
        returnByValue: true
      });
      if (r.result?.result?.value === 'ok') {
        square = true;
        break;
      }
      await sleep(200);
    }
    if (!square) throw new Error(`${width}x${height} 盘面没有在预期时间内完成布局`);
    await sleep(400);

    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
    console.log(`  saved ${out.replace(ROOT + '\\', '').replace(ROOT + '/', '')}`);
  });
}

async function main() {
  if (!existsSync(join(ROOT, 'dist', 'index.html'))) {
    console.error('dist/ 不存在，请先运行 npm run build');
    process.exit(1);
  }

  const browser = findBrowser();
  if (!browser) {
    console.error('没找到 Edge / Chrome，可用 --browser 指定可执行文件路径');
    process.exit(1);
  }

  const profile = mkdtempSync(join(tmpdir(), 'wind-sudoku-e2e-'));
  console.log(`浏览器: ${browser}`);
  console.log(`临时配置: ${profile}\n`);

  const child = spawn(
    browser,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      'about:blank'
    ],
    { stdio: 'ignore' }
  );

  let failed = 0;
  try {
    await waitForDevtools();

    console.log(`真实指针回归（${VIEWPORTS.length} 个视口）`);
    for (const [w, h, name] of VIEWPORTS) {
      let ok = false;
      let detail = '';
      // 出题是随机的，个别盘面可能慢一拍，失败重试一次再算账
      for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
        const r = spawnSync(process.execPath, [join(ROOT, 'tests', 'pointer.mjs'), URL_, String(w), String(h)], {
          cwd: ROOT,
          encoding: 'utf8'
        });
        ok = r.status === 0;
        detail = (r.stdout || r.stderr || '').trim().split('\n').pop() || '';
      }
      if (!ok) failed++;
      console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name} ${w}x${h}${ok ? '' : '  ' + detail.slice(0, 300)}`);
    }

    if (SHOTS) {
      console.log('\n截图');
      const dir = join(ROOT, 'docs', 'images');
      await capture({ width: 390, height: 844, theme: 'light', out: join(dir, 'screenshot-light.png') });
      await capture({ width: 390, height: 844, theme: 'dark', out: join(dir, 'screenshot-dark.png') });
      await capture({ width: 1280, height: 800, theme: 'light', out: join(dir, 'screenshot-desktop.png') });
    }
  } finally {
    child.kill();
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    }
    await sleep(300);
    rmSync(profile, { recursive: true, force: true });
  }

  if (failed) {
    console.error(`\n${failed} 个视口失败`);
    process.exit(1);
  }
  console.log('\n端到端回归全部通过');
}

main().catch((e) => {
  console.error('ERR', e);
  process.exit(1);
});