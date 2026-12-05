# 数独难度可控出题器

基于《数独难度可控出题器：技术规范与实现指南》实现的 SE 评分难度可控出题工具。

> 本目录是**独立的题库生产工具**（Python），与游戏内的 JS 出题器互不依赖。
>
> - 这里的难度用 **SE 评分区间**衡量，输出 JSON/TXT 题库，适合批量准备题目、离线校验。
> - 游戏 `dist/Wind数独v1.0.html` 内置的出题器按**解题所需最高技巧等级（L1–L4）**判定难度，实时生成、不读题库。
>
> 两者口径不同：SE 区间是连续评分，L1–L4 是离散的技巧等级。若要拿本工具的产出去核对游戏难度，请用 `npm run bench` / `npm run test:engine`（即 `tests/bench.mjs`、`tests/validate.mjs`）的判据（唯一解 + 纯逻辑可解 + 最高等级落在区间），不要直接拿 SE 分数对照。

## 依赖与现状

- 仅需 Python 3.6+ 标准库，无外部依赖。
- 当前 `output/` 只有中等档：`puzzles_medium.json` / `.txt` 共 23 题，`puzzles_all.json` 是同一批题目的汇总（按难度分组）。生成脚本按需创建简单 / 困难档文件。

## 难度等级与 SE 区间

| 等级 | SE 评分区间 | 提示数 | 核心技巧 |
|------|-------------|--------|----------|
| 简单 | 2.0～3.0 | 30～35 | 区块排除、显性/隐性数对 |
| 中等 | 3.0～4.0 | 25～30 | X-Wing、数组占位 |
| 困难 | 4.0～6.0 | 22～25 | XY-Wing、剑鱼等 |

## 使用方法

```bash
# 默认：每级生成 10 题，追加到已有题目（不覆盖）
python sudoku_generator.py

# 指定每级数量
python sudoku_generator.py 5

# 覆盖原有题目（不追加）
python sudoku_generator.py 10 --overwrite   # 或 -o
```

输出保存在 `generator/output/` 目录。每生成一道合格题即立即写入，中途中断也不会丢失已生成的题目。

- `puzzles_simple.json` / `puzzles_simple.txt` - 简单题
- `puzzles_medium.json` / `puzzles_medium.txt` - 中等题
- `puzzles_hard.json` / `puzzles_hard.txt` - 困难题
- `puzzles_all.json` - 汇总

## 格式说明

- **JSON**：按难度分文件，结构为 `{"difficulty": "medium", "name": "中等", "se_range": [3, 4], "puzzles": [...]}`；每个条目含 `puzzle`（9×9 题目）、`solution`（答案）、`se_rating`、`hints`，可选 `composite_score`（多维度综合分）。`puzzles_all.json` 把已有难度档按 `simple` / `medium` / `hard` 汇总成同一个对象。
- **TXT**：每行 81 字符数字串，`0` 表示空格。

## 精确 SE 评分（可选）

将 `SukakuExplainer.jar` 或 `SudokuExplainer.jar` 放入 `generator` 目录，出题器将自动调用 `serate` 进行精确 SE 评分。推荐 [SukakuExplainer](https://github.com/SudokuMonster/SukakuExplainer/releases)。未检测到 JAR 时使用内置近似评分。

## 精选器

从 `output` 挑选质量最高的题目，移动到 `generator/curated/` 目录：

```bash
python puzzle_curator.py          # 每级选 5 题，移动到精选
python puzzle_curator.py 10      # 每级选 10 题
python puzzle_curator.py 5 --copy   # 或 -c：仅复制到 curated，不删除 output 中的题目
```

质量评分：唯一解、无试数、反规避通过、SE 与提示数在目标区间内且接近中心。

## 降级回收

生成顺序为“困难 → 中等 → 简单”。当生成困难题时，不符合困难要求但符合中等或简单要求的题目会自动回收到对应等级，避免浪费。

## 难度控制机制（质量优先）

- **动态调整（§5.4）**：难度过高时回填能打开低阶路径的空格并挖掉另一提示格（保持提示数不变）；难度过低时换格挖（低阶可填↔关键格互换）
- **反向模拟**：挖洞时优先挖「挖掉后必须用目标等级技巧才能填回」的格子
- **反规避校验**：确保目标等级技巧为解题必要条件，无低阶捷径
- **定向构造高阶结构（§4.4）**：
  - 中等：需使用 X-Wing、剑鱼、显性/隐性三数组之一
  - 困难：需使用 XY-Wing、XYZ-Wing、唯一矩形、显性/隐性四数组、水母、BUG 之一
  - 困难级挖洞时优先挖 UR 与 XY-Wing 候选格，提高高阶技巧出现概率
