// 引擎压力回归：node tests/stress.mjs [每档出题数] [每档提示通关局数]
// 覆盖：出题达标、基础标记/自动候选不会删掉正确答案、高级提示能一路接到落子。
import { argv, exit } from 'node:process';
import { loadCore } from './engine-loader.mjs';

const C = loadCore();
const GEN = Number(argv[2] || 60);
const RUN = Number(argv[3] || 25);

let fail = 0;
const bad = (m) => { fail++; if (fail <= 20) console.log('BAD ' + m); };

for (const diff of ['easy', 'medium', 'hard']) {
  const cfg = C.DIFFICULTY[diff];
  let miss = 0;
  const t0 = Date.now();
  for (let i = 0; i < GEN; i++) {
    const r = C.generatePuzzle(diff);
    const h = C.countHints(r.puzzle);
    const a = C.analyze(r.puzzle, true);
    if (!(a.unique && a.solved && h >= cfg.minHints && h <= cfg.maxHints &&
      a.maxLevel >= cfg.minLevel && a.maxLevel <= cfg.maxLevel)) {
      miss++;
      bad(`${diff} 出题不达标 hints=${h} lv=${a.maxLevel} uniq=${a.unique} solved=${a.solved}`);
    }
  }
  console.log(`${diff} 出题 ${GEN} 局 miss=${miss} ${Date.now() - t0}ms`);
}

for (const diff of ['easy', 'medium', 'hard']) {
  let nulls = 0, advTotal = 0, brute = 0;
  for (let t = 0; t < RUN; t++) {
    const r = C.generatePuzzle(diff);
    const sol = r.solution;
    const vals = Uint8Array.from(r.puzzle);
    for (let step = 0; step < 140; step++) {
      for (let g2 = 0; g2 < 140; g2++) {
        const marks = C.basicMarks(vals);
        if (!marks.length) break;
        for (const m of marks) if (m.d !== sol[m.i]) bad(`${diff} 基础标记错 i=${m.i} d=${m.d}`);
        vals[marks[0].i] = marks[0].d;
      }
      if (vals.every(Boolean)) break;
      const adv = C.advancedHint(vals);
      if (!adv) { nulls++; break; }
      advTotal++;
      if (adv.tech === '试数验证') brute++;
      if (adv.d !== sol[adv.i] || vals[adv.i]) bad(`${diff} 高级提示错或指向已填 i=${adv.i} d=${adv.d}`);
      vals[adv.i] = adv.d;
    }
    if (!vals.every((v, i) => v === sol[i])) bad(`${diff} 未解完 空=${vals.filter((v) => !v).length}`);
  }
  console.log(`${diff} 全提示通关 ${RUN} 局 null=${nulls} 高级步=${advTotal} 试数=${brute}`);
}

// 逐技巧审计：每一步删候选都必须保留正解，落子必须等于正解。
// 这能直接指出是哪条 L2/L3/L4 技巧在某类盘面上不成立。
for (const diff of ['easy', 'medium', 'hard']) {
  let steps = 0, adv = 0, broken = 0;
  for (let t = 0; t < Math.min(RUN, 12); t++) {
    const r = C.generatePuzzle(diff);
    const sol = r.solution;
    const vals = Uint8Array.from(r.puzzle);
    for (let g2 = 0; g2 < 140; g2++) {
      const marks = C.basicMarks(vals);
      if (!marks.length) break;
      vals[marks[0].i] = marks[0].d;
    }
    const s = new C.LogicSolver(vals);
    for (let guard = 0; guard < 220; guard++) {
      const one = s.findStep(1);
      if (one) {
        const [i, d] = one.place[0];
        if (d !== sol[i]) { bad(`${diff} ${one.name} 落子错 i=${i} d=${d}`); broken++; break; }
        s.apply(one); steps++;
        continue;
      }
      const st = s.findStep(3) || s.findStep(4) || s.findStep(2);
      if (!st) break;
      let wrong = false;
      for (const [i, d] of st.elim) {
        if (sol[i] === d) { bad(`${diff} ${st.name} 删正确候选 i=${i} d=${d}`); wrong = true; broken++; }
      }
      if (wrong) break;
      s.apply(st); steps++; if (st.level >= 3) adv++;
    }
    if (s.g.some((v, i) => v !== sol[i])) { bad(`${diff} 技巧链未复原正解`); broken++; }
  }
  console.log(`${diff} 逐技巧审计 步=${steps} 高级=${adv} 失败=${broken}`);
}

for (let t = 0; t < 80; t++) {
  const r = C.generatePuzzle(['easy', 'medium', 'hard'][t % 3]);
  const sol = r.solution;
  const vals = Uint8Array.from(r.puzzle);
  for (let k = 0; k < 25; k++) {
    for (let i = 0; i < 81; i++) if (!vals[i] && Math.random() < 0.2) vals[i] = sol[i];
    const cand = C.autoCandidates(vals);
    for (let i = 0; i < 81; i++) {
      if (vals[i]) continue;
      if (!(cand[i] & (1 << sol[i]))) bad(`autoCandidates 删掉正确候选 i=${i}`);
      if (!cand[i]) bad(`候选被清空 i=${i}`);
    }
  }
}
console.log(fail ? `失败 ${fail}` : '全部通过');
exit(fail ? 1 : 0);