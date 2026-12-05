// 冒烟测试：跑得快、断言硬，护住"唯一解 / 逻辑可解 / 单文件产物"三条底线。
// 完整的出题与技巧审计在 validate.mjs 与 stress.mjs。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { loadCore } from './engine-loader.mjs';

const C = loadCore();

const KNOWN = '010000000000920080900003602000030008039010460080609000008000000004007090060508001';
const toGrid = (s) => s.split('').map(Number);

const unitsValid = (grid) => {
  for (const unit of C.UNITS) {
    const seen = new Set();
    for (const i of unit) {
      const v = grid[i];
      if (!v) return false;
      if (seen.has(v)) return false;
      seen.add(v);
    }
  }
  return true;
};

test('makeFullGrid 生成合法终盘', () => {
  const grid = C.makeFullGrid();
  assert.equal(grid.length, 81);
  assert.ok(unitsValid(grid), '终盘每行/列/宫都应是 1-9 不重复');
});

test('已知题有且只有一个解', () => {
  assert.equal(C.countSolutions(toGrid(KNOWN), 2), 1);
});

test('逻辑推演不会与唯一解矛盾（已知题）', () => {
  const puzzle = toGrid(KNOWN);
  const solved = C.solveGrid(puzzle);
  const solver = new C.LogicSolver(puzzle);
  solver.run(4);
  // 这道题需要 L4 以上的技巧才能推完，这里只要求"推出来的每一步都对"
  const placed = solver.g.filter(Boolean).length;
  assert.ok(placed > C.countHints(puzzle), '至少应推出新的一格');
  for (let i = 0; i < 81; i++) {
    if (solver.g[i]) assert.equal(solver.g[i], solved[i], `第 ${i} 格推错了`);
  }
});

test('简单档出题满足：唯一解 + 逻辑可解 + 已知数在区间内', () => {
  const cfg = C.DIFFICULTY.easy;
  const { puzzle, solution } = C.generatePuzzle('easy');
  const hints = C.countHints(puzzle);
  const analysis = C.analyze(puzzle);

  assert.ok(analysis.unique, '必须唯一解');
  assert.ok(analysis.solved, '必须纯逻辑可解');
  assert.ok(hints >= cfg.minHints && hints <= cfg.maxHints, `已知数 ${hints} 不在 ${cfg.minHints}-${cfg.maxHints}`);
  assert.ok(analysis.maxLevel >= cfg.minLevel && analysis.maxLevel <= cfg.maxLevel, `等级 L${analysis.maxLevel} 超出区间`);

  for (let i = 0; i < 81; i++) {
    if (puzzle[i]) assert.equal(puzzle[i], solution[i], `第 ${i} 格与答案矛盾`);
  }
});

test('自动候选数不会删掉正确答案', () => {
  const { puzzle, solution } = C.generatePuzzle('easy');
  const values = Uint8Array.from(puzzle);
  // 故意只填一部分，留出候选推理的空间
  for (let i = 0; i < 81 && values.filter(Boolean).length < 40; i++) {
    if (!values[i] && i % 3 === 0) values[i] = solution[i];
  }
  const candidates = C.autoCandidates(values);
  for (let i = 0; i < 81; i++) {
    if (values[i]) continue;
    assert.ok(candidates[i], `第 ${i} 格候选数被清空`);
    assert.ok(candidates[i] & (1 << solution[i]), `第 ${i} 格丢了正确答案 ${solution[i]}`);
  }
});

test('dist/ 产物存在且保持单文件（无外链脚本、样式与字体）', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const [major, minor, patch] = pkg.version.split('.');
  const ver = Number(patch) ? `v${major}.${minor}.${patch}` : `v${major}.${minor}`;
  const artifact = new URL(`../dist/Wind数独${ver}.html`, import.meta.url);

  assert.ok(existsSync(artifact), '缺少构建产物，请先运行 npm run build');
  const html = readFileSync(artifact, 'utf8');
  assert.ok(html.includes(`>${ver}<`), '页面里的版本徽章与 package.json 不一致');
  assert.ok(!/<script[^>]+src=/i.test(html), '不允许外链脚本');
  assert.ok(!/<link[^>]+rel=["']?stylesheet/i.test(html), '不允许外链样式表');
  assert.ok(!/https?:\/\/[^\s"']+\.(?:woff2?|ttf|otf)/i.test(html), '不允许外链字体');
});