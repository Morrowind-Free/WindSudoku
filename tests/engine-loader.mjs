// 统一的引擎加载入口：测试脚本都从这里拿 WindCore。
//
// engine.mjs 会被 build.mjs 原样内联进单文件 HTML 的普通 <script>，因此它不能写
// export（会变成语法错误），只能挂在 globalThis.WindCore 上。这里用 Function 求值
// 拿到同一个对象，既不改动源码形态，也避免每个测试各写一份加载逻辑。
import { readFileSync } from 'node:fs';

export function loadCore() {
  const code = readFileSync(new URL('../src/engine.mjs', import.meta.url), 'utf8');
  return new Function(code + '\nreturn globalThis.WindCore;')();
}