/* ============================================================
 * Wind数独 · 界面与交互
 * 依赖上方 CORE 区块（求解器 / 逻辑评估 / 出题器）
 * 负责渲染、输入、撤销/重做、标注与提示、暂停、主题、存档与自测
 * ============================================================ */
(function () {
  'use strict';

  const SAVE_KEY = 'wind_sudoku_save';
  const STAT_KEY = 'wind_sudoku_stats';
  const LAST_KEY = 'wind_sudoku_last';
  const THEME_KEY = 'wind_sudoku_theme';      // 'light' | 'dark'，默认浅色
  const SAVE_V = 3;
  /* 高级提示的代价：每次罚时 60 秒，直接计入本局用时 */
  const ADV_COST = 60000;
  /* 罚时在正文里的自然说法；秒表格式（01:00）只留给按钮和信息条 */
  const ADV_LABEL = `${Math.round(ADV_COST / 60000)} 分钟`;
  /* 每种高级技巧一句话的「为什么」，高级提示只讲结论，理由得说清 */
  const TECH_WHY = {
    'X-Wing': '该数在两行两列里各只出现两次，四角成矩形，矩形外同列同行的它都能删',
    'XY-Wing': '三个双候选格接成链，两端共同的那个数被删掉，这格才被逼出来',
    '显性三数组': '三格三数锁在一行一列一宫，其他格的这三个候选被删',
    '隐性三数组': '三个数只出现在三格里，这三格的其他候选被删',
    '唯一矩形': '四角构成会双解的危险矩形，所以其中一角必须排除掉多余候选',
    '剑鱼': '三行三列里该数各出现两三次，三线扫过之处全部删掉',
    '区块排除': '同一宫里的这个数只能落在某一行（列）上，那行（列）宫外的候选被删'
  };
  /* 信息条只有一行，用短句；确认层用长句讲清楚 */
  const TECH_WHY_BRIEF = {
    'X-Wing': '两行两列各两次，矩形外全删',
    'XY-Wing': '三个双候选接成链，逼出这一格',
    '显性三数组': '三格锁三数，删掉其余候选',
    '隐性三数组': '三数只落三格，删掉其余候选',
    '唯一矩形': '四角会成双解，必删其一',
    '剑鱼': '三行三列扫过，删同线候选',
    '区块排除': '宫里的数只在这一行，删宫外',
    '试数验证': '常规技巧推不动，逐一验算只此一解'
  };
  const fmt = (ms) => {
    const t = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- 分片执行出题器，保持界面可交互 ---------- */
  function generateAsync(difficulty) {
    return new Promise((resolve, reject) => {
      let it;
      try { it = generateIter(difficulty); } catch (e) { reject(e); return; }
      const pump = () => {
        const t0 = performance.now();
        try {
          while (performance.now() - t0 < 10) {
            const r = it.next();
            if (r.done) { resolve(r.value); return; }
          }
        } catch (e) { reject(e); return; }
        setTimeout(pump, 0);
      };
      pump();
    });
  }

  /* ---------- 存档结构校验 ---------- */
  function validBoard(a) {
    return Array.isArray(a) && a.length === 81 && a.every((v) => Number.isInteger(v) && v >= 0 && v <= 9);
  }
  function validSolution(sol) {
    if (!validBoard(sol) || sol.some((v) => v < 1)) return false;
    for (const unit of UNITS) {
      const seen = new Set();
      for (const i of unit) {
        if (seen.has(sol[i])) return false;
        seen.add(sol[i]);
      }
    }
    return true;
  }

  class Game {
    constructor() {
      this.el = {
        app: document.getElementById('app'),
        board: document.getElementById('board'),
        boardArea: document.getElementById('board-area'),
        boardStage: document.getElementById('board-stage'),
        boardWrap: document.getElementById('board-wrap'),
        pad: document.getElementById('pad'),
        sheet: document.getElementById('sheet'),
        modal: document.getElementById('modal'),
        gen: document.getElementById('gen'),
        toast: document.getElementById('toast'),
        mask: document.getElementById('board-mask'),
        diff: document.getElementById('diff-name'),
        timer: document.getElementById('btn-timer'),
        mistakes: document.getElementById('mistakes'),
        limit: document.getElementById('mistakes-limit'),
        errChip: document.getElementById('err-chip'),
        meta: document.getElementById('meta'),
        progress: document.getElementById('progress'),
        themeBtn: document.getElementById('btn-theme')
      };
      this.difficulty = 'easy';
      this.theme = 'light';
      this.puzzle = null; this.solution = null;
      this.values = new Uint8Array(81);
      this.notes = new Uint16Array(81);
      this.hinted = new Set();
      this.selected = -1;
      this.mistakes = 0; this.hintsUsed = 0;
      this.advHints = 0;           // 高级提示次数（收费）
      this.penaltyMs = 0;          // 高级提示累计罚时，计入本局用时
      this.advMark = null;         // 高级提示标出来的那格 {i,d,tech,level}，等玩家点
      this.elapsedMs = 0; this.startedAt = 0;
      this.paused = false; this.over = false; this.revealed = false;
      this.notesMode = false;
      /* 提示系统：默认开启，且与难度完全无关 */
      this.autoCand = true;        // 自动维护候选数（只用基础技巧清洗）
      this.markHints = true;       // 用颜色圈出基础技巧能推的格
      this.cand = null;            // 当前候选数（清洗后）
      this.marks = [];             // 当前「显示出来」的可推格 [{i,d,kind}]
      this.allMarks = [];          // 引擎算出的全部可推格，不受「标记可推格」开关影响
      this.undoStack = [];
      this.redoStack = [];         // 重做：撤销过的步可以走回来
      this.tech = ''; this.level = 0;
      this.endKind = null; this.endInfo = null; this.endMs = 0;
      this.busy = false;
      this.tickTimer = null;
      this.toastTimer = null;
      this.cells = [];
      this.applyTheme(this.savedTheme());
      this.buildBoard();
      this.buildPad();
      this.bind();
      this.ready = this.start();
    }

    /* ================= 构建 ================= */
    buildBoard() {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < 81; i++) {
        const d = document.createElement('div');
        d.className = 'cell';
        d.dataset.i = i;
        d.dataset.r = rowOf(i);
        d.dataset.c = colOf(i);
        d.dataset.b = boxOf(i);   // 3×3 宫的编号，用来做极淡的棋盘格底纹
        const val = document.createElement('span');
        val.className = 'val';
        const notes = document.createElement('div');
        notes.className = 'notes';
        for (let k = 0; k < 9; k++) notes.appendChild(document.createElement('i'));
        d.appendChild(val);
        d.appendChild(notes);
        frag.appendChild(d);
        this.cells.push(d);
      }
      this.el.board.appendChild(frag);

      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => {
          this.layout();
          const w = this.el.board.clientWidth;
          if (w) this.el.board.style.setProperty('--u', (w / 9) + 'px');
        });
        ro.observe(this.el.board);
        if (this.el.boardArea) ro.observe(this.el.boardArea);
      }
      this.el.board.style.setProperty('--u', (Math.min(window.innerWidth, 540) / 9 - 1) + 'px');
    }

    /**
     * 棋盘边长 = min(可用宽, 可用高 − 信息条高度)。
     * 竖屏手机的可用高度远大于宽度时棋盘仍受宽度限制，但短屏（如 320×568）
     * 靠这一步把棋盘从 270 撑到接近满宽，不白白让出版面。
     */
    layout() {
      const area = this.el.boardArea;
      const wrap = this.el.boardWrap;
      if (!area || !wrap) return;
      const metaH = this.el.meta ? this.el.meta.offsetHeight : 0;
      const cs = getComputedStyle(area);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const w = area.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      const h = area.clientHeight - padY - metaH - 8;   /* 8 = .board-area 的 gap */
      const size = Math.floor(Math.min(w, h));
      if (size > 0 && wrap.dataset.size !== String(size)) {
        wrap.dataset.size = String(size);
        wrap.style.width = size + 'px';
        /* 键盘与工具栏跟着棋盘同宽，平板上不会比棋盘更宽 */
        this.el.app.style.setProperty('--bw', size + 'px');
      }
    }

    buildPad() {
      const frag = document.createDocumentFragment();
      for (let d = 1; d <= 9; d++) {
        const b = document.createElement('button');
        b.className = 'key';
        b.dataset.d = d;
        b.innerHTML = `${d}<span class="rest"></span>`;
        frag.appendChild(b);
      }
      const del = document.createElement('button');
      del.className = 'key fn';
      del.dataset.d = 0;
      del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5h11v14H9L3 12z"/><path d="M12 9l5 6M17 9l-5 6"/></svg>';
      frag.appendChild(del);
      this.el.pad.appendChild(frag);
    }

    /* ================= 生命周期 ================= */
    async start() {
      const restored = this.load();
      if (!restored) await this.newGame(this.lastDiff());
      else if (!this.over) this.toast('已恢复上次进度');
      this.startClock();
      /* 打开页面时就在后台（后台标签页/恢复会话）就别让计时先跑起来 */
      if (document.hidden) this.pause('hidden');
    }

    /** 记住上一次选择的难度，下次启动直接续上 */
    lastDiff() {
      try {
        const d = localStorage.getItem(LAST_KEY);
        return DIFFICULTY[d] ? d : 'easy';
      } catch (e) { return 'easy'; }
    }

    rememberDiff() {
      try { localStorage.setItem(LAST_KEY, this.difficulty); } catch (e) { /* 忽略 */ }
    }

    /* ================= 主题 ================= */
    savedTheme() {
      try { return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light'; } catch (e) { return 'light'; }
    }

    /**
     * 切主题只动 <html data-theme>，颜色全由 CSS 变量接管。
     * 不传 persist 时只应用不落盘：用来把默认值（浅色）摆正，不去覆盖用户的选择。
     */
    applyTheme(t, persist) {
      const theme = t === 'dark' ? 'dark' : 'light';
      this.theme = theme;
      document.documentElement.dataset.theme = theme;
      const meta = document.getElementById('theme-color');
      if (meta) meta.setAttribute('content', theme === 'dark' ? '#080d16' : '#eef1f8');
      if (this.el.themeBtn) {
        this.el.themeBtn.setAttribute('aria-label', theme === 'dark' ? '切换到浅色主题' : '切换到深色主题');
        this.el.themeBtn.title = theme === 'dark' ? '切换到浅色主题（T）' : '切换到深色主题（T）';
      }
      if (persist) { try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* 隐私模式忽略 */ } }
      return theme;
    }

    toggleTheme() {
      const next = this.applyTheme(this.theme === 'dark' ? 'light' : 'dark', true);
      return next;
    }

    /** 手机上有就震一下；没有就安静跳过 */
    buzz(pattern) {
      try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* 忽略 */ }
    }

    startClock() {
      if (this.tickTimer) clearInterval(this.tickTimer);
      this.tickTimer = setInterval(() => this.tickClock(), 250);
      this.tickClock();
    }

    currentMs() {
      return this.elapsedMs + this.penaltyMs + (this.startedAt ? Date.now() - this.startedAt : 0);
    }

    tickClock() {
      const txt = fmt(this.currentMs());
      if (this.el.timer.textContent !== txt) this.el.timer.textContent = txt;
    }

    pause(reason) {
      if (this.over || this.paused || !this.puzzle) return;
      this.elapsedMs = this.currentMs() - this.penaltyMs;   // 罚时单独记，别重复累加
      this.startedAt = 0;
      this.paused = true;
      this.el.mask.classList.add('show');
      this.el.board.classList.add('paused');
      this.el.timer.classList.add('paused');
      this.el.timer.title = '点击继续（空格）';
      this.closeSheet();
      this.save();
      if (reason === 'hidden') this.toast('已切到后台，计时自动暂停');
    }

    resume() {
      if (!this.paused) return;
      this.paused = false;
      this.startedAt = Date.now();
      this.el.mask.classList.remove('show');
      this.el.board.classList.remove('paused');
      this.el.timer.classList.remove('paused');
      this.el.timer.title = '点击暂停（空格）';
    }

    togglePause() {
      if (this.over) return;
      if (this.paused) this.resume(); else this.pause();
    }

    /* ================= 新局 / 重开 ================= */
    async newGame(diff, silent) {
      if (this.busy) { this.toast('题目正在准备，马上就好'); return; }
      this.busy = true;
      this.closeSheet();
      if (!silent) this.el.gen.classList.add('show');
      const t0 = performance.now();
      await sleep(50);
      let gen;
      try {
        gen = await generateAsync(diff || 'easy');
      } catch (e) {
        this.el.gen.classList.remove('show');
        this.busy = false;
        this.toast('这道题没能生成，请再试一次');
        console.error(e);
        return;
      }
      this.adopt(gen);
      const wait = 320 - (performance.now() - t0);
      if (wait > 0) await sleep(wait);
      this.el.gen.classList.remove('show');
      this.busy = false;
    }

    adopt(gen) {
      this.difficulty = gen.difficulty;
      this.puzzle = Uint8Array.from(gen.puzzle);
      this.solution = Uint8Array.from(gen.solution);
      this.values = Uint8Array.from(gen.puzzle);
      this.notes = new Uint16Array(81);
      this.hinted = new Set();
      this.selected = -1;
      this.mistakes = 0; this.hintsUsed = 0;
      this.advHints = 0; this.penaltyMs = 0; this.advMark = null;
      this.elapsedMs = 0; this.startedAt = Date.now();
      this.paused = false; this.over = false; this.revealed = false;
      this.notesMode = false;
      this.undoStack = [];
      this.redoStack = [];
      this.endKind = null; this.endInfo = null; this.endMs = 0;
      this.el.board.classList.remove('win');
      this.tech = (gen.info && gen.info.tech) || '';
      this.level = (gen.info && gen.info.maxLevel) || 1;
      this.el.mask.classList.remove('show');
      this.el.board.classList.remove('paused');
      this.el.timer.classList.remove('paused');
      this.rememberDiff();
      this.render();
      this.save();
      /* 出题期间切到后台时，开始时的那次自动暂停会被 adopt 覆盖掉；
         这里补一次，免得回来发现计时悄悄走了几分钟 */
      if (typeof document !== 'undefined' && document.hidden) this.pause('hidden');
    }

    restart() {
      if (!this.puzzle || this.busy) return;
      this.values = Uint8Array.from(this.puzzle);
      this.notes = new Uint16Array(81);
      this.hinted = new Set();
      this.selected = -1;
      this.mistakes = 0; this.hintsUsed = 0;
      this.advHints = 0; this.penaltyMs = 0; this.advMark = null;
      this.elapsedMs = 0; this.startedAt = Date.now();
      this.over = false; this.revealed = false; this.paused = false;
      this.undoStack = [];
      this.redoStack = [];
      this.endKind = null; this.endInfo = null; this.endMs = 0;
      this.el.board.classList.remove('win');
      this.el.mask.classList.remove('show');
      this.el.board.classList.remove('paused');
      this.el.timer.classList.remove('paused');
      this.closeSheet();
      this.render();
      this.save();
      this.toast('本题已重开，计时重新计算');
    }

    /* ================= 渲染 ================= */
    render() {
      if (!this.puzzle) return;
      this.syncHints();
      for (let i = 0; i < 81; i++) this.paintCell(i);
      this.paintMarks();
      this.paintPad();
      this.paintChips();
    }

    /**
     * 提示系统的核心：一次算出「洗过的候选数」和「基础技巧能推的格」。
     * autoCand 开着时候选数直接写进笔记；markHints 开着时给格子上色圈。
     */
    syncHints() {
      this.cand = autoCandidates(this.values);
      if (this.autoCand) {
        for (let i = 0; i < 81; i++) {
          this.notes[i] = this.values[i] ? 0 : (this.cand[i] & 0x3fe);
        }
      }
      /* 高级提示标出的格一旦被填上（自己点、提示代按、清扫），标记就退休 */
      if (this.advMark && (this.values[this.advMark.i] || this.puzzle[this.advMark.i])) this.advMark = null;
      /* allMarks 永远算全：关掉「标记可推格」只是不画圈，提示按钮仍然走免费基础层 */
      this.allMarks = basicMarks(this.values, this.cand);
      this.marks = this.markHints ? this.allMarks : [];
      const map = new Array(81).fill('');
      const dig = new Uint8Array(81);
      for (const m of this.marks) { map[m.i] = m.kind; dig[m.i] = m.d; }
      /* 付费过的格不受「标记可推格」开关影响：钱已经花了，不能因为关掉显示就找不到 */
      if (this.advMark && !this.values[this.advMark.i]) {
        map[this.advMark.i] = 'adv';
        dig[this.advMark.i] = this.advMark.d;
      }
      this.markMap = map;
      this.markDigit = dig;
    }

    paintCell(i) {
      const c = this.cells[i];
      const v = this.values[i];
      const valEl = c.firstChild;
      const notesEl = c.lastChild;
      const kind = (v || !this.markMap) ? '' : (this.markMap[i] || '');
      /* 唯一余数：用一枚浅色数字占位，一眼看出「这格只剩它」，但没落子 */
      const ghost = (kind === 'naked') ? this.markDigit[i] : 0;
      const big = v || ghost;
      if (big) {
        const txt = String(big);
        if (valEl.textContent !== txt) valEl.textContent = txt;
        valEl.classList.toggle('ghost', !v);
        notesEl.style.display = 'none';
      } else {
        if (valEl.textContent) valEl.textContent = '';
        valEl.classList.toggle('ghost', false);
        /* 隐性唯一：候选里那个「就是它」的数字要单独点亮，即使玩家自己没写到笔记里也显示出来 */
        const hd = (kind && kind !== 'naked') ? this.markDigit[i] : 0;
        const m = this.notes[i] | (hd ? (1 << hd) : 0);
        if (m) {
          notesEl.style.display = '';
          for (let k = 0; k < 9; k++) {
            const d = String(k + 1);
            const t = (m >> (k + 1)) & 1 ? d : '';
            const node = notesEl.children[k];
            if (node.textContent !== t) node.textContent = t;
            node.classList.toggle('hl', hd === k + 1);
          }
        } else {
          notesEl.style.display = 'none';
        }
      }
      c.classList.toggle('given', this.puzzle[i] !== 0);
      c.classList.toggle('hinted', this.hinted.has(i) && v !== 0);
      c.classList.toggle('revealed', this.revealed && this.puzzle[i] === 0);
      if (c.classList.contains('revealed')) c.classList.toggle('hinted', false);
      c.classList.toggle('mark', !!kind);
      c.classList.toggle('naked', kind === 'naked');
      c.classList.toggle('box', kind === 'box');
      c.classList.toggle('row', kind === 'row');
      c.classList.toggle('col', kind === 'col');
      c.classList.toggle('adv', kind === 'adv');
    }

    paintMarks() {
      for (let i = 0; i < 81; i++) this.cells[i].classList.remove('selected', 'related', 'same');
      if (this.selected < 0) return;
      const s = this.selected;
      const sv = this.values[s];
      const sr = rowOf(s), sc = colOf(s), sb = boxOf(s);
      for (let i = 0; i < 81; i++) {
        const c = this.cells[i];
        if (i === s) { c.classList.add('selected'); continue; }
        if (rowOf(i) === sr || colOf(i) === sc || boxOf(i) === sb) c.classList.add('related');
        if (sv && this.values[i] === sv) c.classList.add('same');
      }
    }

    paintPad() {
      for (const b of this.el.pad.children) {
        const d = +b.dataset.d;
        if (!d) { b.disabled = this.over; continue; }
        const used = this.countDigit(d);
        const left = 9 - used;
        const rest = b.querySelector('.rest');
        const txt = left > 0 && !this.over ? String(left) : '';
        if (rest.textContent !== txt) rest.textContent = txt;
        b.classList.toggle('done', left <= 0 || this.over);
        b.disabled = left <= 0 || this.over;
      }
      this.el.pad.classList.toggle('notes', this.notesMode);
    }

    paintChips() {
      const cfg = DIFFICULTY[this.difficulty] || DIFFICULTY.easy;
      this.el.diff.textContent = cfg.name;
      this.el.mistakes.textContent = this.mistakes;
      this.el.limit.textContent = cfg.maxMistakes;
      this.el.errChip.classList.toggle('warn', this.mistakes >= cfg.maxMistakes - 1);
      this.el.errChip.title = this.over ? '容错次数' : `还能填错 ${Math.max(0, cfg.maxMistakes - this.mistakes)} 次`;
      const undoBtn = document.querySelector('.tool[data-act="undo"]');
      if (undoBtn) undoBtn.disabled = this.undoStack.length === 0;
      const redoBtn = document.querySelector('.tool[data-act="redo"]');
      if (redoBtn) redoBtn.disabled = this.redoStack.length === 0;
      const markBtn = document.querySelector('.tool[data-act="marks"]');
      if (markBtn) markBtn.classList.toggle('on', this.markHints);
      if (this.el.progress) {
        let filled = 0;
        for (let i = 0; i < 81; i++) if (this.values[i]) filled++;
        this.el.progress.style.setProperty('--p', (filled / 81).toFixed(4));
        this.el.progress.title = `已填 ${filled}/81`;
      }
      if (this.el.meta && this.puzzle) {
        const html = this.metaHtml();
        if (this.el.meta.innerHTML !== html) this.el.meta.innerHTML = html;
        /* 高级提示标了格时信息条变两行：谁是那格 + 为什么 */
        this.el.meta.classList.toggle('tall', !!(this.advMark && !this.values[this.advMark.i]));
      }
      this.layout();   // 信息条高度会变（一行 ↔ 两行），棋盘边长跟着重算
    }

    /**
     * 棋盘下方那条小字：开着标记时当颜色图例用，标记关掉时退回题目信息。
     * 「基础步骤已推完」是个正经状态——它告诉玩家接下来该自己上高级技巧了。
     */
    metaHtml() {
      /* 罚时换来的标记优先：与「标记可推格」开关无关，关掉显示也要能看见这格 */
      if (this.advMark && !this.over && !this.values[this.advMark.i]) {
        const why = TECH_WHY_BRIEF[this.advMark.tech] || '候选被这一招收到只剩一个';
        return `<span class="tip">${this.advMark.tech} · 第${rowOf(this.advMark.i) + 1}行第${colOf(this.advMark.i) + 1}列填 ${this.advMark.d}，点它落子</span>` +
          `<span class="why">${why} · 罚时 +${fmt(ADV_COST)}</span>`;
      }
      if (this.markHints && !this.over) {
        if (!this.marks.length) {
          return '<span class="tip">基础步已推完 · 按提示看高级技巧</span>';
        }
        return this.legendHtml();
      }
      const best = (this.loadStats()[this.difficulty] || {}).best;
      return `<span>最高技巧 ${this.tech || '唯一余数'}</span><i>·</i><span>已知数 ${this.countHints(this.puzzle)}</span>` +
        `<i>·</i><span>最佳 ${best ? fmt(best * 1000) : '—'}</span>`;
    }

    /** 四色图例：颜色 ↔ 基础技巧 */
    legendHtml() {
      const lg = (k, t) => `<span class="lg ${k}"><i></i>${t}</span>`;
      return '<span class="legend">' +
        lg('naked', '唯一余数') + lg('box', '宫唯一') + lg('row', '行唯一') + lg('col', '列唯一') +
        '</span>';
    }

    countDigit(d) {
      let n = 0;
      for (let i = 0; i < 81; i++) if (this.values[i] === d) n++;
      return n;
    }

    /**
     * 暂停中所有输入都该被挡下，但得给一句话：数字键和工具栏看起来能点，
     * 点了毫无反应会被当成卡死。返回 true 表示这次输入已经被拦下。
     */
    pausedGuard() {
      if (!this.paused) return false;
      this.toast('已暂停 · 点计时器或盘面继续');
      return true;
    }

    /* ================= 状态操作 ================= */
    snapshot() {
      return {
        v: this.values.slice(),
        n: this.notes.slice(),
        m: this.mistakes,
        h: Array.from(this.hinted),
        u: this.hintsUsed,
        a: this.advHints,
        p: this.penaltyMs,
        am: this.advMark ? { ...this.advMark } : null
      };
    }

    pushUndo() {
      this.undoStack.push(this.snapshot());
      if (this.undoStack.length > 200) this.undoStack.shift();
      this.redoStack.length = 0;          // 新操作会切断重做链
    }

    restore(s) {
      this.values = s.v.slice();
      this.notes = s.n.slice();
      this.mistakes = s.m;
      this.hinted = new Set(s.h);
      this.hintsUsed = s.u;
      this.advHints = s.a | 0;
      this.penaltyMs = s.p | 0;
      this.advMark = s.am ? { ...s.am } : null;
    }

    select(i) {
      if (this.over || this.paused) return;
      this.selected = i;
      this.paintMarks();
    }

    input(d) {
      if (this.over || this.busy) return;
      if (this.pausedGuard()) return;
      if (this.el.modal.classList.contains('show')) return;
      const i = this.selected;
      if (i < 0) { this.toast('先选一个空格，再点数字'); return; }
      if (this.puzzle[i] !== 0) { this.toast('题面给出的数字不能改'); return; }

      if (this.values[i] !== 0) {
        if (this.values[i] === d) this.erase();
        else this.toast('这一格已经填好了，想改先擦掉');
        return;
      }
      if (this.notesMode) { this.toggleNote(i, d); return; }
      if (d !== this.solution[i]) { this.wrong(i); return; }
      this.place(i, d);
    }

    place(i, d, silent) {
      this.pushUndo();
      this.commitPlace(i, d);
      if (!silent) this.save();
      this.buzz(7);
      this.checkWin();
    }

    /** 真正的写入与重绘（不含撤销入栈，供 place / hint 复用） */
    commitPlace(i, d) {
      this.values[i] = d;
      this.notes[i] = 0;
      const bit = 1 << d;
      for (const p of PEERS[i]) this.notes[p] &= ~bit;
      this.render();
      const cell = this.cells[i];
      cell.classList.add('pop');
      setTimeout(() => cell.classList.remove('pop'), 300);
    }

    wrong(i) {
      const cfg = DIFFICULTY[this.difficulty] || DIFFICULTY.easy;
      this.mistakes++;
      const cell = this.cells[i];
      cell.classList.remove('flash', 'shake');
      void cell.offsetWidth;
      cell.classList.add('flash', 'shake');
      setTimeout(() => cell.classList.remove('flash', 'shake'), 540);
      this.buzz(this.mistakes >= cfg.maxMistakes ? [30, 60, 30] : 22);
      this.paintChips();
      this.save();
      if (this.mistakes >= cfg.maxMistakes) {
        this.fail();
      } else {
        const left = cfg.maxMistakes - this.mistakes;
        this.toast(`这一格不对，还剩 ${left} 次机会`);
      }
    }

    toggleNote(i, d) {
      if (this.over || this.paused || this.busy) return;
      this.pushUndo();
      const bit = 1 << d;
      this.notes[i] ^= bit;
      this.values[i] = 0;
      this.paintCell(i);
      this.paintMarks();
      this.save();
    }

    erase() {
      if (this.over || this.busy) return;
      if (this.pausedGuard()) return;
      const i = this.selected;
      if (i < 0) { this.toast('先选一个空格，再擦除'); return; }
      if (this.puzzle[i] !== 0) { this.toast('题面给出的数字不能改'); return; }
      /* 自动候选数是系统每帧算出来的，不是玩家写的笔记；
         空格上按退格不该留下一步「什么都没变」的撤销记录，更不该清掉重做链 */
      const handNotes = this.autoCand ? 0 : this.notes[i];
      if (!this.values[i] && !handNotes) return;
      this.pushUndo();
      this.values[i] = 0;
      this.notes[i] = 0;
      this.hinted.delete(i);
      this.render();          // 走完整渲染，自动候选数会把这一格的候选补回来
      this.save();
    }

    undo() {
      if (this.over || this.busy) return;
      if (this.pausedGuard()) return;
      const s = this.undoStack.pop();
      if (!s) { this.toast('已经回到起点了'); return; }
      this.redoStack.push(this.snapshot());
      if (this.redoStack.length > 200) this.redoStack.shift();
      this.restore(s);
      this.render();
      this.save();
      this.buzz(8);
    }

    /** 重做：把刚撤销的那一步再走回来（撤销栈、罚时、标记都跟着回来） */
    redo() {
      if (this.over || this.busy) return;
      if (this.pausedGuard()) return;
      const s = this.redoStack.pop();
      if (!s) { this.toast('没有可以重做的步骤'); return; }
      this.undoStack.push(this.snapshot());
      if (this.undoStack.length > 200) this.undoStack.shift();
      this.restore(s);
      this.render();
      this.save();
      this.buzz(8);
    }

    /* ================= 提示系统 ================= */

    /** 这一格现在能不能靠基础技巧推出来 */
    markAt(i) {
      if (this.advMark && this.advMark.i === i && !this.values[i]) {
        return { i, d: this.advMark.d, kind: 'adv' };
      }
      for (const m of this.marks) if (m.i === i) return m;
      return null;
    }

    /**
     * 提示 = 只做「基础技巧现在就能推出来的格」。
     * 不扣分、不记错、不限次数、不看难度；推不动的格一律不剧透。
     * @returns {boolean} 这次提示是否真的填了一格
     */
    hint() {
      if (this.over || this.busy || !this.puzzle) return false;
      if (this.pausedGuard()) return false;
      const basic = this.allMarks || [];
      if (!basic.length) return this.offerAdvanced();
      const cur = this.selected >= 0 ? this.markAt(this.selected) : null;
      /* 已经付过费的高级标记还亮着时，按提示就把它落下：这一格只收一次费用 */
      if (cur && cur.kind === 'adv') return this.tapFill(cur);
      const m = cur || basic[0];
      const info = BASIC_INFO[m.kind];
      this.pushUndo();                                  // 一次提示只占一步撤销
      this.hintsUsed++;
      this.hinted.add(m.i);
      this.selected = m.i;
      this.commitPlace(m.i, m.d);
      this.save();
      this.checkWin();
      if (!this.over) this.toast(`提示：第${rowOf(m.i) + 1}行第${colOf(m.i) + 1}列填 ${m.d}，${info.tip}`);
      return true;
    }

    /**
     * 基础技巧推完之后按提示：高级提示收费，先问一句再动手。
     * @returns {boolean} 是否真的填了格（这里恒为 false，只弹确认层）
     */
    offerAdvanced() {
      const probe = advancedHint(this.values);
      if (!probe) {
        this.toast('这一步没有技巧能直接推出来，得先自己找个突破口');
        return false;
      }
      if (probe.level <= 2) {           // 兜底：不该发生，真有基础步就直接免费填
        this.pushUndo();
        this.hintsUsed++;
        this.hinted.add(probe.i);
        this.selected = probe.i;
        this.commitPlace(probe.i, probe.d);
        this.save();
        this.checkWin();
        if (!this.over) this.toast(`提示：第${rowOf(probe.i) + 1}行第${colOf(probe.i) + 1}列填 ${probe.d}`);
        return true;
      }
      const brute = probe.tech === '试数验证';
      this.openSheet(`
        <h2>基础步已经用尽</h2>
        <p class="sub">${brute ? '常规技巧推不动这一步了，会挑候选最少的格逐一完整验算，确认这里只有一种填法。' : `再往下要靠「${probe.tech}」这条推理。`}高级提示只在盘面上标出该填的那一格和理由，<b>落子仍然由你完成</b>。代价是 ${ADV_LABEL}罚时，直接算进本局用时；自己推出来则不计罚时。</p>
        <button class="opt gold" data-cmd="adv">
          <span class="grow"><span class="name">看看这一步</span><span class="desc">${probe.tech} · 罚时 +${fmt(ADV_COST)}</span></span>
          <span class="meta">›</span></button>
        <div class="row"><button class="opt ghost" data-cmd="close"><span class="name">自己再想想</span></button></div>`);
      return false;
    }

    /**
     * 高级提示：付 1 分钟罚时，换「哪一格 + 为什么」。
     * 只标出来，不落子——落子权留给玩家，才看得清结论是怎么来的。
     */
    revealAdvanced() {
      if (this.over || this.paused || !this.puzzle) return false;
      const probe = advancedHint(this.values);
      if (!probe) { this.toast('这一步没有技巧能直接推出来，得先自己找个突破口'); return false; }
      this.pushUndo();                  // 撤销会连罚时一起退回去
      this.penaltyMs += ADV_COST;
      this.advHints++;
      this.hintsUsed++;
      this.advMark = { i: probe.i, d: probe.d, tech: probe.tech, level: probe.level };
      this.selected = probe.i;
      this.closeSheet();
      this.render();
      this.save();
      /* 这里只更新信息条、不弹 toast：信息条已写明「哪一格 + 为什么 + 已付多少」，
         弹层会盖住盘面，反而挡住要看的那一格 */
      return true;
    }

    /**
     * 点标记格直接落子：基础技巧已经推出来的格，一步到位。
     * 算玩家自己的推理，所以不记提示次数、不留绿色“系统填”标记。
     */
    tapFill(m) {
      if (this.over || this.paused || !this.puzzle) return false;
      if (this.values[m.i] || this.puzzle[m.i]) return false;
      const adv = m.kind === 'adv';
      const name = adv ? ((this.advMark && this.advMark.tech) || '高级提示') : BASIC_INFO[m.kind].name;
      this.selected = m.i;
      this.place(m.i, m.d);
      if (!this.over) this.toast(`${name} · 第${rowOf(m.i) + 1}行第${colOf(m.i) + 1}列填 ${m.d}`);
      return true;
    }

    /** 推完基础步：一口气走完所有基础技巧，直到需要高级推理为止 */
    sweep() {
      if (this.over || this.busy || !this.puzzle) return;
      if (this.pausedGuard()) return;
      /* 先看有没有活干：没有就直接返回，不写撤销、不清重做链 */
      if (!basicMarks(this.values, autoCandidates(this.values)).length) {
        this.toast('现在的盘面没有基础步可走了');
        return;
      }
      this.pushUndo();
      let n = 0;
      for (let guard = 0; guard < 81; guard++) {
        const cand = autoCandidates(this.values);
        const marks = basicMarks(this.values, cand);
        if (!marks.length) break;
        const m = marks[0];
        this.values[m.i] = m.d;
        this.notes[m.i] = 0;
        const bit = 1 << m.d;
        for (const p of PEERS[m.i]) this.notes[p] &= ~bit;
        this.hinted.add(m.i);
        n++;
      }
      if (!n) {
        this.undoStack.pop();
        this.toast('现在的盘面没有基础步可走了');
        return;
      }
      this.hintsUsed += n;
      this.selected = -1;
      this.render();
      this.save();
      this.checkWin();
      if (!this.over) this.toast(`推完了 ${n} 格，接下来要靠自己了`);
    }

    /** 标注与提示面板 */
    showMarks() {
      const rows = [
        this.switchRow('autoCand', '自动候选数', '每填一步自动更新，只留还没被排除的可能', this.autoCand),
        this.switchRow('markHints', '标记可推格', '用颜色圈出现在就能填的格，点一下落子', this.markHints),
        this.switchRow('notesMode', '笔记模式', '用数字键自己写候选（N）', this.notesMode)
      ].join('');
      this.openSheet(`
        <h2>标注与提示</h2>
        <p class="sub">基础提示一直免费：不扣分、不记错、不限次数。圈起来的格点一下就能落子，格里点亮的小数字就是答案。基础步推完之后再用提示，才会收 ${ADV_LABEL}罚时。</p>
        ${rows}
        ${this.legendHtml()}
        <button class="opt gold" data-cmd="sweep">
          <span class="grow"><span class="name">推完基础步</span><span class="desc">一次填完所有基础技巧能推出的格（S）</span></span>
          <span class="meta">›</span></button>
        <div class="row"><button class="opt ghost" data-cmd="close"><span class="name">继续游戏</span></button></div>`);
    }

    switchRow(key, name, desc, on) {
      return `<button class="opt" data-cmd="t:${key}">
        <span class="grow"><span class="name">${name}</span><span class="desc">${desc}</span></span>
        <span class="sw ${on ? 'on' : ''}"></span></button>`;
    }

    /** 开关：自动候选数 / 标记可推格 / 手动笔记（后两者与自动候选数互斥） */
    toggleFlag(key) {
      if (key === 'autoCand') {
        this.autoCand = !this.autoCand;
        if (this.autoCand) this.notesMode = false;
      } else if (key === 'markHints') {
        this.markHints = !this.markHints;
      } else if (key === 'notesMode') {
        this.notesMode = !this.notesMode;
        if (this.notesMode) this.autoCand = false;
      } else {
        return;
      }
      this.render();
      this.save();
      for (const k of ['autoCand', 'markHints', 'notesMode']) {
        const el = this.el.sheet.querySelector(`[data-cmd="t:${k}"] .sw`);
        if (el) el.classList.toggle('on', !!this[k]);
      }
    }

    /* ================= 终局 ================= */
    checkWin() {
      for (let i = 0; i < 81; i++) if (this.values[i] !== this.solution[i]) return false;
      this.over = true;
      this.endKind = 'win';
      const ms = this.currentMs();
      this.elapsedMs = ms - this.penaltyMs;   // 罚时单独计入 penaltyMs，避免重复
      this.startedAt = 0;
      this.paintPad();
      this.flashBoard();
      const stats = this.recordWin(ms);
      this.clearSave();
      this.endInfo = stats; this.endMs = ms;
      this.showWin(stats, ms);
      return true;
    }

    fail() {
      this.over = true;
      this.revealed = true;
      this.endKind = 'fail';
      this.elapsedMs = this.currentMs() - this.penaltyMs;
      this.startedAt = 0;
      this.values = Uint8Array.from(this.solution);
      this.notes = new Uint16Array(81);
      this.render();
      this.paintPad();
      this.save();          // 失败也留档：刷新后还能回到这道题重开
      this.showFail();
    }

    /** 关掉结算弹层后又点棋盘时，把结算面板叫回来 */
    reopenEnd() {
      if (this.endKind === 'win' && this.endInfo) this.showWin(this.endInfo, this.endMs);
      else if (this.endKind === 'fail') this.showFail();
    }

    /** 通关时给盘面一个绿色收束动画（纯 CSS，无外部资源） */
    flashBoard() {
      const b = this.el.board;
      b.classList.remove('win');
      void b.offsetWidth;
      b.classList.add('win');
      setTimeout(() => b.classList.remove('win'), 1000);
    }

    recordWin(ms) {
      const stats = this.loadStats();
      const key = this.difficulty;
      const e = stats[key] || { wins: 0, best: 0 };
      e.wins++;
      const t = Math.max(1, Math.round(ms / 1000));
      const isBest = !e.best || t < e.best;
      if (isBest) e.best = t;
      stats[key] = e;
      try { localStorage.setItem(STAT_KEY, JSON.stringify(stats)); } catch (err) { /* 忽略 */ }
      return { best: e.best, wins: e.wins, isBest: isBest && e.wins > 1 };
    }

    loadStats() {
      try { return JSON.parse(localStorage.getItem(STAT_KEY)) || {}; } catch (e) { return {}; }
    }

    /* ================= 弹层 ================= */
    openSheet(html) {
      this.el.sheet.innerHTML = html;
      this.el.modal.classList.add('show');
    }

    closeSheet() {
      this.el.modal.classList.remove('show');
      this.el.sheet.innerHTML = '';
    }

    statLine(key) {
      const s = this.loadStats()[key];
      if (!s || !s.wins) return '还没有记录';
      return `最佳 ${fmt(s.best * 1000)} · 完成 ${s.wins} 局`;
    }

    showMenu() {
      const cfg = DIFFICULTY[this.difficulty];
      const best = (this.loadStats()[this.difficulty] || {}).best;
      const html = `
        <h2>Wind数独</h2>
        <p class="sub">当前 ${cfg.name} · 最高技巧 ${this.tech || '—'} · 已知数 ${this.countHints(this.puzzle)} · 最佳 ${best ? fmt(best * 1000) : '—'}</p>
        <button class="opt gold" data-cmd="new"><span><span class="name">新游戏</span><span class="desc">换一道题，重新选难度</span></span><span class="meta">›</span></button>
        <button class="opt" data-cmd="restart"><span><span class="name">重开本题</span><span class="desc">同一道题从头再来，计时清零</span></span><span class="meta">›</span></button>
        <button class="opt" data-cmd="marks"><span><span class="name">标注与提示</span><span class="desc">候选数、颜色标记、推完基础步</span></span><span class="meta">›</span></button>
        <button class="opt" data-cmd="theme">
          <span class="grow"><span class="name">深色主题</span><span class="desc">${this.theme === 'dark' ? '当前深色，点一下换成浅色' : '当前浅色，点一下换成深色'}</span></span>
          <span class="sw ${this.theme === 'dark' ? 'on' : ''}"></span>
        </button>
        <button class="opt" data-cmd="rules"><span><span class="name">玩法与难度</span><span class="desc">规则、操作与三档难度的区别</span></span><span class="meta">›</span></button>
        <div class="row">
          <button class="opt ghost" data-cmd="close"><span class="name">继续游戏</span></button>
        </div>`;
      this.openSheet(html);
    }

    showDiff() {
      const rows = ['easy', 'medium', 'hard'].map((k) => {
        const c = DIFFICULTY[k];
        const desc = {
          easy: '唯一余数、区块、数对就够走完整盘',
          medium: '要靠三数组和 X-Wing 才能破局',
          hard: 'XY-Wing、唯一矩形、剑鱼都会遇到'
        }[k];
        return `<button class="opt" data-cmd="new:${k}">
          <span class="grow"><span class="name">${c.name}<em class="tag">${this.statLine(k)}</em></span>
          <span class="desc">${desc} <span class="nw">已知数 ${c.minHints}–${c.maxHints} 个</span></span></span>
          <span class="meta">›</span></button>`;
      }).join('');
      this.openSheet(`<h2>选择难度</h2><p class="sub">选定后开一道新题，这一局的进度不会保留</p>${rows}
        <div class="row"><button class="opt ghost" data-cmd="close"><span class="name">取消</span></button></div>`);
    }

    showRules() {
      this.openSheet(`
        <h2>玩法与难度</h2>
        <p class="sub">在 9×9 的盘面上填 1–9，使每一行、每一列、每一个 3×3 宫里都不重复。</p>
        <div class="kv"><span>选格填数</span><span>先点空格，再点下方数字</span></div>
        <div class="kv"><span>圈起来的格</span><span>点一下直接落子</span></div>
        <div class="kv"><span>擦除</span><span>退格键 / 删除键</span></div>
        <div class="kv"><span>撤销 / 重做</span><span>Z / Ctrl+Shift+Z</span></div>
        <div class="kv"><span>笔记模式</span><span>N 键</span></div>
        <div class="kv"><span>提示</span><span>H 键</span></div>
        <div class="kv"><span>推完基础步</span><span>S 键</span></div>
        <div class="kv"><span>暂停 / 继续</span><span>空格键，或点顶部计时器</span></div>
        <div class="kv"><span>深浅主题</span><span>T 键，或顶栏月亮按钮</span></div>
        <div class="kv"><span>移动选中格</span><span>方向键</span></div>
        <p class="sub" style="margin-top:14px"><b>提示系统</b>　默认就开着：候选数随每一步自动更新，并用颜色圈出“现在就能填的格”。金色＝唯一余数，这一格只剩一个候选；绿色＝宫内唯一，蓝色＝行内唯一，紫色＝列内唯一。圈起来的格点一下就落子；隐性唯一的格里会用一颗实心小数字点亮该填的数，其余候选压暗，推理一眼可见。按 H 会替你填掉其中一格并说明理由，按 S 一次推完。这些都不扣分、不记错、不限次数，也和难度无关。</p>
        <p class="sub" style="margin-top:14px"><b>高级提示</b>　盘面再也圈不出格，说明基础技巧用尽了，该上真正的推理了。这时按 H 会先问你一句：确认后代价是 <b>+1:00 罚时</b>，直接算进本局用时（会拉低最佳成绩）；取消则不计罚时。确认之后，盘面上会用<b>青圈</b>标出该填的格、点亮那个候选，并说明用的是 X-Wing 还是唯一矩形——<b>落子还是由你点下去</b>。罚时会随撤销一起退回。</p>
        <p class="sub" style="margin-top:14px"><b>三档难度</b>　按解题所需的最高技巧划分：简单只需唯一余数与区块、数对；中等要动三数组或 X-Wing；困难会遇到 XY-Wing、唯一矩形和剑鱼。每一道题都校验过唯一解，也校验过能纯靠逻辑走完，不会出现只能猜的局。</p>
        <div class="row"><button class="opt ghost" data-cmd="close"><span class="name">知道了</span></button></div>`);
    }

    showWin(info, ms) {
      const cfg = DIFFICULTY[this.difficulty];
      const time = fmt(ms);
      this.endKind = 'win'; this.endInfo = info; this.endMs = ms;
      this.openSheet(`
        <div class="win-title">完成</div>
        <div class="win-sub">${cfg.name} · 用时 ${time}${this.mistakes === 0 && this.hintsUsed === 0 ? ' · 无错、无提示' : ''}</div>
        <div class="kv"><span>难度</span><span>${cfg.name}</span></div>
        <div class="kv"><span>最高技巧</span><span>${this.tech || '—'}</span></div>
        <div class="kv"><span>用时</span><span>${time}</span></div>
        <div class="kv"><span>填错</span><span>${this.mistakes} 次</span></div>
        <div class="kv"><span>基础提示</span><span>${Math.max(0, this.hintsUsed - this.advHints)} 次 · 免费</span></div>
        <div class="kv"><span>高级提示</span><span>${this.advHints} 次${this.advHints ? ' · 罚时 +' + fmt(this.advHints * ADV_COST) : ''}</span></div>
        <div class="kv"><span>最佳成绩</span><span>${fmt((info.best || 0) * 1000)}${info.isBest ? ' · 新纪录' : ''}</span></div>
        <div class="row" style="margin-top:16px">
          <button class="opt gold" data-cmd="again"><span class="name">再来一局</span></button>
          <button class="opt ghost" data-cmd="newpick"><span class="name">换个难度</span></button>
        </div>`);
    }

    showFail() {
      const cfg = DIFFICULTY[this.difficulty];
      this.endKind = 'fail';
      this.openSheet(`
        <div class="win-title" style="color:var(--red)">容错次数用尽</div>
        <div class="win-sub">${cfg.name} · 用时 ${fmt(this.currentMs())} · 答案已经填在盘面上</div>
        <div class="row" style="margin-top:8px">
          <button class="opt gold" data-cmd="restart"><span class="name">重开本题</span></button>
          <button class="opt ghost" data-cmd="newpick"><span class="name">换一道题</span></button>
        </div>`);
    }

    /* ================= 存档 ================= */
    save() {
      if (!this.puzzle) return;
      /* 通关后不写存档：checkWin 已经清过档，切标签页/失焦再写一次会把赢局
         记成 over 存档，下次打开就被当成失败局展示答案 */
      if (this.endKind === 'win') return;
      /* 盘面填满但还没走完 checkWin（落子→save→checkWin 之间有个几毫秒的窗口）：
         这一档写下去就是一个“满盘却不算通关”的死档，刷新后既下不了子也没结算层 */
      if (!this.over && this.values.every(Boolean)) return;
      const data = {
        v: SAVE_V,
        difficulty: this.difficulty,
        puzzle: Array.from(this.puzzle),
        solution: Array.from(this.solution),
        values: Array.from(this.values),
        notes: Array.from(this.notes),
        elapsedMs: Math.round(this.currentMs() - this.penaltyMs),
        penaltyMs: Math.round(this.penaltyMs),
        mistakes: this.mistakes,
        hintsUsed: this.hintsUsed,
        advHints: this.advHints,
        advMark: this.advMark ? { ...this.advMark } : null,
        hinted: Array.from(this.hinted),
        notesMode: this.notesMode,
        autoCand: this.autoCand,
        markHints: this.markHints,
        over: this.over,
        tech: this.tech,
        level: this.level
      };
      try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch (e) { /* 隐私模式忽略 */ }
    }

    clearSave() {
      try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* 忽略 */ }
    }

    load() {
      let raw;
      try {
        raw = localStorage.getItem(SAVE_KEY);
      } catch (e) { return false; }
      if (!raw) return false;
      let d;
      try { d = JSON.parse(raw); } catch (e) {
        this.clearSave();
        return false;
      }

      if (!d || d.v !== SAVE_V) {
        this.clearSave();
        return false;
      }
      if (!validBoard(d.puzzle) || !validSolution(d.solution) || !validBoard(d.values)) {
        this.clearSave(); return false;
      }
      for (let i = 0; i < 81; i++) {
        if (d.puzzle[i] && d.puzzle[i] !== d.solution[i]) { this.clearSave(); return false; }
        if (d.values[i] && d.values[i] !== d.solution[i]) { this.clearSave(); return false; }
      }

      this.difficulty = DIFFICULTY[d.difficulty] ? d.difficulty : 'easy';
      this.puzzle = Uint8Array.from(d.puzzle);
      this.solution = Uint8Array.from(d.solution);
      this.values = Uint8Array.from(d.values);
      this.notes = new Uint16Array(81);
      if (Array.isArray(d.notes)) for (let i = 0; i < 81; i++) this.notes[i] = (d.notes[i] | 0) & 0x3fe;
      this.hinted = new Set(Array.isArray(d.hinted) ? d.hinted.filter((i) => i >= 0 && i < 81) : []);
      this.elapsedMs = Math.max(0, d.elapsedMs | 0);
      this.startedAt = d.over ? 0 : Date.now();
      this.mistakes = Math.max(0, d.mistakes | 0);
      this.hintsUsed = Math.max(0, d.hintsUsed | 0);
      this.penaltyMs = Math.max(0, d.penaltyMs | 0);
      this.advHints = Math.max(0, d.advHints | 0);
      const am = d.advMark;
      this.advMark = (am && am.i >= 0 && am.i < 81 && am.d >= 1 && am.d <= 9 && typeof am.tech === 'string')
        ? { i: am.i | 0, d: am.d | 0, tech: am.tech.slice(0, 12), level: am.level | 0 }
        : null;
      this.notesMode = !!d.notesMode;
      // 存档里没有这两个字段时按「开启」处理
      this.autoCand = d.autoCand !== false;
      this.markHints = d.markHints !== false;
      this.tech = d.tech || '';
      this.level = d.level | 0;
      this.over = !!d.over;                 // 失败局也会被恢复，保留“重开本题”的机会
      this.revealed = this.over;
      this.paused = false;
      this.el.mask.classList.remove('show');
      this.el.board.classList.remove('paused');
      this.endKind = this.over ? 'fail' : null;
      this.endInfo = null; this.endMs = 0;
      this.selected = -1;
      this.undoStack = [];
      this.redoStack = [];
      this.render();
      if (this.over) this.showFail();
      return true;
    }

    /* ================= 事件 ================= */
    bind() {
      this.el.board.addEventListener('click', (e) => {
        const c = e.target.closest('.cell');
        if (!c) return;
        if (this.over) { this.reopenEnd(); return; }
        if (this.paused) { this.resume(); return; }
        const i = +c.dataset.i;
        /* 基础技巧已经圈出来的格：点一下就落子，不用再挑数字 */
        const mk = this.values[i] ? null : this.markAt(i);
        if (mk) { this.tapFill(mk); return; }
        if (this.selected === i) { this.selected = -1; this.paintMarks(); return; }
        this.select(i);
      });

      this.el.pad.addEventListener('click', (e) => {
        const b = e.target.closest('.key');
        if (!b) return;
        const d = +b.dataset.d;
        if (d === 0) this.erase();
        else this.input(d);
      });

      document.querySelector('.tools').addEventListener('click', (e) => {
        const b = e.target.closest('.tool');
        if (!b) return;
        const act = b.dataset.act;
        if (act === 'erase') this.erase();
        else if (act === 'undo') this.undo();
        else if (act === 'redo') this.redo();
        else if (act === 'marks') this.showMarks();
        else if (act === 'hint') this.hint();
        else if (act === 'menu') this.showMenu();
      });

      this.el.sheet.addEventListener('click', (e) => {
        const b = e.target.closest('[data-cmd]');
        if (!b) return;
        const cmd = b.dataset.cmd;
        if (cmd === 'close') this.closeSheet();
        else if (cmd === 'new') this.showDiff();
        else if (cmd === 'newpick') this.showDiff();
        else if (cmd === 'again') this.newGame(this.difficulty);
        else if (cmd.startsWith('new:')) this.newGame(cmd.slice(4));
        else if (cmd.startsWith('t:')) this.toggleFlag(cmd.slice(2));
        else if (cmd === 'restart') this.restart();
        else if (cmd === 'marks') this.showMarks();
        else if (cmd === 'sweep') { this.closeSheet(); this.sweep(); }
        else if (cmd === 'adv') { this.revealAdvanced(); }
        else if (cmd === 'theme') { this.toggleTheme(); this.showMenu(); }
        else if (cmd === 'rules') this.showRules();
      });

      this.el.modal.addEventListener('click', (e) => {
        if (e.target === this.el.modal) this.closeSheet();
      });

      document.getElementById('btn-diff').addEventListener('click', () => this.showDiff());
      document.getElementById('btn-timer').addEventListener('click', () => this.togglePause());
      if (this.el.themeBtn) this.el.themeBtn.addEventListener('click', () => this.toggleTheme());
      this.el.mask.addEventListener('click', () => this.resume());

      document.addEventListener('keydown', (e) => {
        const k = e.key;
        if (this.el.modal.classList.contains('show')) {
          if (k === 'Escape') { this.closeSheet(); e.preventDefault(); }
          return;
        }
        /* 出题遮罩只能挡指针，挡不住键盘：生成期间按数字/撤销会改到旧盘面 */
        if (this.busy) return;
        const mod = e.metaKey || e.ctrlKey;
        if (mod && !e.altKey) {
          const k0 = k.toLowerCase();
          if (k0 === 'z') { if (e.shiftKey) this.redo(); else this.undo(); e.preventDefault(); return; }
          if (k0 === 'y') { this.redo(); e.preventDefault(); return; }
          return;
        }
        if (e.altKey) return;
        if (k >= '1' && k <= '9') {
          const d = +k;
          // 该数字 9 个都已落盘时，键盘与按钮保持一致的“不可用”语义；
          // 笔记模式也一样：盘面上 9 个都齐了，这一位不可能再是任何空格的候选
          if (this.countDigit(d) >= 9) {
            if (!this.over) this.toast(`数字 ${d} 已经用满 9 个`);
            e.preventDefault();
            return;
          }
          this.input(d); e.preventDefault(); return;
        }
        if (k === 'Backspace' || k === 'Delete' || k === '0') { this.erase(); e.preventDefault(); return; }
        if (k === 'z' || k === 'Z') { this.undo(); return; }
        if (k === 'n' || k === 'N') {
          /* 暂停、结算、出题中都该冻结：别的键都被挡下了，N 不能是例外 */
          if (this.over || this.busy) return;
          if (this.pausedGuard()) return;
          this.toggleFlag('notesMode');
          this.toast(this.notesMode ? '笔记模式：点数字写候选' : '笔记模式已关闭');
          return;
        }
        if (k === 'h' || k === 'H') { this.hint(); return; }
        if (k === 't' || k === 'T') { this.toggleTheme(); return; }
        if (k === 's' || k === 'S') { this.sweep(); return; }
        if (k === ' ') { this.togglePause(); e.preventDefault(); return; }
        if (k === 'Escape') { this.closeSheet(); this.selected = -1; this.paintMarks(); return; }
        if (k.startsWith('Arrow')) {
          e.preventDefault();
          if (this.selected < 0) { this.select(0); return; }
          const r = rowOf(this.selected), c = colOf(this.selected);
          const nr = k === 'ArrowUp' ? Math.max(0, r - 1) : k === 'ArrowDown' ? Math.min(8, r + 1) : r;
          const nc = k === 'ArrowLeft' ? Math.max(0, c - 1) : k === 'ArrowRight' ? Math.min(8, c + 1) : c;
          this.select(seats(nr, nc));
        }
      });

      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.pause('hidden');
        else this.save();
      });

      window.addEventListener('beforeunload', () => { if (!this.over) this.save(); });
    }

    toast(msg) {
      const t = this.el.toast;
      t.textContent = msg;
      /* 顶栏是两段式，高度随字号/横竖屏变化：贴着它下面放，
         固定的 56px 会压在难度和计时上 */
      const bar = document.querySelector('.bar');
      if (bar) {
        const r = bar.getBoundingClientRect();
        if (r.height) t.style.top = Math.round(r.bottom + 6) + 'px';
      }
      t.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
    }

    countHints(p) {
      let n = 0;
      for (let i = 0; i < 81; i++) if (p[i]) n++;
      return n;
    }
  }

  /* ================= 启动 ================= */
  const game = new Game();
  window.__wind = game;

  /* ================= 自测（?test=1） ================= */
  async function runTests(g) {
    const results = [];
    const t0 = performance.now();
    const ok = (name, cond, msg) => results.push({ name, ok: !!cond, msg: msg || '' });
    try { await g.ready; } catch (e) { /* 忽略 */ }

    const cleanState = async (diff) => {
      await g.newGame(diff || 'easy');
      g.selected = -1;
      g.over = false; g.paused = false; g.mistakes = 0;
      g.render();
    };

    try {
      /* 0. 固定起点：先开一局标准难度，避免上一次存档的笔记模式影响后续断言 */
      await cleanState('easy');

      /* 1. 结构 */
      ok('棋盘渲染', g.cells.length === 81 && document.querySelectorAll('.cell').length === 81,
        `${document.querySelectorAll('.cell').length} 格`);

      /* 2. 初始盘面合法 */
      let boardOk = true;
      for (const unit of UNITS) {
        const seen = new Set();
        for (const i of unit) {
          const v = g.values[i];
          if (v && seen.has(v)) boardOk = false;
          seen.add(v);
        }
      }
      ok('盘面合法', boardOk && g.values.every((v, i) => !v || v === g.solution[i]));

      /* 3. 选定与取消（走真实点击事件）；挑一个没被标注的格，避免「点标记格直接落子」干扰 */
      let empty = -1;
      for (let i = 0; i < 81; i++) if (!g.values[i] && !g.markAt(i)) { empty = i; break; }
      g.selected = -1;
      g.cells[empty].click();
      ok('选中格子', empty >= 0 && g.selected === empty && g.cells[empty].classList.contains('selected'));
      g.cells[empty].click();
      ok('取消选中', g.selected === -1 && !g.cells[empty].classList.contains('selected'));

      /* 4. 正确填入 */
      g.select(empty);
      const correct = g.solution[empty];
      g.input(correct);
      ok('填入正确数字', g.values[empty] === correct, `期望${correct} 实际${g.values[empty]}`);

      /* 5. 撤销 */
      g.undo();
      ok('撤销恢复', g.values[empty] === 0);

      /* 6. 错误数字 */
      const wrongNum = correct === 9 ? 1 : correct + 1;
      const m0 = g.mistakes;
      g.select(empty);
      g.input(wrongNum);
      ok('错误不落子且记数', g.values[empty] === 0 && g.mistakes === m0 + 1);

      /* 7. 手动笔记（先关掉自动候选，走纯手工路径） */
      if (g.autoCand) g.toggleFlag('autoCand');
      g.notes[empty] = 0;
      g.notesMode = true;
      g.input(correct);
      const hasNote = !!((g.notes[empty] >> correct) & 1);
      g.input(correct);
      const noNote = !((g.notes[empty] >> correct) & 1);
      ok('笔记写入与撤销', hasNote && noNote);
      g.notesMode = false;
      ok('关掉自动候选后保留手写笔记', g.autoCand === false);
      g.toggleFlag('autoCand');

      /* 8. 笔记互斥 */
      const n1 = g.notes[empty] | (1 << correct);
      g.notes[empty] = n1;
      g.select(empty);
      g.notesMode = false;
      g.input(correct);
      const peersClean = PEERS[empty].every((p) => !((g.notes[p] >> correct) & 1));
      ok('填数清除同区笔记', peersClean);
      g.undo();

      /* 9. 擦除（自动标注开着时候选会补回来） */
      g.select(empty);
      g.input(correct);
      g.erase();
      const candAfterErase = autoCandidates(g.values);
      ok('擦除', g.values[empty] === 0 && g.notes[empty] === candAfterErase[empty]);

      /* 10. 提示：只填基础技巧能推的格，且不扣分 */
      g.select(-1);
      const filledBefore = g.values.filter((v) => v).length;
      const missBefore = g.mistakes;
      const marksBefore = g.marks.length;
      const moved = g.hint();
      const filledAfter = g.values.filter((v) => v).length;
      ok('提示只填基础可推格', moved === true && marksBefore > 0 &&
        filledAfter === filledBefore + 1 && g.hintsUsed === 1,
        `marks=${marksBefore} ${filledBefore}→${filledAfter}`);
      let allRight = true;
      for (let i = 0; i < 81; i++) if (g.values[i] && g.values[i] !== g.solution[i]) allRight = false;
      ok('提示结果正确', allRight);
      ok('提示不记错', g.mistakes === missBefore);
      ok('基础提示不罚款', g.penaltyMs === 0 && g.advHints === 0);

      /* 10b. 标注系统：默认开启、候选数正确、颜色分技巧 */
      await cleanState('easy');
      ok('默认开启标注', g.autoCand === true && g.markHints === true);
      const candRef = autoCandidates(g.values);
      let candOk = true;
      for (let i = 0; i < 81; i++) {
        if (g.values[i]) { if (g.notes[i]) candOk = false; continue; }
        if (g.notes[i] !== candRef[i]) candOk = false;
      }
      ok('自动候选数与引擎一致', candOk);
      let markOk = g.marks.length > 0;
      for (const m of g.marks) {
        const cell = g.cells[m.i];
        if (g.values[m.i]) markOk = false;
        if (!cell.classList.contains('mark') || !cell.classList.contains(m.kind)) markOk = false;
      }
      ok('标记颜色区分技巧', markOk, `${g.marks.length} 格`);
      ok('信息条显示图例', /唯一余数/.test(g.el.meta.textContent), g.el.meta.textContent.slice(0, 20));
      g.toggleFlag('markHints');
      let anyMark = false;
      for (const c of g.cells) if (c.classList.contains('mark')) anyMark = true;
      ok('关闭标记后无色圈', g.markHints === false && !anyMark);
      g.toggleFlag('markHints');

      /* 10b2. 隐性唯一：候选数里必须且只能点亮一个，且就是那格的答案 */
      let hlOk = false;
      let hlMsg = '';
      for (let t = 0; t < 12 && !hlOk; t++) {
        if (t) await cleanState('medium');
        const m = g.marks.find((x) => x.kind !== 'naked');
        if (!m) continue;
        const nodes = g.cells[m.i].lastChild.children;
        const lit = [];
        for (let k = 0; k < 9; k++) if (nodes[k].classList.contains('hl')) lit.push(k + 1);
        hlOk = lit.length === 1 && lit[0] === m.d && m.d === g.solution[m.i] &&
          nodes[m.d - 1].textContent === String(m.d);
        hlMsg = `${m.kind} 亮=${lit.join(',')} 应=${m.d}`;
      }
      ok('隐性唯一高亮正确数字', hlOk, hlMsg);

      /* 10b3. 点标记格直接落子：不经过数字键、不算提示、不留系统绿字 */
      const tapCount = g.marks.length;
      const hintsBeforeTap = g.hintsUsed;
      const tap = g.marks[0];
      g.cells[tap.i].click();
      const tapFilled = g.values[tap.i] === tap.d && g.values[tap.i] === g.solution[tap.i];
      const noGhostMark = !g.marks.some((x) => x.i === tap.i);
      ok('点标记格直接落子', tapFilled && noGhostMark &&
        g.hintsUsed === hintsBeforeTap && !g.cells[tap.i].classList.contains('hinted'),
        `${tap.kind} ${tap.d} 格数 ${tapCount}→${g.marks.length}`);
      g.undo();
      ok('落子可一步撤销', g.values[tap.i] === 0 && g.hintsUsed === hintsBeforeTap);

      /* 10c. 基础清扫：简单题能一路推完，中等题停在高级技巧前 */
      await cleanState('easy');
      g.sweep();
      ok('基础清扫推完简单题', g.over === true, `${g.values.filter((v) => v).length}/81`);
      g.closeSheet();
      await cleanState('medium');
      g.sweep();
      ok('中等题清扫停在高级技巧前', g.over === false && g.marks.length === 0,
        `剩 ${81 - g.values.filter((v) => v).length} 格`);
      g.closeSheet();

      /* 11. 计时器 */
      const t1 = g.currentMs();
      await sleep(320);
      ok('计时器走秒', g.currentMs() > t1 + 100);
      g.pause();
      const t2 = g.currentMs();
      await sleep(320);
      ok('暂停停表', Math.abs(g.currentMs() - t2) < 60);
      g.resume();
      ok('恢复计时', g.currentMs() >= t2);

      /* 12. 存档往返 */
      g.select(0);
      g.save();
      const before = { v: g.values.join(''), n: Array.from(g.notes).join(''), m: g.mistakes, d: g.difficulty };
      const loaded = g.load();
      ok('存档读取', loaded && g.values.join('') === before.v && Array.from(g.notes).join('') === before.n && g.mistakes === before.m);

      /* 13. 存档容错 */
      localStorage.setItem(SAVE_KEY, '{"v":3,"puzzle":[1,2,3]}');
      ok('坏存档被丢弃', g.load() === false && localStorage.getItem(SAVE_KEY) === null);
      localStorage.setItem(SAVE_KEY, 'not json');
      ok('非法 JSON 容错', g.load() === false);

      /* 14. 键盘 */
      await cleanState('easy');
      let target = -1;
      for (let i = 0; i < 81; i++) if (!g.values[i]) { target = i; break; }
      g.select(target);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: String(g.solution[target]) }));
      ok('键盘填数', g.values[target] === g.solution[target]);
      g.undo();

      /* 15. 出题质量：三档 */
      for (const diff of ['easy', 'medium', 'hard']) {
        const tg = performance.now();
        await cleanState(diff);
        const cfg = DIFFICULTY[diff];
        const info = analyze(g.puzzle, true);
        const hints = g.countHints(g.puzzle);
        const cost = Math.round(performance.now() - tg);
        ok(`${cfg.name}题唯一解`, info.unique);
        ok(`${cfg.name}题纯逻辑可解`, info.solved, info.tech + ' L' + info.maxLevel);
        ok(`${cfg.name}题已知数区间`, hints >= cfg.minHints && hints <= cfg.maxHints, `${hints} 个`);
        ok(`${cfg.name}题技巧等级`, info.maxLevel >= cfg.minLevel && info.maxLevel <= cfg.maxLevel, 'L' + info.maxLevel);
        ok(`${cfg.name}题生成耗时`, cost < 4000, cost + 'ms');
      }

      /* 16. 通关判定与统计 */
      await cleanState('easy');
      const wins0 = (g.loadStats().easy || {}).wins || 0;
      for (let i = 0; i < 81; i++) g.values[i] = g.solution[i];
      g.checkWin();
      const wins1 = (g.loadStats().easy || {}).wins || 0;
      ok('通关判定', g.over === true && wins1 === wins0 + 1, `wins ${wins0}→${wins1}`);
      g.closeSheet();

      /* 17. 重开 */
      await cleanState('medium');
      const target2 = [];
      for (let i = 0; i < 81; i++) if (!g.values[i]) { target2.push(i); if (target2.length > 2) break; }
      g.select(target2[0]);
      g.input(g.solution[target2[0]]);
      g.restart();
      ok('重开本题', g.values.every((v, i) => v === g.puzzle[i]) && g.mistakes === 0 && g.over === false);

      /* 18. 一次提示只占一步撤销 */
      await cleanState('easy');
      g.undoStack = []; g.hintsUsed = 0; g.hinted = new Set();
      const filledBeforeHint = g.values.filter((v) => v).length;
      g.hint();
      const hintUsed = g.hintsUsed;
      const hintText = g.el.toast.textContent;
      g.undo();
      ok('提示一次撤销即回退', g.values.filter((v) => v).length === filledBeforeHint && g.hintsUsed === 0 && g.hinted.size === 0,
        `hints ${hintUsed}→${g.hintsUsed}`);
      ok('提示带技巧说明', /提示：/.test(hintText) && hintText.length > 5, hintText.slice(0, 24));

      /* 19. 数字用尽后键盘与按钮语义一致 */
      await cleanState('easy');
      for (let i = 0; i < 81; i++) if (g.solution[i] === 1) g.values[i] = 1;
      g.render();
      let emp = -1;
      for (let i = 0; i < 81; i++) if (!g.values[i]) { emp = i; break; }
      g.select(emp);
      const mBefore = g.mistakes;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
      ok('数字用尽后键盘忽略', g.mistakes === mBefore && g.values[emp] === 0,
        `mistakes ${mBefore}→${g.mistakes}`);
      g.restart();

      /* 20. 失败局保留存档，刷新可回到本题 */
      await cleanState('easy');
      localStorage.removeItem(SAVE_KEY);
      g.mistakes = DIFFICULTY.easy.maxMistakes;
      g.fail();
      const failSaved = !!localStorage.getItem(SAVE_KEY);
      g.closeSheet();
      const reloaded = g.load();
      ok('失败局保留并可恢复', failSaved && reloaded && g.over === true && g.revealed === true,
        `saved=${failSaved} load=${reloaded}`);
      g.closeSheet();
      g.restart();

      /* 21. 通关弹层“再来一局”沿用当前难度 */
      await cleanState('medium');
      for (let i = 0; i < 81; i++) g.values[i] = g.solution[i];
      g.checkWin();
      const againBtn = g.el.sheet.querySelector('[data-cmd="again"]');
      const diffBtn = g.el.sheet.querySelector('[data-cmd="newpick"]');
      ok('通关弹层按钮', !!againBtn && !!diffBtn);
      if (againBtn) {
        againBtn.click();
        for (let w = 0; w < 120 && g.busy; w++) await sleep(50);
        ok('再来一局同难度', g.over === false && g.difficulty === 'medium' && g.mistakes === 0,
          `diff=${g.difficulty} over=${g.over}`);
      }

      /* 22. 连续提示：简单题靠基础技巧解完，困难题明确停手 */
      await cleanState('easy');
      let hintSteps = 0, hintBad = 0;
      while (hintSteps < 90 && !g.over) {
        const before = g.values.filter((v) => v).length;
        const okMove = g.hint();
        hintSteps++;
        if (!okMove || g.values.filter((v) => v).length !== before + 1) hintBad++;
        for (let i = 0; i < 81; i++) if (g.values[i] && g.values[i] !== g.solution[i]) hintBad++;
      }
      ok('连续提示可解完简单题', g.over === true && hintBad === 0, `${hintSteps} 步`);
      g.closeSheet();

      await cleanState('hard');
      let stopped = false;
      for (let k = 0; k < 90 && !g.over; k++) if (!g.hint()) { stopped = true; break; }
      const hardLeft = 81 - g.values.filter((v) => v).length;
      ok('高级技巧前提示会停手', g.over === false && stopped && hardLeft > 0 && g.marks.length === 0,
        `剩 ${hardLeft} 格`);
      g.closeSheet();

      /* 22b. 高级提示：先确认、只标格不落子、点格才落子、撤销能退回 */
      const advLeft = 81 - g.values.filter((v) => v).length;
      const penBefore = g.penaltyMs;
      const advAsked = g.hint();
      const advSheet = !!g.el.sheet.querySelector('[data-cmd="adv"]');
      ok('基础推完提示需确认', advAsked === false && advSheet && 81 - g.values.filter((v) => v).length === advLeft);
      const advBtn = g.el.sheet.querySelector('[data-cmd="adv"]');
      if (advBtn) advBtn.click();
      const am = g.advMark;
      const marked = am ? g.cells[am.i] : null;
      ok('高级提示只标格不落子',
        !!am && g.penaltyMs === penBefore + ADV_COST && g.advHints === 1 &&
        81 - g.values.filter((v) => v).length === advLeft &&
        am.d === g.solution[am.i] &&
        !!marked && marked.classList.contains('mark') && marked.classList.contains('adv'),
        am ? `${am.tech} 第${rowOf(am.i) + 1}行第${colOf(am.i) + 1}列 填 ${am.d}` : 'no mark');
      /* 标了格之后信息条必须两行：第一行点名那格，第二行讲理由和已付 */
      const whyEl = g.el.meta.querySelector('.why');
      ok('标记格同时说明理由',
        !!whyEl && g.el.meta.classList.contains('tall') && whyEl.textContent.length >= 8,
        whyEl ? whyEl.textContent : '信息条没有理由行');
      if (marked) marked.click();
      const advBad = g.values.filter((v, i) => v && v !== g.solution[i]).length;
      ok('点高级标记格才落子', !!am && g.values[am.i] === am.d && advBad === 0 &&
        g.advMark === null && g.advHints === 1 && g.penaltyMs === penBefore + ADV_COST);
      g.undo();
      ok('撤销回到未落子但保留标记', !!g.advMark && g.advMark.i === (am && am.i) &&
        g.values[g.advMark.i] === 0 && g.penaltyMs === penBefore + ADV_COST);
      g.undo();
      ok('再撤销退回罚时', g.penaltyMs === penBefore && g.advHints === 0 && g.advMark === null &&
        81 - g.values.filter((v) => v).length === advLeft);

      /* 22c. 主题：默认浅色、可切换、可持久化 */
      localStorage.removeItem(THEME_KEY);
      g.applyTheme('light');
      const themeBtn = document.getElementById('btn-theme');
      ok('默认浅色主题', document.documentElement.dataset.theme === 'light' && g.theme === 'light' && !!themeBtn);
      g.toggleTheme();
      ok('切到深色主题', document.documentElement.dataset.theme === 'dark' && g.theme === 'dark' &&
        localStorage.getItem(THEME_KEY) === 'dark');
      g.toggleTheme();
      ok('切回浅色并记住', document.documentElement.dataset.theme === 'light' &&
        localStorage.getItem(THEME_KEY) === 'light');

      /* 22d. 重做：撤销后能走回来，新操作切断重做链 */
      await cleanState('easy');
      let tgt = -1;
      for (let i = 0; i < 81; i++) if (!g.values[i] && !g.markAt(i)) { tgt = i; break; }
      g.select(tgt);
      g.input(g.solution[tgt]);
      g.undo();
      const redoStocked = g.values[tgt] === 0 && g.redoStack.length === 1;
      g.redo();
      ok('撤销后可重做', redoStocked && g.values[tgt] === g.solution[tgt] && g.redoStack.length === 0);
      g.undo();
      g.select(tgt);
      g.input(g.solution[tgt]);
      const redoBtn = document.querySelector('.tool[data-act="redo"]');
      ok('新操作清空重做', g.redoStack.length === 0 && g.values[tgt] === g.solution[tgt] &&
        !!redoBtn && redoBtn.disabled === true);
      g.undo();

      /* 22e. 空操作不能写撤销、不能切断重做链 */
      await cleanState('easy');
      let keep = -1;
      for (let i = 0; i < 81; i++) if (!g.values[i] && !g.markAt(i)) { keep = i; break; }
      g.select(keep); g.input(g.solution[keep]); g.undo();
      const redoBase = g.redoStack.length;
      let emptyNotes = -1;
      for (let i = 0; i < 81; i++) if (!g.values[i] && g.notes[i]) { emptyNotes = i; break; }
      g.selected = emptyNotes;
      const undoBase = g.undoStack.length;
      g.erase();
      ok('空格擦除不写空撤销', redoBase > 0 && g.redoStack.length === redoBase && g.undoStack.length === undoBase,
        `redo ${redoBase}→${g.redoStack.length} undo ${undoBase}→${g.undoStack.length}`);

      await cleanState('hard');
      g.sweep();
      let keep2 = -1;
      for (let i = 0; i < 81; i++) if (!g.values[i]) { keep2 = i; break; }
      g.select(keep2); g.input(g.solution[keep2]); g.undo();
      const redoBase2 = g.redoStack.length;
      g.sweep();
      ok('空清扫不清空重做链', redoBase2 > 0 && g.redoStack.length === redoBase2,
        `redo ${redoBase2}→${g.redoStack.length}`);

      /* 22f. 关掉「标记可推格」只是不画圈：提示仍走免费基础层，并计入提示次数 */
      await cleanState('medium');
      g.toggleFlag('markHints');
      g.undoStack = []; g.redoStack = []; g.hintsUsed = 0; g.advHints = 0; g.penaltyMs = 0;
      const basicAll = basicMarks(g.values);
      const freeBefore = g.values.filter((v) => v).length;
      const freeMoved = g.hint();
      ok('关闭标记后提示仍免费计数', basicAll.length > 0 && freeMoved === true &&
        g.values.filter((v) => v).length === freeBefore + 1 &&
        g.hintsUsed === 1 && g.advHints === 0 && g.penaltyMs === 0,
        `可推 ${basicAll.length} 提示 ${g.hintsUsed} 罚时 ${g.penaltyMs}`);
      g.toggleFlag('markHints');

      /* 22g. 付费标记不受「标记可推格」开关影响；与基础标记并存时按提示不崩 */
      await cleanState('hard');
      g.sweep();
      g.revealAdvanced();
      const advI = g.advMark ? g.advMark.i : -1;
      g.toggleFlag('markHints');
      ok('关闭标记后付费标记可见', advI >= 0 && g.cells[advI].classList.contains('mark') &&
        g.cells[advI].classList.contains('adv') && g.el.meta.classList.contains('tall') &&
        /点它落子/.test(g.el.meta.textContent),
        g.el.meta.textContent.slice(0, 30));
      g.toggleFlag('markHints');
      let coexist = false;
      for (let i = 0; i < 81 && !coexist; i++) {
        if (!g.values[i] || !g.puzzle[i] || i === advI) continue;
        const v = g.values[i];
        g.values[i] = 0; g.render();
        if (g.marks.length) coexist = true;
        else { g.values[i] = v; g.render(); }
      }
      if (coexist) {
        g.selected = advI;
        let hintThrew = null;
        try { g.hint(); } catch (e) { hintThrew = e && e.message ? e.message : 'throw'; }
        ok('高级标记与基础标记并存时提示不崩溃', !hintThrew &&
          g.values[advI] === g.solution[advI] && g.advMark === null,
          hintThrew || `第${rowOf(advI) + 1}行第${colOf(advI) + 1}列已落子`);
      } else {
        ok('高级标记与基础标记并存时提示不崩溃', true, '未构造出并存盘面');
      }

      /* 22h. 数字用尽后，笔记模式的键盘也应忽略（与置灰按键一致） */
      await cleanState('easy');
      for (let i = 0; i < 81; i++) if (g.solution[i] === 1) g.values[i] = 1;
      g.render();
      let empNote = -1;
      for (let i = 0; i < 81; i++) if (!g.values[i]) { empNote = i; break; }
      g.select(empNote);
      g.notesMode = true;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
      ok('数字用尽后笔记键盘忽略', !((g.notes[empNote] >> 1) & 1));
      g.notesMode = false;

      /* 22i. 存档版本号不符时整档丢弃，不会带着不认识的字段开局 */
      await cleanState('easy');
      g.save();
      const rawSave = JSON.parse(localStorage.getItem(SAVE_KEY));
      rawSave.v = 999;
      localStorage.setItem(SAVE_KEY, JSON.stringify(rawSave));
      const staleDropped = g.load() === false && localStorage.getItem(SAVE_KEY) === null;
      ok('存档版本不符时丢弃', staleDropped);

      /* 22j. 高级提示能从「删候选」一路接到落子，不会误判推不动 */
      await cleanState('medium');
      g.sweep();
      let advNull = false, advWrong = 0, advSteps = 0;
      while (!g.over && advSteps < 40) {
        const adv = advancedHint(g.values);
        if (!adv) { advNull = true; break; }
        if (adv.d !== g.solution[adv.i] || g.values[adv.i]) advWrong++;
        g.values[adv.i] = adv.d;
        advSteps++;
        g.sweep();
      }
      ok('高级提示可把中等题推完', !advNull && advWrong === 0 && g.over === true,
        `${advSteps} 步 null=${advNull} 错=${advWrong}`);
      g.closeSheet();
      /* 通关后再切一次标签页（会触发 visibilitychange → save），不能把赢局写成失败档 */
      document.dispatchEvent(new Event('visibilitychange'));
      ok('通关后切标签不写回失败存档', g.endKind === 'win' && localStorage.getItem(SAVE_KEY) === null,
        `saved=${!!localStorage.getItem(SAVE_KEY)}`);

      /* 22k. 提示条贴在顶栏下方，不压住难度与计时 */
      g.toast('提示条位置自测');
      const barRect = document.querySelector('.bar').getBoundingClientRect();
      const toastTop = parseFloat(g.el.toast.style.top);
      ok('提示条不压顶栏', toastTop >= Math.round(barRect.bottom),
        `top=${toastTop} bar底=${Math.round(barRect.bottom)}`);
      g.el.toast.classList.remove('show');

      /* 22l. 出题遮罩期间键盘不能改到旧盘面 */
      await cleanState('easy');
      let busyCell = -1, busyDigit = 0;
      for (let d = 1; d <= 9 && busyCell < 0; d++) {
        if (g.countDigit(d) >= 9) continue;
        for (let i = 0; i < 81; i++) if (!g.values[i] && g.solution[i] === d) { busyCell = i; busyDigit = d; break; }
      }
      g.select(busyCell);
      const busyBefore = g.values[busyCell];
      g.busy = true;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: String(busyDigit) }));
      g.busy = false;
      ok('出题中键盘不落子', g.values[busyCell] === busyBefore,
        `cell=${busyCell} d=${busyDigit}`);

      /* 22m. 暂停中开新局：不能残留暂停态，计时从 0 起 */
      await cleanState('easy');
      g.pause();
      const wasPaused = g.paused && g.el.mask.classList.contains('show');
      await g.newGame('easy');
      ok('暂停中开新局', wasPaused && !g.paused && !g.el.mask.classList.contains('show') && g.elapsedMs === 0,
        `paused=${g.paused} elapsed=${g.elapsedMs}`);

      /* 22n. 暂停 / 结算后按 N 不切换笔记模式（别的键在暂停时都已冻结） */
      const nmBefore = g.notesMode;
      g.pause();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }));
      const pausedN = g.notesMode === nmBefore;
      g.resume();
      for (let i = 0; i < 81; i++) g.values[i] = g.solution[i];
      g.checkWin(); g.closeSheet();
      const nmWin = g.notesMode;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }));
      ok('暂停与结算后按 N 不换模式', pausedN && g.notesMode === nmBefore && g.notesMode === nmWin,
        `before=${nmBefore} paused→${pausedN} win→${g.notesMode === nmWin}`);

      /* 22o. 基础清扫是一步：整体撤销、整体重做都不留半截盘面 */
      await cleanState('medium');
      g.undoStack = []; g.redoStack = []; g.hintsUsed = 0;
      const sweepBefore = g.values.join('');
      g.sweep();
      const sweepAfter = g.values.join('');
      const sweepHints = g.hintsUsed;
      g.closeSheet();
      g.undo();
      const sweepUndone = g.values.join('') === sweepBefore && g.hintsUsed === 0;
      g.redo();
      ok('清扫整体撤销重做', sweepAfter !== sweepBefore && sweepHints > 0 && sweepUndone &&
        g.values.join('') === sweepAfter && g.hintsUsed === sweepHints,
        `步数 ${sweepHints} 撤销=${sweepUndone}`);

      /* 22p. 存档要留住三个开关的状态 */
      await cleanState('easy');
      g.autoCand = true; g.markHints = true; g.notesMode = false; g.render();
      g.toggleFlag('autoCand');     // 自动候选数 关
      g.toggleFlag('markHints');    // 标记可推格 关
      g.toggleFlag('notesMode');    // 笔记模式 开
      g.save();
      const flags = { a: g.autoCand, m: g.markHints, n: g.notesMode };
      const flagsLoaded = g.load();
      ok('存档保留三个开关', flagsLoaded && flags.a === false && flags.m === false && flags.n === true &&
        g.autoCand === false && g.markHints === false && g.notesMode === true,
        JSON.stringify({ saved: flags, loaded: { a: g.autoCand, m: g.markHints, n: g.notesMode } }));
      g.autoCand = true; g.markHints = true; g.notesMode = false; g.render(); g.save();

      /* 23. 布局不溢出 */
      const de = document.documentElement;
      const noScroll = de.scrollHeight <= window.innerHeight + 2 && de.scrollWidth <= window.innerWidth + 2;
      const boardFits = g.el.board.getBoundingClientRect().bottom <= window.innerHeight + 1;
      ok('界面无滚动条', noScroll && boardFits,
        `scroll ${de.scrollHeight}/${window.innerHeight} board ${Math.round(g.el.board.getBoundingClientRect().height)}px`);
    } catch (e) {
      ok('测试异常', false, e && e.stack ? String(e.stack).slice(0, 200) : String(e));
    }

    // 收尾：恢复一局可玩的新游戏
    try { await cleanState('easy'); g.mistakes = 0; g.render(); } catch (e) { /* 忽略 */ }

    const passed = results.filter((r) => r.ok).length;
    const total = results.length;
    const report = `=== Wind数独自测 ===\n通过 ${passed}/${total} · ${Math.round(performance.now() - t0)}ms\n` +
      results.map((r) => `  ${r.ok ? '✓' : '✗'} ${r.name}${r.msg ? ' · ' + r.msg : ''}`).join('\n');
    const panel = document.getElementById('test-panel');
    panel.textContent = report;
    panel.classList.add('show');
    window.__TEST__ = { passed, total, results, ms: Math.round(performance.now() - t0) };
    return window.__TEST__;
  }

  if (/[?&]test=1/.test(location.search)) {
    window.__runTests = () => runTests(window.__wind);
    setTimeout(() => { window.__runTests().catch((e) => { window.__TEST__ = { passed: 0, total: 1, error: String(e) }; }); }, 400);
  }
})();