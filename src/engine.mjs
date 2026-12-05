/* ============================================================
 * Wind数独 · 核心引擎（纯逻辑，无 DOM 依赖）
 * 供页面内联使用，也可被 src/ 下的 Node 校验脚本单独加载
 * ============================================================ */

/* ---------- 位运算与常量表 ---------- */
const ALL = 0x3fe;                       // 数字 1..9 的位掩码
const POP = new Uint8Array(1024);        // 掩码 -> 个数
const DIGOF = new Uint8Array(1024);      // 单 bit -> 数字
for (let m = 0; m < 1024; m++) {
  let c = 0;
  for (let d = 1; d <= 9; d++) if (m & (1 << d)) c++;
  POP[m] = c;
}
for (let d = 1; d <= 9; d++) DIGOF[1 << d] = d;

const rowOf = (i) => (i / 9) | 0;
const colOf = (i) => i % 9;
const boxOf = (i) => (((i / 9) | 0) / 3 | 0) * 3 + ((i % 9) / 3 | 0);
const seats = (r, c) => r * 9 + c;

/* 27 个单元（9 行 + 9 列 + 9 宫） */
const UNITS = [];
const ROWS = [], COLS = [], BOXES = [];
for (let r = 0; r < 9; r++) {
  const u = [];
  for (let c = 0; c < 9; c++) u.push(seats(r, c));
  ROWS.push(u); UNITS.push(u);
}
for (let c = 0; c < 9; c++) {
  const u = [];
  for (let r = 0; r < 9; r++) u.push(seats(r, c));
  COLS.push(u); UNITS.push(u);
}
for (let b = 0; b < 9; b++) {
  const u = [];
  const br = ((b / 3) | 0) * 3, bc = (b % 3) * 3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) u.push(seats(br + i, bc + j));
  BOXES.push(u); UNITS.push(u);
}
/* 每个格子的 20 个关联格 */
const PEERS = [];
for (let i = 0; i < 81; i++) {
  const s = new Set();
  for (const k of ROWS[rowOf(i)]) s.add(k);
  for (const k of COLS[colOf(i)]) s.add(k);
  for (const k of BOXES[boxOf(i)]) s.add(k);
  s.delete(i);
  PEERS.push([...s]);
}

const shuffle = (arr, rnd) => {
  for (let i = arr.length - 1; i > 0; i--) {
    const r = rnd || Math.random;
    const j = (r() * (i + 1)) | 0;
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
};

/* ---------- 快速求解器（MRV + 位掩码，用于唯一解校验） ---------- */

/**
 * 统计解的个数（最多 limit 个），用于唯一解校验
 * @param {ArrayLike<number>} src 81 格盘面，0 表示空
 * @returns {number} 解的个数（截断到 limit）
 */
function countSolutions(src, limit = 2) {
  const g = Uint8Array.from(src);
  const rows = new Int16Array(9), cols = new Int16Array(9), boxes = new Int16Array(9);
  for (let i = 0; i < 81; i++) {
    const v = g[i];
    if (!v) continue;
    const bit = 1 << v;
    const r = rowOf(i), c = colOf(i), b = boxOf(i);
    if (rows[r] & bit || cols[c] & bit || boxes[b] & bit) return 0; // 盘面本身非法
    rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit;
  }
  let count = 0;
  const rec = () => {
    let best = -1, bestMask = 0, bestCnt = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const m = ALL & ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]);
      const n = POP[m];
      if (n === 0) return;
      if (n < bestCnt) { bestCnt = n; best = i; bestMask = m; if (n === 1) break; }
    }
    if (best < 0) { count++; return; }
    const r = rowOf(best), c = colOf(best), b = boxOf(best);
    let m = bestMask;
    while (m) {
      const bit = m & -m; m ^= bit;
      g[best] = DIGOF[bit];
      rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit;
      rec();
      g[best] = 0;
      rows[r] ^= bit; cols[c] ^= bit; boxes[b] ^= bit;
      if (count >= limit) return;
    }
  };
  rec();
  return count;
}

/** 生成一个随机的完整终盘 */
function makeFullGrid() {
  const g = new Uint8Array(81);
  const rows = new Int16Array(9), cols = new Int16Array(9), boxes = new Int16Array(9);
  const rec = () => {
    let best = -1, bestMask = 0, bestCnt = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const m = ALL & ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]);
      const n = POP[m];
      if (n === 0) return false;
      if (n < bestCnt) { bestCnt = n; best = i; bestMask = m; if (n === 1) break; }
    }
    if (best < 0) return true;
    const r = rowOf(best), c = colOf(best), b = boxOf(best);
    const bits = [];
    let m = bestMask;
    while (m) { const bit = m & -m; m ^= bit; bits.push(bit); }
    shuffle(bits);
    for (const bit of bits) {
      g[best] = DIGOF[bit];
      rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit;
      if (rec()) return true;
      g[best] = 0;
      rows[r] ^= bit; cols[c] ^= bit; boxes[b] ^= bit;
    }
    return false;
  };
  rec();
  return g;
}

/** 用求解器补全盘面（返回 81 数组，失败返回 null） */
function solveGrid(src) {
  const g = Uint8Array.from(src);
  const rows = new Int16Array(9), cols = new Int16Array(9), boxes = new Int16Array(9);
  for (let i = 0; i < 81; i++) {
    const v = g[i];
    if (!v) continue;
    const bit = 1 << v;
    if (rows[rowOf(i)] & bit || cols[colOf(i)] & bit || boxes[boxOf(i)] & bit) return null;
    rows[rowOf(i)] |= bit; cols[colOf(i)] |= bit; boxes[boxOf(i)] |= bit;
  }
  const rec = () => {
    let best = -1, bestMask = 0, bestCnt = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const m = ALL & ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]);
      const n = POP[m];
      if (n === 0) return false;
      if (n < bestCnt) { bestCnt = n; best = i; bestMask = m; if (n === 1) break; }
    }
    if (best < 0) return true;
    const r = rowOf(best), c = colOf(best), b = boxOf(best);
    const bits = [];
    let m = bestMask;
    while (m) { const bit = m & -m; m ^= bit; bits.push(bit); }
    for (const bit of bits) {
      g[best] = DIGOF[bit];
      rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit;
      if (rec()) return true;
      g[best] = 0;
      rows[r] ^= bit; cols[c] ^= bit; boxes[b] ^= bit;
    }
    return false;
  };
  return rec() ? g : null;
}

/* ---------- 逻辑解题技巧（等级 1 ~ 4） ---------- */

const LEVEL_NAME = {
  1: '唯一余数', 2: '区块/数对', 3: '数组/X-Wing', 4: 'XY-Wing/唯一矩形'
};

class LogicSolver {
  constructor(puzzle) {
    this.g = Int8Array.from(puzzle);
    this.cand = new Int16Array(81);
    this.maxLevel = 0;
    this.steps = 0;
    this.lastTech = null; this.hardestTech = null;
    this.init();
  }

  init() {
    const rows = new Int16Array(9), cols = new Int16Array(9), boxes = new Int16Array(9);
    for (let i = 0; i < 81; i++) {
      const v = this.g[i];
      if (!v) continue;
      const bit = 1 << v;
      rows[rowOf(i)] |= bit; cols[colOf(i)] |= bit; boxes[boxOf(i)] |= bit;
    }
    for (let i = 0; i < 81; i++) {
      if (this.g[i]) { this.cand[i] = 0; continue; }
      this.cand[i] = ALL & ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]);
    }
  }

  solved() {
    for (let i = 0; i < 81; i++) if (!this.g[i]) return false;
    return true;
  }

  /** 落子：更新棋盘与所有关联格候选 */
  place(i, d) {
    this.g[i] = d;
    this.cand[i] = 0;
    const bit = 1 << d;
    for (const p of PEERS[i]) this.cand[p] &= ~bit;
    this.steps++;
  }

  /** 应用一个步骤；若重复落子或出现无候选死格则回滚（防御技巧实现缺陷） */
  apply(step) {
    const snapG = this.g.slice();
    const snapC = this.cand.slice();
    if (step.elim) for (const [i, d] of step.elim) this.cand[i] &= ~(1 << d);
    const placeList = step.place || [];
    for (const [i, d] of placeList) this.place(i, d);
    // 校验 1：落子不能与关联格重复（技巧若算错，宁可不走这一步）
    let bad = false;
    for (const [i, d] of placeList) {
      for (const p of PEERS[i]) if (this.g[p] === d) { bad = true; break; }
      if (bad) break;
    }
    // 校验 2：出现死格说明候选被删干净了，同样回滚
    if (!bad) {
      for (let i = 0; i < 81; i++) {
        if (!this.g[i] && this.cand[i] === 0) { bad = true; break; }
      }
    }
    if (bad) { this.g = snapG; this.cand = snapC; return false; }
    if (step.level > this.maxLevel) {
      this.maxLevel = step.level;
      this.hardestTech = step.name;
    }
    this.lastTech = step.name;
    return true;
  }

  /* ----- 等级 1 ----- */

  nakedSingle() {
    for (let i = 0; i < 81; i++) {
      if (this.g[i]) continue;
      if (POP[this.cand[i]] === 1) return { level: 1, name: '显性唯一', place: [[i, DIGOF[this.cand[i]]]] };
    }
    return null;
  }

  hiddenSingle() {
    for (const unit of UNITS) {
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << d;
        let idx = -1, cnt = 0;
        for (const i of unit) {
          if (this.g[i] === d) { cnt = 0; idx = -1; break; }   // 该数字已存在
          if (!this.g[i] && (this.cand[i] & bit)) { cnt++; idx = i; if (cnt > 1) break; }
        }
        if (cnt === 1) return { level: 1, name: '隐性唯一', place: [[idx, d]] };
      }
    }
    return null;
  }

  /* ----- 等级 2：区块排除 / 数对 ----- */

  pointing() {
    for (let b = 0; b < 9; b++) {
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << d;
        let cells = [];
        for (const i of BOXES[b]) {
          if (this.g[i] === d) { cells = []; break; }
          if (!this.g[i] && (this.cand[i] & bit)) cells.push(i);
        }
        if (cells.length < 2 || cells.length > 3) continue;
        const rows = new Set(cells.map(rowOf)), cols = new Set(cells.map(colOf));
        const elim = [];
        if (rows.size === 1) {
          const r = rowOf(cells[0]);
          for (const i of ROWS[r]) {
            if (boxOf(i) === b || this.g[i]) continue;
            if (this.cand[i] & bit) elim.push([i, d]);
          }
        }
        if (cols.size === 1) {
          const c = colOf(cells[0]);
          for (const i of COLS[c]) {
            if (boxOf(i) === b || this.g[i]) continue;
            if (this.cand[i] & bit) elim.push([i, d]);
          }
        }
        if (elim.length) return { level: 2, name: '区块排除', elim };
      }
    }
    return null;
  }

  claiming() {
    for (let u = 0; u < 18; u++) {           // 9 行 + 9 列
      const unit = u < 9 ? ROWS[u] : COLS[u - 9];
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << d;
        const cells = [];
        for (const i of unit) {
          if (this.g[i] === d) { cells.length = 0; break; }
          if (!this.g[i] && (this.cand[i] & bit)) cells.push(i);
        }
        if (cells.length < 2 || cells.length > 3) continue;
        const boxes = new Set(cells.map(boxOf));
        if (boxes.size !== 1) continue;
        const b = boxOf(cells[0]);
        const elim = [];
        for (const i of BOXES[b]) {
          if (unit.includes(i) || this.g[i]) continue;
          if (this.cand[i] & bit) elim.push([i, d]);
        }
        if (elim.length) return { level: 2, name: '区块排除', elim };
      }
    }
    return null;
  }

  nakedPair() {
    for (const unit of UNITS) {
      const cells = unit.filter(i => !this.g[i] && POP[this.cand[i]] === 2);
      for (let a = 0; a < cells.length; a++) {
        for (let b = a + 1; b < cells.length; b++) {
          const i = cells[a], j = cells[b];
          if (this.cand[i] !== this.cand[j]) continue;
          const mask = this.cand[i];
          const elim = [];
          for (const k of unit) {
            if (k === i || k === j || this.g[k]) continue;
            if (this.cand[k] & mask) {
              let m = this.cand[k] & mask;
              while (m) { const bit = m & -m; m ^= bit; elim.push([k, DIGOF[bit]]); }
            }
          }
          if (elim.length) return { level: 2, name: '显性数对', elim };
        }
      }
    }
    return null;
  }

  hiddenPair() {
    for (const unit of UNITS) {
      const pos = {};
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << d;
        const list = unit.filter(i => !this.g[i] && (this.cand[i] & bit));
        if (list.length === 2) pos[d] = list;
      }
      const ds = Object.keys(pos).map(Number);
      for (let a = 0; a < ds.length; a++) {
        for (let b = a + 1; b < ds.length; b++) {
          const p1 = pos[ds[a]], p2 = pos[ds[b]];
          if (p1[0] !== p2[0] || p1[1] !== p2[1]) continue;
          const mask = (1 << ds[a]) | (1 << ds[b]);
          const elim = [];
          for (const k of p1) {
            let extra = this.cand[k] & ~mask;
            while (extra) { const bit = extra & -extra; extra ^= bit; elim.push([k, DIGOF[bit]]); }
          }
          if (elim.length) return { level: 2, name: '隐性数对', elim };
        }
      }
    }
    return null;
  }

  /* ----- 等级 3：三数组 / X-Wing ----- */

  nakedSubset(n) {
    const label = n === 3 ? '显性三数组' : '显性四数组';
    for (const unit of UNITS) {
      const cells = unit.filter(i => !this.g[i] && POP[this.cand[i]] <= n && POP[this.cand[i]] > 1);
      if (cells.length < n) continue;
      const pick = [];
      const walk = (start) => {
        if (pick.length === n) {
          let mask = 0;
          for (const i of pick) mask |= this.cand[i];
          if (POP[mask] !== n) return null;
          const elim = [];
          for (const k of unit) {
            if (this.g[k] || pick.includes(k)) continue;
            let extra = this.cand[k] & mask;
            while (extra) { const bit = extra & -extra; extra ^= bit; elim.push([k, DIGOF[bit]]); }
          }
          return elim.length ? { level: 3, name: label, elim } : null;
        }
        for (let i = start; i < cells.length; i++) {
          pick.push(cells[i]);
          const r = walk(i + 1);
          pick.pop();
          if (r) return r;
        }
        return null;
      };
      const res = walk(0);
      if (res) return res;
    }
    return null;
  }

  hiddenSubset(n) {
    const label = n === 3 ? '隐性三数组' : '隐性四数组';
    for (const unit of UNITS) {
      const pos = [];
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << d;
        const list = unit.filter(i => !this.g[i] && (this.cand[i] & bit));
        if (list.length >= 2 && list.length <= n) pos.push({ d, list });
      }
      if (pos.length < n) continue;
      const pick = [];
      const walk = (start) => {
        if (pick.length === n) {
          const set = new Set();
          let mask = 0;
          for (const p of pick) { p.list.forEach(i => set.add(i)); mask |= 1 << p.d; }
          if (set.size !== n) return null;
          const elim = [];
          for (const k of set) {
            let extra = this.cand[k] & ~mask;
            while (extra) { const bit = extra & -extra; extra ^= bit; elim.push([k, DIGOF[bit]]); }
          }
          return elim.length ? { level: 3, name: label, elim } : null;
        }
        for (let i = start; i < pos.length; i++) {
          pick.push(pos[i]);
          const r = walk(i + 1);
          pick.pop();
          if (r) return r;
        }
        return null;
      };
      const res = walk(0);
      if (res) return res;
    }
    return null;
  }

  xWing() {
    // 以行为基：两行中数字 d 都只出现在相同的两列
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << d;
      const rowPos = [];
      for (let r = 0; r < 9; r++) {
        const cs = [];
        for (let c = 0; c < 9; c++) if (!this.g[seats(r, c)] && (this.cand[seats(r, c)] & bit)) cs.push(c);
        rowPos.push(cs.length === 2 ? cs : null);
      }
      for (let r1 = 0; r1 < 9; r1++) {
        if (!rowPos[r1]) continue;
        for (let r2 = r1 + 1; r2 < 9; r2++) {
          if (!rowPos[r2]) continue;
          if (rowPos[r1][0] !== rowPos[r2][0] || rowPos[r1][1] !== rowPos[r2][1]) continue;
          const elim = [];
          for (const c of rowPos[r1]) {
            for (let r = 0; r < 9; r++) {
              if (r === r1 || r === r2) continue;
              const i = seats(r, c);
              if (!this.g[i] && (this.cand[i] & bit)) elim.push([i, d]);
            }
          }
          if (elim.length) return { level: 3, name: 'X-Wing', elim };
        }
      }
      // 以列为基
      const colPos = [];
      for (let c = 0; c < 9; c++) {
        const rs = [];
        for (let r = 0; r < 9; r++) if (!this.g[seats(r, c)] && (this.cand[seats(r, c)] & bit)) rs.push(r);
        colPos.push(rs.length === 2 ? rs : null);
      }
      for (let c1 = 0; c1 < 9; c1++) {
        if (!colPos[c1]) continue;
        for (let c2 = c1 + 1; c2 < 9; c2++) {
          if (!colPos[c2]) continue;
          if (colPos[c1][0] !== colPos[c2][0] || colPos[c1][1] !== colPos[c2][1]) continue;
          const elim = [];
          for (const r of colPos[c1]) {
            for (let c = 0; c < 9; c++) {
              if (c === c1 || c === c2) continue;
              const i = seats(r, c);
              if (!this.g[i] && (this.cand[i] & bit)) elim.push([i, d]);
            }
          }
          if (elim.length) return { level: 3, name: 'X-Wing', elim };
        }
      }
    }
    return null;
  }

  /* ----- 等级 4：XY-Wing / XYZ-Wing / 剑鱼 / 唯一矩形 ----- */

  xyWing() {
    const bi = [];
    for (let i = 0; i < 81; i++) if (!this.g[i] && POP[this.cand[i]] === 2) bi.push(i);
    const sees = (a, b) => a !== b && (
      rowOf(a) === rowOf(b) || colOf(a) === colOf(b) || boxOf(a) === boxOf(b));
    for (const pivot of bi) {
      const pm = this.cand[pivot];
      for (const a of bi) {
        if (a === pivot || !sees(pivot, a)) continue;
        const ma = this.cand[a];
        if (POP[ma & pm] !== 1) continue;        // 与枢轴共享恰好一个候选
        const shared = ma & pm;
        const cBit = ma & ~pm;                   // 翼尖独占的候选
        const c = DIGOF[cBit];
        if (!c) continue;
        const want = (pm & ~shared) | cBit;      // 另一个翼尖应为 {另一枢轴候选, c}
        for (const b of bi) {
          if (b === a || b === pivot || !sees(pivot, b)) continue;
          if (this.cand[b] !== want) continue;
          const elim = [];
          for (let k = 0; k < 81; k++) {
            if (this.g[k] || k === a || k === b || k === pivot) continue;
            if (!(this.cand[k] & cBit)) continue;
            if (sees(k, a) && sees(k, b)) elim.push([k, c]);
          }
          if (elim.length) return { level: 4, name: 'XY-Wing', elim };
        }
      }
    }
    return null;
  }

  swordfish() {
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << d;
      const rowPos = [], colPos = [];
      for (let r = 0; r < 9; r++) {
        const cs = [];
        for (let c = 0; c < 9; c++) if (!this.g[seats(r, c)] && (this.cand[seats(r, c)] & bit)) cs.push(c);
        rowPos.push(cs);
      }
      for (let c = 0; c < 9; c++) {
        const rs = [];
        for (let r = 0; r < 9; r++) if (!this.g[seats(r, c)] && (this.cand[seats(r, c)] & bit)) rs.push(r);
        colPos.push(rs);
      }
      for (let r1 = 0; r1 < 7; r1++) {
        if (rowPos[r1].length < 2 || rowPos[r1].length > 3) continue;
        for (let r2 = r1 + 1; r2 < 8; r2++) {
          if (rowPos[r2].length < 2 || rowPos[r2].length > 3) continue;
          for (let r3 = r2 + 1; r3 < 9; r3++) {
            if (rowPos[r3].length < 2 || rowPos[r3].length > 3) continue;
            const set = new Set([...rowPos[r1], ...rowPos[r2], ...rowPos[r3]]);
            if (set.size !== 3) continue;
            const elim = [];
            for (const c of set) {
              for (let r = 0; r < 9; r++) {
                if (r === r1 || r === r2 || r === r3) continue;
                const i = seats(r, c);
                if (!this.g[i] && (this.cand[i] & bit)) elim.push([i, d]);
              }
            }
            if (elim.length) return { level: 4, name: '剑鱼', elim };
          }
        }
      }
      for (let c1 = 0; c1 < 7; c1++) {
        if (colPos[c1].length < 2 || colPos[c1].length > 3) continue;
        for (let c2 = c1 + 1; c2 < 8; c2++) {
          if (colPos[c2].length < 2 || colPos[c2].length > 3) continue;
          for (let c3 = c2 + 1; c3 < 9; c3++) {
            if (colPos[c3].length < 2 || colPos[c3].length > 3) continue;
            const set = new Set([...colPos[c1], ...colPos[c2], ...colPos[c3]]);
            if (set.size !== 3) continue;
            const elim = [];
            for (const r of set) {
              for (let c = 0; c < 9; c++) {
                if (c === c1 || c === c2 || c === c3) continue;
                const i = seats(r, c);
                if (!this.g[i] && (this.cand[i] & bit)) elim.push([i, d]);
              }
            }
            if (elim.length) return { level: 4, name: '剑鱼', elim };
          }
        }
      }
    }
    return null;
  }

  uniqueRectangle() {
    // 唯一矩形 Type 1：三格为 {a,b}，第四格含额外候选
    for (let r1 = 0; r1 < 9; r1++) {
      for (let r2 = r1 + 1; r2 < 9; r2++) {
        for (let c1 = 0; c1 < 9; c1++) {
          for (let c2 = c1 + 1; c2 < 9; c2++) {
            // 致命矩形必须恰好落在两个宫内：同带异栈，或异带同栈。
            // 四宫矩形交换两数后各宫不受影响，不是致命结构，删除会毁掉唯一解。
            if ((Math.floor(r1 / 3) === Math.floor(r2 / 3)) ===
                (Math.floor(c1 / 3) === Math.floor(c2 / 3))) continue;
            const cells = [seats(r1, c1), seats(r1, c2), seats(r2, c1), seats(r2, c2)];
            if (cells.some(i => this.g[i])) continue;
            let mask = -1, ok = true;
            for (const i of cells) {
              const m = this.cand[i];
              if (POP[m] < 2) { ok = false; break; }
              mask = mask === -1 ? m : (mask & m);
            }
            if (!ok || POP[mask] !== 2) continue;
            const target = cells.filter(i => this.cand[i] !== mask);
            if (target.length !== 1) continue;
            // Type 1：第四格若取 {a,b} 就构成双解致命矩形，故应删掉 a、b，保留额外候选
            const i = target[0];
            const elim = [];
            let bits = mask;
            while (bits) { const bit = bits & -bits; bits ^= bit; elim.push([i, DIGOF[bit]]); }
            if (elim.length) return { level: 4, name: '唯一矩形', elim };
          }
        }
      }
    }
    return null;
  }

  /* ----- 主循环 ----- */

  findStep(level) {
    if (level === 1) return this.nakedSingle() || this.hiddenSingle();
    if (level === 2) return this.pointing() || this.claiming() || this.nakedPair() || this.hiddenPair();
    if (level === 3) return this.nakedSubset(3) || this.hiddenSubset(3) || this.xWing();
    if (level === 4) return this.xyWing() || this.uniqueRectangle() || this.swordfish();
    return null;
  }

  /** 逐级求解，返回是否完成与所用最高等级 */
  run(maxLevel = 4) {
    const guard = 400;
    for (let n = 0; n < guard; n++) {
      if (this.solved()) break;
      let step = null;
      for (let lv = 1; lv <= maxLevel && !step; lv++) step = this.findStep(lv);
      if (!step) break;
      if (!this.apply(step)) break;
    }
    return {
      solved: this.solved(),
      maxLevel: this.maxLevel,
      steps: this.steps,
      tech: this.hardestTech,
      lastTech: this.lastTech
    };
  }
}

/* ---------- 提示系统：基础技巧的自动标注 ---------- */

/**
 * 基础技巧分类。提示系统只认这四类，颜色、文案都由这里决定：
 *   显性唯一（候选数只剩一个）/ 宫·行·列的隐性唯一。
 * 区块、数对这类"只删候选"的技巧不单独标记，直接用来把候选数洗干净。
 */
const BASIC_INFO = {
  naked: { key: 'naked', name: '唯一余数', tip: '这一格只剩它一个候选' },
  box: { key: 'box', name: '宫内唯一', tip: '这一宫里只有它能放这个数' },
  row: { key: 'row', name: '行内唯一', tip: '这一行里只有它能放这个数' },
  col: { key: 'col', name: '列内唯一', tip: '这一列里只有它能放这个数' }
};

/** 由盘面直接算原始候选数（不考虑任何技巧） */
function rawCandidates(values) {
  const rows = new Int16Array(9), cols = new Int16Array(9), boxes = new Int16Array(9);
  for (let i = 0; i < 81; i++) {
    const v = values[i];
    if (!v) continue;
    const bit = 1 << v;
    rows[rowOf(i)] |= bit; cols[colOf(i)] |= bit; boxes[boxOf(i)] |= bit;
  }
  const cand = new Int16Array(81);
  for (let i = 0; i < 81; i++) {
    if (values[i]) { cand[i] = 0; continue; }
    cand[i] = ALL & ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]);
  }
  return cand;
}

/**
 * 自动候选数：原始候选 − 基础技巧能删掉的候选。
 * 只用 L2 以内的技巧（区块排除、数对），X-Wing / XY-Wing / 唯一矩形这些
 * 高级结论一律不碰——玩家看到的候选数是"干净但没被剧透"的，
 * 高级技巧该做的推理一点没少。
 */
function autoCandidates(values) {
  const solver = new LogicSolver(values);
  for (let guard = 0; guard < 40; guard++) {
    const step = solver.findStep(2);
    if (!step) break;
    if (!solver.apply(step)) break;
  }
  return solver.cand;
}

/**
 * 基础技巧现在就能填出来的格（提示系统的高亮来源）
 * @param {ArrayLike<number>} values 81 格盘面
 * @param {Int16Array} [cand] 已算好的候选数，省略则内部用 autoCandidates 算
 * @returns {Array<{i:number,d:number,kind:string}>} 顺序：唯一余数 → 宫 → 行 → 列
 */
function basicMarks(values, cand) {
  const c = cand || autoCandidates(values);
  const marks = [];
  const taken = new Uint8Array(81);
  for (let i = 0; i < 81; i++) {
    if (values[i]) continue;
    if (POP[c[i]] === 1) {
      marks.push({ i, d: DIGOF[c[i]], kind: 'naked' });
      taken[i] = 1;
    }
  }
  const scan = (units, kind) => {
    for (const unit of units) {
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << d;
        let idx = -1, cnt = 0, has = false;
        for (const i of unit) {
          if (values[i] === d) { has = true; break; }
          if (values[i]) continue;
          if (!(c[i] & bit)) continue;
          cnt++;
          if (cnt > 1) break;
          idx = i;
        }
        if (has || cnt !== 1) continue;
        if (idx < 0 || taken[idx]) continue;
        marks.push({ i: idx, d, kind });
        taken[idx] = 1;
      }
    }
  };
  scan(BOXES, 'box');
  scan(ROWS, 'row');
  scan(COLS, 'col');
  return marks;
}

/**
 * 高级提示：基础技巧推不动时用，按代价换一格答案。
 * 从当前盘面出发，先看有没有因高级删候选而冒出来的落子，没有就依次尝试
 * L3（三数组 / X-Wing）与 L4（XY-Wing / 唯一矩形 / 剑鱼），沿路把删候选照实应用，
 * 直到出现真正能落子的一步。返回的技巧名就是这一步真正依赖的那条推理。
 * @returns {null|{i:number,d:number,tech:string,level:number,chain:string[]}}
 */
/**
 * 逻辑技巧全部失效时的兜底：挑候选最少的空格，逐个候选做完整求解验证。
 * 唯一解题目里只有一个候选能走到终局，因此结论仍然确定，不是随机猜。
 * 只在 L1–L4 都找不到步骤时调用，且会明确标成「试数验证」。
 */
function searchPlace(solver) {
  let best = -1, bestMask = 0, bestCnt = 10;
  for (let i = 0; i < 81; i++) {
    if (solver.g[i]) continue;
    const n = POP[solver.cand[i]];
    if (n < bestCnt) { bestCnt = n; best = i; bestMask = solver.cand[i]; if (n === 1) break; }
  }
  if (best < 0 || !bestMask) return null;
  let hit = 0, count = 0;
  let m = bestMask;
  while (m) {
    const bit = m & -m; m ^= bit;
    const trial = solver.g.slice();
    trial[best] = DIGOF[bit];
    if (solveGrid(trial)) { hit = DIGOF[bit]; count++; }
  }
  return count === 1 ? { level: 4, name: '试数验证', place: [[best, hit]] } : null;
}

function advancedHint(values) {
  const solver = new LogicSolver(values);
  /* 先把免费层铺好：L2 删候选是基础技巧，玩家看到的候选也来自这一步；
     少了它，L3/L4 的触发条件根本不成立（会误判成"推不动"）。 */
  for (let guard = 0; guard < 60; guard++) {
    const base = solver.findStep(2);
    if (!base || !solver.apply(base)) break;
  }
  const chain = [];
  let top = 0;
  for (let guard = 0; guard < 400; guard++) {
    const single = solver.findStep(1);
    if (single && single.place) {
      const [i, d] = single.place[0];
      return {
        i, d,
        tech: chain.length ? chain[chain.length - 1] : '唯一余数',
        level: chain.length ? Math.max(3, top) : 1,
        chain: chain.slice(-3)
      };
    }
    /* 每步之前先把免费的 L2 候选清洗做完，与 run() 的 L1→L4 顺序保持一致。
       若反过来优先走 L3/L4，可能提前删掉某个候选，把盘面推进到内置技巧集
       覆盖不到的分支，最后误报「推不动」（困难档实测约 5%）。 */
    const base = solver.findStep(2);
    if (base) {
      if (!solver.apply(base)) return null;
      continue;
    }
    const step = solver.findStep(3) || solver.findStep(4);
    if (step) {
      if (!solver.apply(step)) return null;
      chain.push(step.name);
      top = Math.max(top, step.level);
      continue;
    }
    /* 技巧集覆盖不到的死角：用唯一解验证补一步，明确标注“试数验证”，绝不返回错数。 */
    const brute = searchPlace(solver);
    if (brute) {
      if (!solver.apply(brute)) return null;
      chain.push(brute.name);
      top = Math.max(top, brute.level);
      continue;
    }
    return null;
  }
  return null;
}

/* ---------- 难度配置 ---------- */

const DIFFICULTY = {
  easy:   { key: 'easy',   name: '简单', minHints: 30, maxHints: 35, minLevel: 1, maxLevel: 2, preferLevel: 2, maxMistakes: 5, symmetry: true,  budget: 900 },
  medium: { key: 'medium', name: '中等', minHints: 25, maxHints: 30, minLevel: 3, maxLevel: 4, preferLevel: 3, maxMistakes: 4, symmetry: true,  budget: 1600 },
  hard:   { key: 'hard',   name: '困难', minHints: 22, maxHints: 25, minLevel: 4, maxLevel: 4, maxMistakes: 3, symmetry: false, budget: 2400 }
};

const countHints = (p) => {
  let n = 0;
  for (let i = 0; i < 81; i++) if (p[i]) n++;
  return n;
};

/** 评估题目：唯一解 + 逻辑可解 + 最高技巧等级 */
function analyze(puzzle, checkUnique = true) {
  const uniq = checkUnique ? countSolutions(puzzle, 2) === 1 : true;
  const solver = new LogicSolver(puzzle);
  const res = solver.run(4);
  return {
    unique: uniq,
    solved: res.solved,
    maxLevel: res.maxLevel,
    tech: res.tech,
    requiresGuess: !res.solved
  };
}

/* 一次挖洞尝试：保持唯一解，可选中心对称 */
function digPass(base, targetHints, symmetry) {
  const p = Uint8Array.from(base);
  let hints = countHints(p);
  if (symmetry) {
    const seen = new Set();
    const pairs = [];
    for (let i = 0; i < 81; i++) {
      const j = 80 - i;
      const k = Math.min(i, j);
      if (seen.has(k)) continue;
      seen.add(k);
      pairs.push(i === j ? [i] : [i, j]);
    }
    shuffle(pairs);
    for (const pair of pairs) {
      if (hints <= targetHints) break;
      const present = pair.filter((i) => p[i]);
      if (!present.length) continue;
      if (hints - present.length < targetHints) continue;
      const old = present.map((i) => p[i]);
      present.forEach((i) => { p[i] = 0; });
      if (countSolutions(p, 2) === 1) {
        hints -= present.length;
      } else {
        present.forEach((i, k) => { p[i] = old[k]; });
      }
    }
  } else {
    const order = shuffle([...Array(81).keys()]);
    for (const i of order) {
      if (hints <= targetHints) break;
      if (!p[i]) continue;
      const old = p[i];
      p[i] = 0;
      if (countSolutions(p, 2) === 1) hints--;
      else p[i] = old;
    }
  }
  return { puzzle: p, hints };
}

/**
 * 挖洞：对称挖洞容易在“提示数上限”附近卡住（换序才有新解），
 * 因此多次换序重试取最优；仍超标时放开对称约束再挖一轮。
 */
function digHoles(full, targetHints, symmetry) {
  let best = null;
  const attempts = symmetry ? 5 : 1;
  for (let a = 0; a < attempts; a++) {
    const r = digPass(full, targetHints, symmetry);
    if (!best || r.hints < best.hints) best = r;
    if (best.hints <= targetHints) return best;
  }
  if (symmetry && best.hints > targetHints) {
    const r = digPass(best.puzzle, targetHints, false);
    if (r.hints < best.hints) best = r;
  }
  return best;
}

/* 局部搜索：交换 k 个提示格与 k 个空格，保持提示数 */
function tweak(p, full, k) {
  const holes = [], givens = [];
  for (let i = 0; i < 81; i++) (p[i] ? givens : holes).push(i);
  if (holes.length < k || givens.length < k) return null;
  shuffle(holes); shuffle(givens);
  const q = Uint8Array.from(p);
  for (let t = 0; t < k; t++) {
    q[holes[t]] = full[holes[t]];
    q[givens[t]] = 0;
  }
  return countSolutions(q, 2) === 1 ? q : null;
}

/**
 * 打分：硬约束（唯一解 / 可解 / 提示数区间 / 等级区间）的惩罚必须远大于
 * 软偏好（preferLevel），否则会出现“为了凑等级而放出 31 提示的中等题”。
 */
function scoreOf(res, hints, cfg) {
  let s = 0;
  if (!res.unique) s += 10000;
  if (!res.solved) s += 6000;
  s += Math.max(0, cfg.minLevel - res.maxLevel) * 500;
  s += Math.max(0, res.maxLevel - cfg.maxLevel) * 400;
  if (hints < cfg.minHints) s += (cfg.minHints - hints) * 80;
  if (hints > cfg.maxHints) s += (hints - cfg.maxHints) * 80;
  if (cfg.preferLevel && res.maxLevel !== cfg.preferLevel) s += 30;
  return s;
}

/** 达标只认硬约束；preferLevel 只参与打分，不是门槛 */
const meetsTarget = (res, hints, cfg) =>
  res.unique && res.solved && hints >= cfg.minHints && hints <= cfg.maxHints &&
  res.maxLevel >= cfg.minLevel && res.maxLevel <= cfg.maxLevel;

/**
 * 生成一道题（生成器版本，每步 yield，便于 UI 分片执行不卡顿）
 * @param {string} difficulty easy|medium|hard
 * @param {number} budgetMs 搜索预算
 */
function* generateIter(difficulty, budgetMs) {
  const cfg = DIFFICULTY[difficulty] || DIFFICULTY.easy;
  const budget = budgetMs || cfg.budget;
  const t0 = now();
  // 目标提示数在区间内随取，避免“简单档永远是 33 提示”这种千篇一律
  const lo = cfg.minHints;
  const hi = Math.max(lo, cfg.maxHints - 2);
  const targetHints = lo + Math.floor(Math.random() * (hi - lo + 1));
  let best = null;

  for (let round = 0; round < 120; round++) {
    if (best && now() - t0 > budget) break;
    const full = makeFullGrid();
    yield;

    const dug = digHoles(full, targetHints, cfg.symmetry);
    yield;

    let p = dug.puzzle;
    let res = analyze(p, true);                 // 每轮都真校验唯一解，res.unique 才可信
    yield;

    // 逻辑解不出时回填提示，保证纯逻辑可解
    let guard = 0;
    while (!res.solved && guard++ < 10) {
      const holes = [];
      for (let i = 0; i < 81; i++) if (!p[i]) holes.push(i);
      if (!holes.length) break;
      const i = holes[(Math.random() * holes.length) | 0];
      p[i] = full[i];
      res = analyze(p, true);
      yield;
    }

    // 难度超纲（比目标更难）时回填提示，直到落回目标等级区间
    guard = 0;
    while (res.solved && res.maxLevel > cfg.maxLevel && countHints(p) < cfg.maxHints && guard++ < 20) {
      const holes = [];
      for (let i = 0; i < 81; i++) if (!p[i]) holes.push(i);
      if (!holes.length) break;
      const i = holes[(Math.random() * holes.length) | 0];
      p[i] = full[i];
      res = analyze(p, true);
      yield;
    }

    let hints = countHints(p);
    let score = scoreOf(res, hints, cfg);
    if (!best || score < best.score) {
      best = { puzzle: Uint8Array.from(p), solution: Uint8Array.from(full), res, hints, score };
    }
    // 命中硬约束且等级正好落在偏好上 → 立即收工；
    // 只命中硬约束时继续找一会儿偏好等级，超过 45% 预算就接受当前结果。
    const perfect = (r, h) => meetsTarget(r, h, cfg) &&
      (!cfg.preferLevel || r.maxLevel === cfg.preferLevel);
    if (perfect(res, hints)) break;
    if (meetsTarget(res, hints, cfg) && now() - t0 > budget * 0.45) break;

    // 局部搜索：与当前解做小幅交换，寻找更贴近目标的邻域解
    for (let it = 0; it < 80; it++) {
      if (now() - t0 > budget) break;
      const q = tweak(p, full, 1 + ((Math.random() * 2) | 0));
      if (!q) continue;
      const r2 = analyze(q, true);
      const h2 = countHints(q);
      const s2 = scoreOf(r2, h2, cfg);
      if (s2 <= score) { p = q; res = r2; hints = h2; score = s2; }
      if (s2 < best.score) {
        best = { puzzle: Uint8Array.from(q), solution: Uint8Array.from(full), res: r2, hints: h2, score: s2 };
      }
      if (perfect(r2, h2)) { best = { puzzle: Uint8Array.from(q), solution: Uint8Array.from(full), res: r2, hints: h2, score: s2 }; break; }
      yield;
    }
    if (best && perfect(best.res, best.hints)) break;
  }

  if (!best) {
    const full = makeFullGrid();
    best = { puzzle: Uint8Array.from(full), solution: Uint8Array.from(full), res: analyze(full, true), hints: 81, score: 0 };
  }

  // 兜底：预算内没找到达标题时，若提示数上限被突破，随机回填到区间内
  // （宁可略降等级，也不放出“中等 31 提示”这种与难度表冲突的题）
  if (best.hints > cfg.maxHints) {
    const p = Uint8Array.from(best.puzzle);
    const holes = [];
    for (let i = 0; i < 81; i++) if (!p[i]) holes.push(i);
    shuffle(holes);
    for (const i of holes) {
      if (countHints(p) <= cfg.maxHints) break;
      p[i] = best.solution[i];
    }
    const res2 = analyze(p, true);
    if (res2.solved) {
      const h2 = countHints(p);
      best = { puzzle: p, solution: best.solution, res: res2, hints: h2, score: scoreOf(res2, h2, cfg) };
    }
  }

  return {
    puzzle: Array.from(best.puzzle),
    solution: Array.from(best.solution),
    hints: best.hints,
    info: best.res,
    difficulty: cfg.key,
    targetHints
  };
}

/** 同步包装（测试与非 UI 场景使用） */
function generatePuzzle(difficulty, budgetMs) {
  const it = generateIter(difficulty, budgetMs);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

function now() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

if (typeof globalThis !== 'undefined') {
  globalThis.WindCore = {
    countSolutions, makeFullGrid, solveGrid, LogicSolver, analyze,
    generatePuzzle, generateIter, DIFFICULTY, countHints, POP, DIGOF, PEERS, UNITS, LEVEL_NAME,
    rawCandidates, autoCandidates, basicMarks, advancedHint, BASIC_INFO
  };
}