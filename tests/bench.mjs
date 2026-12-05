import { loadCore } from './engine-loader.mjs';

const C = loadCore();

const N = Number(process.argv[2] || 5);
const diffs = process.argv[3] ? process.argv[3].split(',') : ['easy', 'medium', 'hard'];

for (const d of diffs) {
  const cfg = C.DIFFICULTY[d];
  let hit = 0, sumHints = 0, sumMs = 0, levels = {};
  const rows = [];
  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    const r = C.generatePuzzle(d);
    const ms = performance.now() - t0;
    sumMs += ms;
    const hints = C.countHints(r.puzzle);
    const a = C.analyze(r.puzzle);
    sumHints += hints;
    levels[a.maxLevel] = (levels[a.maxLevel] || 0) + 1;
    const ok = a.unique && a.solved && hints >= cfg.minHints && hints <= cfg.maxHints &&
      a.maxLevel >= cfg.minLevel && a.maxLevel <= cfg.maxLevel;
    if (ok) hit++;
    rows.push(`${ok ? 'OK ' : '   '} hints=${hints} lv=${a.maxLevel} tech=${a.tech} uniq=${a.unique} solved=${a.solved} ${ms.toFixed(0)}ms`);
  }
  console.log(`\n== ${d} (${cfg.minHints}-${cfg.maxHints} hints, lv${cfg.minLevel}-${cfg.maxLevel})`);
  console.log(rows.join('\n'));
  console.log(`命中 ${hit}/${N}  平均提示 ${(sumHints / N).toFixed(1)}  平均耗时 ${(sumMs / N).toFixed(0)}ms  等级分布 ${JSON.stringify(levels)}`);
}