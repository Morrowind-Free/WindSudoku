import { loadCore } from './engine-loader.mjs';

const C = loadCore();

let fail = 0;
const check = (name, ok, msg = '') => { if (!ok) { fail++; console.log(`✗ ${name} ${msg}`); } };

// 1. 求解器与逻辑引擎一致性：逻辑解出的盘面必须等于唯一解
for (let t = 0; t < 300; t++) {
  const full = C.makeFullGrid();
  const p = Array.from(full);
  for (let i = 0; i < 81; i++) if (Math.random() < 0.55) p[i] = 0;
  if (C.countSolutions(p, 2) !== 1) continue;
  const s = new C.LogicSolver(p);
  const r = s.run(4);
  if (r.solved) {
    for (let i = 0; i < 81; i++) {
      if (s.g[i] !== full[i]) { check('逻辑解与唯一解一致', false, `t=${t} i=${i} ${s.g[i]}!=${full[i]}`); break; }
    }
    // 无重复数字
    for (let u = 0; u < 27; u++) {
      const seen = new Set();
      for (const i of C.UNITS[u]) {
        const v = s.g[i];
        if (v && seen.has(v)) check('单元不重复', false, `t=${t} unit=${u} v=${v}`);
        seen.add(v);
      }
    }
  }
}

// 2. 难度声明自洽：等级 L 的题在 L-1 级下应无法完成
for (const d of ['easy', 'medium', 'hard']) {
  for (let t = 0; t < 3; t++) {
    const r = C.generatePuzzle(d);
    const a = C.analyze(r.puzzle);
    const hints = C.countHints(r.puzzle);
    const cfg = C.DIFFICULTY[d];
    check(`${d} 唯一解`, a.unique);
    check(`${d} 无试数`, a.solved, `hints=${hints}`);
    check(`${d} 提示数区间`, hints >= cfg.minHints && hints <= cfg.maxHints, `hints=${hints}`);
    check(`${d} 等级区间`, a.maxLevel >= cfg.minLevel && a.maxLevel <= cfg.maxLevel, `lv=${a.maxLevel}`);
    if (a.maxLevel > 1) {
      const lower = new C.LogicSolver(r.puzzle);
      check(`${d} 低阶不可解(maxLevel=${a.maxLevel})`, !lower.run(a.maxLevel - 1).solved);
    }
    // 解的唯一性：与求解器一致
    const solved = C.solveGrid(r.puzzle);
    const ls = new C.LogicSolver(r.puzzle);
    ls.run(4);
    let same = true;
    for (let i = 0; i < 81; i++) if (ls.g[i] !== solved[i]) same = false;
    check(`${d} 逻辑解=唯一解`, same);
    console.log(`${d}: hints=${hints} lv=${a.maxLevel} tech=${a.tech}`);
  }
}

// 3. 若干已知题（文档中的中等题）能被唯一解校验识别
const known = '010000000000920080900003602000030008039010460080609000008000000004007090060508001';
const g = known.split('').map(Number);
check('已知题唯一解', C.countSolutions(g, 2) === 1);
const ks = new C.LogicSolver(g);
const kr = ks.run(4);
console.log('已知题: solved=' + kr.solved + ' lv=' + kr.maxLevel + ' tech=' + kr.tech);

console.log(fail === 0 ? '\n全部通过' : `\n失败 ${fail} 项`);
process.exit(fail ? 1 : 0);