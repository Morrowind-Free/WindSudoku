#!/usr/bin/env node
/**
 * 构建：把 src/shell.html + src/engine.mjs + src/ui.js 拼成单文件游戏。
 *
 *   用法：node scripts/build.mjs           写入 dist/
 *         node scripts/build.mjs --check   只校验 dist/ 是否与源码一致（CI 使用）
 *
 * 产物：
 *   dist/Wind数独<ver>.html   版本化产物，用于发布 / 直接分发
 *   dist/index.html           同一份内容，供 GitHub Pages 与本地预览
 *   dist/test-runner.html     页面内自测入口（跳转 index.html?test=1）
 *
 * 版本号唯一来源是 package.json 的 version；页面里的版本徽章由这里覆写。
 * 所有文本统一成 LF 后写出，保证 Windows / macOS / Linux 与 CI 产物逐字节一致。
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const CHECK = process.argv.includes('--check');

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const [major, minor, patch] = pkg.version.split('.').map(Number);
if ([major, minor, patch].some((n) => !Number.isInteger(n))) {
  throw new Error(`package.json 的 version 不是合法的 semver: ${pkg.version}`);
}
// 页面徽章沿用 v1.0 这样的短版本号；有补丁位时才显示三段
const VER = patch ? `v${major}.${minor}.${patch}` : `v${major}.${minor}`;

const read = (rel) => {
  const file = join(ROOT, rel);
  if (!existsSync(file)) throw new Error(`缺少源文件: ${rel}`);
  return readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
};

const head = read('src/shell.html');
const core = read('src/engine.mjs');
const ui = read('src/ui.js');

for (const marker of ['id="ver"', '</head>']) {
  if (!head.includes(marker)) throw new Error(`src/shell.html 缺少标记 ${marker}，构建中止`);
}

const html =
  head.replace(/(?<=<span class="ver" id="ver">)v[\d.]+(?=<\/span>)/, VER) +
  '\n' + core +
  '\n\n' + ui +
  '\n  </script>\n</body>\n</html>\n';

const gameName = `Wind数独${VER}.html`;

const testRunner = `<!DOCTYPE html>
<!-- 由 scripts/build.mjs 生成，请勿手改 -->
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wind数独 - 测试启动器</title>
<script>
  // ?test=1 会在页面内跑完整自测并显示报告
  const GAME = ${JSON.stringify(gameName)};
  const TEST_URL = encodeURI(GAME) + '?test=1';
  window.location.replace(TEST_URL);
</script>
</head>
<body>
  <p>正在跳转到测试模式…</p>
  <p>如果没有自动跳转，请手动打开 <a id="manual" href="#">测试页面</a>。</p>
  <script>
    const a = document.getElementById('manual');
    a.href = TEST_URL;
    a.textContent = GAME + '?test=1';
  </script>
</body>
</html>
`;

const outputs = [
  { file: gameName, content: html },
  { file: 'index.html', content: html },
  { file: 'test-runner.html', content: testRunner }
];

if (CHECK) {
  const stale = [];
  for (const { file, content } of outputs) {
    const target = join(DIST, file);
    if (!existsSync(target)) stale.push(`${file}（缺失）`);
    else if (readFileSync(target, 'utf8') !== content) stale.push(file);
  }
  if (stale.length) {
    console.error(`dist/ 与源码不一致：${stale.join('、')}\n请运行 npm run build 后提交产物。`);
    process.exit(1);
  }
  console.log(`dist/ 与源码一致（${VER}）`);
  process.exit(0);
}

mkdirSync(DIST, { recursive: true });
for (const { file, content } of outputs) {
  const target = join(DIST, file);
  writeFileSync(target, content, 'utf8');
  const kb = (Buffer.byteLength(content, 'utf8') / 1024).toFixed(1);
  console.log(`written: ${relative(ROOT, target)}  ${kb} KB`);
}
console.log(`\n构建完成 ${VER} · 单文件零依赖，直接双击 ${relative(ROOT, join(DIST, gameName))} 即可开始`);