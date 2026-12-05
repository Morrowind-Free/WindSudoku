#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
数独难度可控出题器

基于《数独难度可控出题器：技术规范与实现指南》实现的 SE 评分难度可控出题工具。
核心能力：终盘生成、难度定向挖洞、逻辑评估、反规避校验、动态调整、降级回收。

难度等级与 SE 区间（§1.3）：
  - 简单：2.0～3.0，提示数 30～35
  - 中等：3.0～4.0，提示数 25～30
  - 困难：4.0～6.0，提示数 22～25
"""

import json
import random
import subprocess
import sys
from pathlib import Path

# ---------------------------------------------------------------------------
# 难度配置（§1.3 难度区间映射）
# ---------------------------------------------------------------------------
# 字段说明：
#   - name: 显示名称
#   - se_min/se_max: SE 评分目标区间
#   - min_hints/max_hints: 提示数目标区间
#   - min_level: 至少需达到的内部技巧等级
#   - max_level: 允许的最高技巧等级，超出则视为过难需动态调整
DIFFICULTY_CONFIG = {
    "simple": {
        "name": "简单",
        "se_min": 2.0,
        "se_max": 3.0,
        "min_hints": 30,
        "max_hints": 35,
        "min_level": 2,
        "max_level": 3,
    },
    "medium": {
        "name": "中等",
        "se_min": 3.0,
        "se_max": 4.0,
        "min_hints": 25,
        "max_hints": 30,
        "min_level": 3,
        "max_level": 4,
    },
    "hard": {
        "name": "困难",
        "se_min": 4.0,
        "se_max": 6.0,
        "min_hints": 22,
        "max_hints": 25,
        "min_level": 4,
        "max_level": 5,
    },
}

# ---------------------------------------------------------------------------
# 内部等级到 SE 的近似映射（§5.7）
# ---------------------------------------------------------------------------
# 当未检测到 serate 时，用此表将内部整数等级映射为 SE 近似值。
# 等级对应：0=Last value(1.0), 1=NS/HS(2.0~2.3), 2=区块/数对(2.6~3.4),
#           3=X-Wing(3.2~3.8), 4=XY-Wing(4.2), 5=高阶(5.5+)
LEVEL_TO_SE = {
    0: 1.0,
    1: 2.0,
    2: 2.8,
    3: 3.5,
    4: 4.2,
    5: 5.5,
}

# ---------------------------------------------------------------------------
# 技巧列表（§3.4 技巧实现优先级）
# ---------------------------------------------------------------------------
# 格式：(内部等级, 方法名)，按 SE 从低到高排列。
# 用途：质量模式下分支检测、同等级多技巧可选计数、逐级尝试。
_LOGIC_TECHNIQUES = [
    (0, "try_last_value"),
    (1, "try_naked_single"),
    (1, "try_hidden_single"),
    (2, "try_block_exclusion"),
    (2, "try_naked_pair"),
    (2, "try_hidden_pair"),
    (3, "try_naked_triplet"),
    (3, "try_hidden_triplet"),
    (3, "try_x_wing"),
    (3, "try_swordfish"),
    (4, "try_xy_wing"),
    (4, "try_xyz_wing"),
    (5, "try_unique_rectangle"),
    (5, "try_naked_quad"),
    (5, "try_hidden_quad"),
    (5, "try_jellyfish"),
    (5, "try_bug"),
]


# =============================================================================
# 工具函数
# =============================================================================


def shuffle(arr):
    """返回打乱顺序的数组副本，不修改原数组。

    参数:
        arr: 待打乱的可迭代对象（如 list）

    返回:
        打乱后的新列表
    """
    a = arr[:]
    random.shuffle(a)
    return a


def _build_masks(grid):
    """构建行/列/宫的位掩码，用于 O(1) 合法性检查。

    参数:
        grid: 9×9 盘面，0 表示空格

    返回:
        (row_m, col_m, box_m): 三个长度为 9 的列表，
        其中 bit n 置位表示数字 n 已存在于对应行/列/宫中
    """
    row_m = [0] * 9
    col_m = [0] * 9
    box_m = [0] * 9
    for r in range(9):
        for c in range(9):
            v = grid[r][c]
            if v:
                b = 1 << v
                row_m[r] |= b
                col_m[c] |= b
                box_m[(r // 3) * 3 + (c // 3)] |= b
    return row_m, col_m, box_m


def _count_candidates_fast(row_m, col_m, box_m, r, c):
    """在位掩码下统计指定格子的合法候选数个数。

    参数:
        row_m, col_m, box_m: 行/列/宫位掩码
        r, c: 格子坐标 (0～8)

    返回:
        该格可填数字的个数 (1～9)
    """
    used = row_m[r] | col_m[c] | box_m[(r // 3) * 3 + (c // 3)]
    return sum(1 for n in range(1, 10) if not used & (1 << n))


# =============================================================================
# 唯一解验证与基础校验（§4.1 双重回溯法）
# =============================================================================


def verify_unique_solution(grid):
    """双重唯一解验证：找到第一解后继续搜索，确认无第二解。

    采用 MRV 启发式（优先选候选数最少的格）与位掩码加速。

    参数:
        grid: 9×9 盘面，0 表示空格

    返回:
        True 表示有且仅有一个解，False 表示无解或多解
    """
    copy = [row[:] for row in grid]
    count = [0]
    row_m, col_m, box_m = _build_masks(grid)

    def find_best_empty():
        best, best_cnt = None, 10
        for i in range(9):
            for j in range(9):
                if copy[i][j] == 0:
                    cnt = _count_candidates_fast(row_m, col_m, box_m, i, j)
                    if cnt < best_cnt:
                        best_cnt = cnt
                        best = (i, j)
        return best

    def solve():
        empty = find_best_empty()
        if not empty:
            count[0] += 1
            return count[0] > 1
        r, c = empty
        b = (r // 3) * 3 + (c // 3)
        used = row_m[r] | col_m[c] | box_m[b]
        nums = shuffle(list(range(1, 10)))
        for n in nums:
            if used & (1 << n):
                continue
            copy[r][c] = n
            row_m[r] |= 1 << n
            col_m[c] |= 1 << n
            box_m[b] |= 1 << n
            if solve():
                return True
            copy[r][c] = 0
            row_m[r] ^= 1 << n
            col_m[c] ^= 1 << n
            box_m[b] ^= 1 << n
        return False

    solve()
    return count[0] == 1


def is_valid(grid, r, c, n):
    """检查在指定格子填入数字是否合法（行/列/宫无重复）。

    参数:
        grid: 9×9 盘面
        r, c: 格子坐标
        n: 待填入的数字 (1～9)

    返回:
        True 表示合法，False 表示冲突
    """
    for i in range(9):
        if grid[r][i] == n:
            return False
    for i in range(9):
        if grid[i][c] == n:
            return False
    br, bc = (r // 3) * 3, (c // 3) * 3
    for i in range(3):
        for j in range(3):
            if grid[br + i][bc + j] == n:
                return False
    return True


def find_empty(grid):
    """返回第一个空格坐标。

    参数:
        grid: 9×9 盘面

    返回:
        (r, c) 或 None（无空格时）
    """
    for i in range(9):
        for j in range(9):
            if grid[i][j] == 0:
                return (i, j)
    return None


# =============================================================================
# 终盘生成（§4.2）
# =============================================================================


def generate_solution():
    """回溯 + 随机顺序生成合法终盘。

    采用位掩码加速与 MRV 启发式（优先填候选数最少的格）减少回溯。

    返回:
        9×9 完整终盘（每格 1～9，满足数独规则）
    """
    grid = [[0] * 9 for _ in range(9)]
    row_m, col_m, box_m = [0] * 9, [0] * 9, [0] * 9

    def find_best_empty():
        best, best_cnt = None, 10
        for i in range(9):
            for j in range(9):
                if grid[i][j] == 0:
                    cnt = _count_candidates_fast(row_m, col_m, box_m, i, j)
                    if cnt < best_cnt:
                        best_cnt = cnt
                        best = (i, j)
        return best

    def solve():
        empty = find_best_empty()
        if not empty:
            return True
        r, c = empty
        b = (r // 3) * 3 + (c // 3)
        used = row_m[r] | col_m[c] | box_m[b]
        nums = shuffle(list(range(1, 10)))
        for n in nums:
            if used & (1 << n):
                continue
            grid[r][c] = n
            row_m[r] |= 1 << n
            col_m[c] |= 1 << n
            box_m[b] |= 1 << n
            if solve():
                return True
            grid[r][c] = 0
            row_m[r] ^= 1 << n
            col_m[c] ^= 1 << n
            box_m[b] ^= 1 << n
        return False

    solve()
    return grid


def get_box(r, c):
    """返回格子所在宫的索引。

    参数:
        r, c: 格子坐标 (0～8)

    返回:
        宫索引 0～8（从左到右、从上到下）
    """
    return (r // 3) * 3 + (c // 3)


# =============================================================================
# 逻辑评估引擎（§3 模拟人类解题）
# =============================================================================


class LogicSolver:
    """模拟人类解题的逻辑评估引擎。

    从低阶到高阶逐级尝试技巧，与 SE Batch 模式一致。支持记录珍珠/钻石系数、
    多维度评分数据、分支计数等。

    属性:
        grid: 当前盘面
        candidates: 每格候选数集合
        max_level_used: 已用最高技巧等级
        pearl_rating: 第一步出数所需技巧的 SE 近似值
        diamond_rating: 第一次删减前一步的 SE 近似值
        requires_guess: 是否需试数才能解完
    """

    def __init__(self, grid, record_placements=False, record_steps_for_score=True):
        self.grid = [row[:] for row in grid]
        self.candidates = []
        self._units_cache = None
        self.max_level_used = 0
        self.requires_guess = False
        self.pearl_rating = 0.0  # 第一步出数所需技巧的最高难度
        self.diamond_rating = 0.0  # 第一次删减前一步的最高难度
        self.stuck_count = 0  # 需升级技巧才能继续的次数
        self._first_place_done = False
        self._first_elim_done = False
        self._prev_progress = False
        self._record_placements = record_placements
        self._record_steps_for_score = record_steps_for_score
        self.placement_order = []  # [(r,c,level), ...] 解题过程中填格的顺序
        # 多维度评分数据采集 (§2.2)
        self.steps = []  # [{level, se_rating, is_placement}]
        self.techniques_used = []  # 实际使用过的技巧名（用于定向构造校验）
        self.candidates_at_stuck = []  # 每次卡点时的平均候选数
        self.branch_count = 0  # 同评分多技巧可选的次数

    def _avg_candidates_at_empty(self):
        """首次卡点前所有空格的平均候选数（§2.1）。"""
        total, cnt = 0, 0
        for r in range(9):
            for c in range(9):
                if self.grid[r][c] == 0 and self.candidates[r][c]:
                    total += len(self.candidates[r][c])
                    cnt += 1
        return total / cnt if cnt else None

    def clone(self):
        """深拷贝求解器状态，用于分支检测。"""
        other = LogicSolver([row[:] for row in self.grid], record_placements=False, record_steps_for_score=False)
        other.candidates = [[s.copy() for s in row] for row in self.candidates]
        other.max_level_used = self.max_level_used
        return other

    def init_candidates(self):
        """初始化每格候选数（位掩码加速）。"""
        row_m, col_m, box_m = _build_masks(self.grid)
        self.candidates = []
        for r in range(9):
            row = []
            for c in range(9):
                if self.grid[r][c] != 0:
                    row.append(set())
                else:
                    used = row_m[r] | col_m[c] | box_m[(r // 3) * 3 + (c // 3)]
                    row.append(set(n for n in range(1, 10) if not used & (1 << n)))
            self.candidates.append(row)

    def _record_step(self, level, is_placement):
        """记录解题步骤，用于珍珠/钻石系数及多维度评分。"""
        se = LEVEL_TO_SE.get(level, 6.0)
        self.max_level_used = max(self.max_level_used, level)
        if is_placement and not self._first_place_done:
            self.pearl_rating = se
            self._first_place_done = True
        if not is_placement and not self._first_elim_done:
            self.diamond_rating = se
            self._first_elim_done = True
        if self._record_steps_for_score:
            self.steps.append({"level": level, "se_rating": se, "is_placement": is_placement})

    def try_last_value(self):
        """Last value (1.0)：宫/行/列中最后一格，满宫排除，无需候选数。"""
        for r in range(9):
            for c in range(9):
                if self.grid[r][c] != 0:
                    continue
                # 检查行：该行 8 格已填且为 8 个不同数字
                row_vals = [self.grid[r][j] for j in range(9) if self.grid[r][j] != 0]
                if len(row_vals) == 8 and len(set(row_vals)) == 8:
                    n = 45 - sum(row_vals)
                    self.place(r, c, n, 0)
                    return True
                # 检查列
                col_vals = [self.grid[i][c] for i in range(9) if self.grid[i][c] != 0]
                if len(col_vals) == 8 and len(set(col_vals)) == 8:
                    n = 45 - sum(col_vals)
                    self.place(r, c, n, 0)
                    return True
                # 检查宫
                br, bc = (r // 3) * 3, (c // 3) * 3
                box_vals = [
                    self.grid[br + i][bc + j]
                    for i in range(3)
                    for j in range(3)
                    if self.grid[br + i][bc + j] != 0
                ]
                if len(box_vals) == 8 and len(set(box_vals)) == 8:
                    n = 45 - sum(box_vals)
                    self.place(r, c, n, 0)
                    return True
        return False

    def place(self, r, c, n, level):
        """在指定格填入数字并传播排除（同行/列/宫 20 格），不计入技巧难度。

        参数:
            r, c: 格子坐标
            n: 填入的数字 (1～9)
            level: 本步技巧等级（用于记录）
        """
        self._units_cache = None
        self._record_step(level, True)
        if self._record_placements:
            self.placement_order.append((r, c, level))
        self.grid[r][c] = n
        self.candidates[r][c] = set()
        br, bc = (r // 3) * 3, (c // 3) * 3
        for i in range(9):
            if self.candidates[r][i]:
                self.candidates[r][i].discard(n)
            if self.candidates[i][c]:
                self.candidates[i][c].discard(n)
        for i in range(3):
            for j in range(3):
                cr, cc = br + i, bc + j
                if self.candidates[cr][cc]:
                    self.candidates[cr][cc].discard(n)

    def try_naked_single(self):
        """尝试裸单（唯一候选）。"""
        for r in range(9):
            for c in range(9):
                if self.grid[r][c] != 0:
                    continue
                cand = self.candidates[r][c]
                if len(cand) == 1:
                    n = next(iter(cand))
                    self.place(r, c, n, 1)
                    return True
        return False

    def try_hidden_single(self):
        """尝试隐单（行/列/宫唯一位置）。"""
        for n in range(1, 10):
            for r in range(9):
                cols = [
                    c
                    for c in range(9)
                    if self.grid[r][c] == 0
                    and self.candidates[r][c]
                    and n in self.candidates[r][c]
                ]
                if len(cols) == 1:
                    self.place(r, cols[0], n, 1)
                    return True
            for c in range(9):
                rows = [
                    r
                    for r in range(9)
                    if self.grid[r][c] == 0
                    and self.candidates[r][c]
                    and n in self.candidates[r][c]
                ]
                if len(rows) == 1:
                    self.place(rows[0], c, n, 1)
                    return True
            for box in range(9):
                br, bc = (box // 3) * 3, (box % 3) * 3
                cells = []
                for i in range(3):
                    for j in range(3):
                        cr, cc = br + i, bc + j
                        if (
                            self.grid[cr][cc] == 0
                            and self.candidates[cr][cc]
                            and n in self.candidates[cr][cc]
                        ):
                            cells.append((cr, cc))
                if len(cells) == 1:
                    self.place(cells[0][0], cells[0][1], n, 1)
                    return True
        return False

    def try_block_exclusion(self):
        """尝试区块排除（Pointing/Claiming）。"""
        for n in range(1, 10):
            for box in range(9):
                br, bc = (box // 3) * 3, (box % 3) * 3
                in_box = []
                for i in range(3):
                    for j in range(3):
                        r, c = br + i, bc + j
                        if (
                            self.grid[r][c] == 0
                            and self.candidates[r][c]
                            and n in self.candidates[r][c]
                        ):
                            in_box.append((r, c))
                if len(in_box) < 2:
                    continue
                rows = set(p[0] for p in in_box)
                cols = set(p[1] for p in in_box)
                if len(rows) == 1:
                    r = in_box[0][0]
                    for c in range(9):
                        if c // 3 != box % 3 and self.candidates[r][c]:
                            if n in self.candidates[r][c]:
                                self._record_step(2, False)
                                self.candidates[r][c].discard(n)
                                if len(self.candidates[r][c]) == 1:
                                    num = next(iter(self.candidates[r][c]))
                                    self.place(r, c, num, 2)
                                    return True
                if len(cols) == 1:
                    c = in_box[0][1]
                    for r in range(9):
                        if r // 3 != box // 3 and self.candidates[r][c]:
                            if n in self.candidates[r][c]:
                                self._record_step(2, False)
                                self.candidates[r][c].discard(n)
                                if len(self.candidates[r][c]) == 1:
                                    num = next(iter(self.candidates[r][c]))
                                    self.place(r, c, num, 2)
                                    return True
        return False

    def try_naked_pair(self):
        """尝试显性数对。复用 _get_all_units 避免重复构建。"""
        for u in self._get_all_units():
            pairs = [
                (r, c)
                for r, c in u
                if self.candidates[r][c] and len(self.candidates[r][c]) == 2
            ]
            for i, (r1, c1) in enumerate(pairs):
                for j in range(i + 1, len(pairs)):
                    r2, c2 = pairs[j]
                    s1, s2 = self.candidates[r1][c1], self.candidates[r2][c2]
                    if len(s1) != 2 or len(s2) != 2:
                        continue
                    arr1, arr2 = sorted(s1), sorted(s2)
                    if arr1 != arr2:
                        continue
                    changed = False
                    for r, c in u:
                        if (r, c) in ((r1, c1), (r2, c2)):
                            continue
                        if self.candidates[r][c]:
                            before = len(self.candidates[r][c])
                            if before > len(s1) and self.candidates[r][c] & s1:
                                self._record_step(2, False)
                            self.candidates[r][c] -= s1
                            if len(self.candidates[r][c]) < before:
                                changed = True
                            if len(self.candidates[r][c]) == 1:
                                num = next(iter(self.candidates[r][c]))
                                self.place(r, c, num, 2)
                                return True
                    if changed:
                        return True
        return False

    def _get_all_units(self):
        """返回所有行/列/宫的空格列表，用于 Naked/Hidden 子集技巧。"""
        if self._units_cache is not None:
            return self._units_cache
        units = []
        for i in range(9):
            units.append(
                [
                    (r, c)
                    for r in range(9)
                    for c in range(9)
                    if r == i and self.grid[r][c] == 0
                ]
            )
            units.append(
                [
                    (r, c)
                    for r in range(9)
                    for c in range(9)
                    if c == i and self.grid[r][c] == 0
                ]
            )
            br, bc = (i // 3) * 3, (i % 3) * 3
            units.append(
                [
                    (br + a, bc + b)
                    for a in range(3)
                    for b in range(3)
                    if self.grid[br + a][bc + b] == 0
                ]
            )
        self._units_cache = units
        return units

    def try_naked_triplet(self):
        """显性三数组 (3.6)：单元内三格候选并集恰为三数，可删其他格中这三数。"""
        for u in self._get_all_units():
            triples = [
                (r, c)
                for r, c in u
                if self.candidates[r][c] and 2 <= len(self.candidates[r][c]) <= 3
            ]
            for i, (r1, c1) in enumerate(triples):
                for j in range(i + 1, len(triples)):
                    r2, c2 = triples[j]
                    for k in range(j + 1, len(triples)):
                        r3, c3 = triples[k]
                        s = (
                            self.candidates[r1][c1]
                            | self.candidates[r2][c2]
                            | self.candidates[r3][c3]
                        )
                        if len(s) != 3:
                            continue
                        changed = False
                        for r, c in u:
                            if (r, c) in ((r1, c1), (r2, c2), (r3, c3)):
                                continue
                            if self.candidates[r][c] & s:
                                self._record_step(3, False)
                                before = len(self.candidates[r][c])
                                self.candidates[r][c] -= s
                                if len(self.candidates[r][c]) < before:
                                    changed = True
                                if len(self.candidates[r][c]) == 1:
                                    self.place(
                                        r, c, next(iter(self.candidates[r][c])), 3
                                    )
                                    return True
                        if changed:
                            return True
        return False

    def try_hidden_pair(self):
        """隐性数对：单元内某两数仅出现在两格，则这两格可删其他候选"""
        for u in self._get_all_units():
            for a in range(1, 10):
                for b in range(a + 1, 10):
                    cells_with_a = [
                        (r, c)
                        for r, c in u
                        if self.candidates[r][c] and a in self.candidates[r][c]
                    ]
                    cells_with_b = [
                        (r, c)
                        for r, c in u
                        if self.candidates[r][c] and b in self.candidates[r][c]
                    ]
                    both = [(r, c) for r, c in cells_with_a if (r, c) in cells_with_b]
                    if len(both) != 2:
                        continue
                    if set(cells_with_a) != set(both) or set(cells_with_b) != set(both):
                        continue
                    r1, c1 = both[0]
                    r2, c2 = both[1]
                    before1 = len(self.candidates[r1][c1])
                    before2 = len(self.candidates[r2][c2])
                    if before1 > 2 or before2 > 2:  # 实际发生删减
                        self._record_step(2, False)
                    self.candidates[r1][c1] &= {a, b}
                    self.candidates[r2][c2] &= {a, b}
                    if (
                        len(self.candidates[r1][c1]) < before1
                        or len(self.candidates[r2][c2]) < before2
                    ):
                        if len(self.candidates[r1][c1]) == 1:
                            self.place(r1, c1, next(iter(self.candidates[r1][c1])), 2)
                            return True
                        if len(self.candidates[r2][c2]) == 1:
                            self.place(r2, c2, next(iter(self.candidates[r2][c2])), 2)
                            return True
                        return True
        return False

    def try_hidden_triplet(self):
        """隐性三数组 (4.0)：单元内某三数仅出现在三格，则这三格可删其他候选。"""
        for u in self._get_all_units():
            for a in range(1, 10):
                for b in range(a + 1, 10):
                    for c in range(b + 1, 10):
                        cells_a = [
                            (r, c_)
                            for r, c_ in u
                            if self.candidates[r][c_] and a in self.candidates[r][c_]
                        ]
                        cells_b = [
                            (r, c_)
                            for r, c_ in u
                            if self.candidates[r][c_] and b in self.candidates[r][c_]
                        ]
                        cells_c = [
                            (r, c_)
                            for r, c_ in u
                            if self.candidates[r][c_] and c in self.candidates[r][c_]
                        ]
                        all_cells = set(cells_a) | set(cells_b) | set(cells_c)
                        if len(all_cells) != 3:
                            continue
                        target = list(all_cells)
                        r1, c1 = target[0]
                        r2, c2 = target[1]
                        r3, c3 = target[2]
                        before1 = len(self.candidates[r1][c1])
                        before2 = len(self.candidates[r2][c2])
                        before3 = len(self.candidates[r3][c3])
                        self._record_step(3, False)
                        self.candidates[r1][c1] &= {a, b, c}
                        self.candidates[r2][c2] &= {a, b, c}
                        self.candidates[r3][c3] &= {a, b, c}
                        if (
                            len(self.candidates[r1][c1]) < before1
                            or len(self.candidates[r2][c2]) < before2
                            or len(self.candidates[r3][c3]) < before3
                        ):
                            for r, c in target:
                                if len(self.candidates[r][c]) == 1:
                                    self.place(
                                        r, c, next(iter(self.candidates[r][c])), 3
                                    )
                                    return True
                            return True
        return False

    def try_x_wing(self):
        """尝试 X-Wing 技巧。"""
        for n in range(1, 10):
            for r1 in range(9):
                c1s = [
                    c
                    for c in range(9)
                    if self.grid[r1][c] == 0
                    and self.candidates[r1][c]
                    and n in self.candidates[r1][c]
                ]
                if len(c1s) != 2:
                    continue
                for r2 in range(r1 + 1, 9):
                    c2s = [
                        c
                        for c in range(9)
                        if self.grid[r2][c] == 0
                        and self.candidates[r2][c]
                        and n in self.candidates[r2][c]
                    ]
                    if len(c2s) != 2 or set(c1s) != set(c2s):
                        continue
                    for r in range(9):
                        if r in (r1, r2):
                            continue
                        for c in c1s:
                            if self.candidates[r][c] and n in self.candidates[r][c]:
                                self._record_step(3, False)
                                self.candidates[r][c].discard(n)
                                if len(self.candidates[r][c]) == 1:
                                    num = next(iter(self.candidates[r][c]))
                                    self.place(r, c, num, 3)
                                    return True
        return False

    def _fish_eliminate(self, n, base_rows, cover_cols, level):
        """Fish 技巧：在 base_rows 之外、cover_cols 之内的格中删除候选 n。"""
        base_set = set(base_rows)
        for r in range(9):
            if r in base_set:
                continue
            for c in cover_cols:
                if self.candidates[r][c] and n in self.candidates[r][c]:
                    self._record_step(level, False)
                    self.candidates[r][c].discard(n)
                    if len(self.candidates[r][c]) == 1:
                        self.place(r, c, next(iter(self.candidates[r][c])), level)
                    return True
        return False

    def _fish_eliminate_cols(self, n, base_cols, cover_rows, level):
        """Fish 技巧（列基）：在 base_cols 之外、cover_rows 之内的格中删除候选 n。"""
        base_set = set(base_cols)
        for c in range(9):
            if c in base_set:
                continue
            for r in cover_rows:
                if self.candidates[r][c] and n in self.candidates[r][c]:
                    self._record_step(level, False)
                    self.candidates[r][c].discard(n)
                    if len(self.candidates[r][c]) == 1:
                        self.place(r, c, next(iter(self.candidates[r][c])), level)
                    return True
        return False

    def try_swordfish(self):
        """剑鱼 (3.8)：三行三列 Fish，数字 n 的候选形成覆盖关系。"""
        for n in range(1, 10):
            row_cands = [
                [
                    c
                    for c in range(9)
                    if self.grid[r][c] == 0
                    and self.candidates[r][c]
                    and n in self.candidates[r][c]
                ]
                for r in range(9)
            ]
            for r1 in range(9):
                if len(row_cands[r1]) < 2:
                    continue
                for r2 in range(r1 + 1, 9):
                    if len(row_cands[r2]) < 2:
                        continue
                    for r3 in range(r2 + 1, 9):
                        if len(row_cands[r3]) < 2:
                            continue
                        cover = (
                            set(row_cands[r1]) | set(row_cands[r2]) | set(row_cands[r3])
                        )
                        if len(cover) != 3:
                            continue
                        if self._fish_eliminate(n, [r1, r2, r3], list(cover), 3):
                            return True
            col_cands = [
                [
                    r
                    for r in range(9)
                    if self.grid[r][c] == 0
                    and self.candidates[r][c]
                    and n in self.candidates[r][c]
                ]
                for c in range(9)
            ]
            for c1 in range(9):
                if len(col_cands[c1]) < 2:
                    continue
                for c2 in range(c1 + 1, 9):
                    if len(col_cands[c2]) < 2:
                        continue
                    for c3 in range(c2 + 1, 9):
                        if len(col_cands[c3]) < 2:
                            continue
                        cover = (
                            set(col_cands[c1]) | set(col_cands[c2]) | set(col_cands[c3])
                        )
                        if len(cover) != 3:
                            continue
                        if self._fish_eliminate_cols(n, [c1, c2, c3], list(cover), 3):
                            return True
        return False

    def _get_seen_cells(self, r1, c1, r2, c2):
        """返回与 (r1,c1) 或 (r2,c2) 同行/列/宫的所有格子。"""
        seen = set()
        for i in range(9):
            seen.add((r1, i))
            seen.add((i, c1))
            seen.add((r2, i))
            seen.add((i, c2))
        br1, bc1 = (r1 // 3) * 3, (c1 // 3) * 3
        br2, bc2 = (r2 // 3) * 3, (c2 // 3) * 3
        for i in range(3):
            for j in range(3):
                seen.add((br1 + i, bc1 + j))
                seen.add((br2 + i, bc2 + j))
        return list(seen)

    def try_xy_wing(self):
        """尝试 XY-Wing 技巧。"""
        bi_values = [
            (r, c)
            for r in range(9)
            for c in range(9)
            if self.grid[r][c] == 0
            and self.candidates[r][c]
            and len(self.candidates[r][c]) == 2
        ]
        for pr, pc in bi_values:
            pivot = list(self.candidates[pr][pc])
            for i, (r1, c1) in enumerate(bi_values):
                if (r1, c1) == (pr, pc):
                    continue
                s1 = self.candidates[r1][c1]
                if (
                    not s1
                    or len(s1) != 2
                    or (pivot[0] not in s1 and pivot[1] not in s1)
                ):
                    continue
                shared = pivot[0] if pivot[0] in s1 else pivot[1]
                other = pivot[1] if shared == pivot[0] else pivot[0]
                for j in range(i + 1, len(bi_values)):
                    r2, c2 = bi_values[j]
                    if (r2, c2) == (pr, pc):
                        continue
                    s2 = self.candidates[r2][c2]
                    if not s2 or len(s2) != 2 or other not in s2:
                        continue
                    p2other = next(x for x in s2 if x != other)
                    if p2other not in s1:
                        continue
                    sees_pivot = (
                        r1 == pr
                        or c1 == pc
                        or ((r1 // 3 == pr // 3) and (c1 // 3 == pc // 3))
                    )
                    sees_p2 = (
                        r2 == pr
                        or c2 == pc
                        or ((r2 // 3 == pr // 3) and (c2 // 3 == pc // 3))
                    )
                    if not sees_pivot or not sees_p2:
                        continue
                    for r, c in self._get_seen_cells(r1, c1, r2, c2):
                        if self.grid[r][c] != 0:
                            continue
                        if (r, c) in ((r1, c1), (r2, c2)):
                            continue
                        if self.candidates[r][c] and p2other in self.candidates[r][c]:
                            self._record_step(4, False)
                            self.candidates[r][c].discard(p2other)
                            if len(self.candidates[r][c]) == 1:
                                num = next(iter(self.candidates[r][c]))
                                self.place(r, c, num, 4)
                                return True
        return False

    def try_xyz_wing(self):
        """XYZ-Wing (4.4)：枢轴三值 XYZ，两翼各含 XZ、YZ，可删同时见两翼的格中 Z。"""
        tri_values = [
            (r, c)
            for r in range(9)
            for c in range(9)
            if self.grid[r][c] == 0
            and self.candidates[r][c]
            and len(self.candidates[r][c]) == 3
        ]
        bi_values = [
            (r, c)
            for r in range(9)
            for c in range(9)
            if self.grid[r][c] == 0
            and self.candidates[r][c]
            and len(self.candidates[r][c]) == 2
        ]
        for pr, pc in tri_values:
            pivot = list(self.candidates[pr][pc])
            for i, (r1, c1) in enumerate(bi_values):
                s1 = self.candidates[r1][c1]
                if not s1 or len(s1) != 2:
                    continue
                shared1 = (
                    pivot[0]
                    if pivot[0] in s1
                    else (pivot[1] if pivot[1] in s1 else pivot[2])
                )
                if shared1 not in s1:
                    continue
                other1 = next(x for x in s1 if x != shared1)
                sees_pivot = (
                    r1 == pr
                    or c1 == pc
                    or ((r1 // 3 == pr // 3) and (c1 // 3 == pc // 3))
                )
                if not sees_pivot:
                    continue
                for j in range(i + 1, len(bi_values)):
                    r2, c2 = bi_values[j]
                    s2 = self.candidates[r2][c2]
                    if not s2 or len(s2) != 2:
                        continue
                    shared2 = (
                        pivot[0]
                        if pivot[0] in s2
                        else (pivot[1] if pivot[1] in s2 else pivot[2])
                    )
                    if shared2 not in s2 or shared2 == shared1:
                        continue
                    other2 = next(x for x in s2 if x != shared2)
                    if other1 != other2:
                        continue
                    z = other1
                    sees_pivot2 = (
                        r2 == pr
                        or c2 == pc
                        or ((r2 // 3 == pr // 3) and (c2 // 3 == pc // 3))
                    )
                    if not sees_pivot2:
                        continue
                    for r, c in self._get_seen_cells(r1, c1, r2, c2):
                        if self.grid[r][c] != 0:
                            continue
                        if (r, c) in ((r1, c1), (r2, c2), (pr, pc)):
                            continue
                        if self.candidates[r][c] and z in self.candidates[r][c]:
                            self._record_step(4, False)
                            self.candidates[r][c].discard(z)
                            if len(self.candidates[r][c]) == 1:
                                self.place(r, c, next(iter(self.candidates[r][c])), 4)
                            return True
        return False

    def try_unique_rectangle(self):
        """唯一矩形 Type 1 (4.5)：四格中三格仅含 AB，第四格含 AB+其他，可删第四格中的 AB。"""
        for r1 in range(9):
            for r2 in range(r1 + 1, 9):
                for c1 in range(9):
                    for c2 in range(c1 + 1, 9):
                        b1, b2 = get_box(r1, c1), get_box(r2, c2)
                        if b1 == b2:
                            continue
                        cells = [(r1, c1), (r1, c2), (r2, c1), (r2, c2)]
                        if any(self.grid[r][c] != 0 for r, c in cells):
                            continue
                        floor_cands = None
                        roof_cell = None
                        for r, c in cells:
                            cand = self.candidates[r][c]
                            if not cand:
                                continue
                            if len(cand) == 2:
                                if floor_cands is None:
                                    floor_cands = set(cand)
                                elif set(cand) != floor_cands:
                                    floor_cands = None
                                    break
                            elif len(cand) > 2:
                                if roof_cell is not None:
                                    roof_cell = None
                                    break
                                if floor_cands and floor_cands <= cand:
                                    roof_cell = (r, c)
                        if (
                            floor_cands is None
                            or len(floor_cands) != 2
                            or roof_cell is None
                        ):
                            continue
                        floor_count = sum(
                            1
                            for r, c in cells
                            if self.candidates[r][c]
                            and len(self.candidates[r][c]) == 2
                            and self.candidates[r][c] == floor_cands
                        )
                        if floor_count != 3:
                            continue
                        rr, rc = roof_cell
                        if floor_cands & self.candidates[rr][rc]:
                            self._record_step(5, False)
                            self.candidates[rr][rc] -= floor_cands
                            if len(self.candidates[rr][rc]) == 1:
                                self.place(
                                    rr, rc, next(iter(self.candidates[rr][rc])), 5
                                )
                            return True
        return False

    def try_naked_quad(self):
        """显性四数组 (5.0)：单元内四格候选并集恰为四数，可删其他格中这四数。"""
        for u in self._get_all_units():
            quads = [
                (r, c)
                for r, c in u
                if self.candidates[r][c] and 2 <= len(self.candidates[r][c]) <= 4
            ]
            for i, _ in enumerate(quads):
                for j in range(i + 1, len(quads)):
                    for k in range(j + 1, len(quads)):
                        for m in range(k + 1, len(quads)):
                            r1, c1 = quads[i]
                            r2, c2 = quads[j]
                            r3, c3 = quads[k]
                            r4, c4 = quads[m]
                            s = (
                                self.candidates[r1][c1]
                                | self.candidates[r2][c2]
                                | self.candidates[r3][c3]
                                | self.candidates[r4][c4]
                            )
                            if len(s) != 4:
                                continue
                            for r, c in u:
                                if (r, c) in ((r1, c1), (r2, c2), (r3, c3), (r4, c4)):
                                    continue
                                if self.candidates[r][c] & s:
                                    self._record_step(5, False)
                                    self.candidates[r][c] -= s
                                    if len(self.candidates[r][c]) == 1:
                                        self.place(
                                            r, c, next(iter(self.candidates[r][c])), 5
                                        )
                                    return True
        return False

    def try_hidden_quad(self):
        """隐性四数组 (5.4)：单元内某四数仅出现在四格，则这四格可删其他候选。"""
        for u in self._get_all_units():
            for a in range(1, 10):
                for b in range(a + 1, 10):
                    for c in range(b + 1, 10):
                        for d in range(c + 1, 10):
                            cells_a = [
                                (r, c_)
                                for r, c_ in u
                                if self.candidates[r][c_]
                                and a in self.candidates[r][c_]
                            ]
                            cells_b = [
                                (r, c_)
                                for r, c_ in u
                                if self.candidates[r][c_]
                                and b in self.candidates[r][c_]
                            ]
                            cells_c = [
                                (r, c_)
                                for r, c_ in u
                                if self.candidates[r][c_]
                                and c in self.candidates[r][c_]
                            ]
                            cells_d = [
                                (r, c_)
                                for r, c_ in u
                                if self.candidates[r][c_]
                                and d in self.candidates[r][c_]
                            ]
                            all_cells = (
                                set(cells_a)
                                | set(cells_b)
                                | set(cells_c)
                                | set(cells_d)
                            )
                            if len(all_cells) != 4:
                                continue
                            target = list(all_cells)
                            changed = False
                            for r, c in target:
                                before = len(self.candidates[r][c])
                                self.candidates[r][c] &= {a, b, c, d}
                                if len(self.candidates[r][c]) < before:
                                    changed = True
                            if changed:
                                self._record_step(5, False)
                                for r, c in target:
                                    if len(self.candidates[r][c]) == 1:
                                        self.place(
                                            r, c, next(iter(self.candidates[r][c])), 5
                                        )
                                        return True
                                return True
        return False

    def try_jellyfish(self):
        """水母 (5.2)：四行四列 Fish。"""
        for n in range(1, 10):
            row_cands = [
                [
                    c
                    for c in range(9)
                    if self.grid[r][c] == 0
                    and self.candidates[r][c]
                    and n in self.candidates[r][c]
                ]
                for r in range(9)
            ]
            for r1 in range(9):
                if len(row_cands[r1]) < 2:
                    continue
                for r2 in range(r1 + 1, 9):
                    if len(row_cands[r2]) < 2:
                        continue
                    for r3 in range(r2 + 1, 9):
                        if len(row_cands[r3]) < 2:
                            continue
                        for r4 in range(r3 + 1, 9):
                            if len(row_cands[r4]) < 2:
                                continue
                            cover = (
                                set(row_cands[r1])
                                | set(row_cands[r2])
                                | set(row_cands[r3])
                                | set(row_cands[r4])
                            )
                            if len(cover) != 4:
                                continue
                            if self._fish_eliminate(
                                n, [r1, r2, r3, r4], list(cover), 5
                            ):
                                return True
            col_cands = [
                [
                    r
                    for r in range(9)
                    if self.grid[r][c] == 0
                    and self.candidates[r][c]
                    and n in self.candidates[r][c]
                ]
                for c in range(9)
            ]
            for c1 in range(9):
                if len(col_cands[c1]) < 2:
                    continue
                for c2 in range(c1 + 1, 9):
                    if len(col_cands[c2]) < 2:
                        continue
                    for c3 in range(c2 + 1, 9):
                        if len(col_cands[c3]) < 2:
                            continue
                        for c4 in range(c3 + 1, 9):
                            if len(col_cands[c4]) < 2:
                                continue
                            cover = (
                                set(col_cands[c1])
                                | set(col_cands[c2])
                                | set(col_cands[c3])
                                | set(col_cands[c4])
                            )
                            if len(cover) != 4:
                                continue
                            if self._fish_eliminate_cols(
                                n, [c1, c2, c3, c4], list(cover), 5
                            ):
                                return True
        return False

    def try_bug(self):
        """BUG+1 (5.6~6.0)：除一格外所有格均为双值，该格多出的候选必为解。"""
        empty = [(r, c) for r in range(9) for c in range(9) if self.grid[r][c] == 0]
        if len(empty) < 2:
            return False
        tri_cell = None
        for r, c in empty:
            ln = len(self.candidates[r][c])
            if ln == 3:
                if tri_cell is not None:
                    return False
                tri_cell = (r, c)
            elif ln != 2:
                return False
        if tri_cell is None:
            return False
        rr, cc = tri_cell
        for n in self.candidates[rr][cc]:
            count_row = sum(
                1 for r, c in empty if c == cc and n in self.candidates[r][c]
            )
            count_col = sum(
                1 for r, c in empty if r == rr and n in self.candidates[r][c]
            )
            count_box = sum(
                1
                for r, c in empty
                if (r // 3, c // 3) == (rr // 3, cc // 3) and n in self.candidates[r][c]
            )
            if count_row == 3 or count_col == 3 or count_box == 3:
                self._record_step(5, True)
                self.place(rr, cc, n, 5)
                return True
        return False

    def solve(self, max_level=5):
        """用指定最高技巧等级解题（§3.1 逐级升级）。

        参数:
            max_level: 允许的最高技巧等级 (0～5)

        返回:
            含 solved、max_level_used、requires_guess、pearl_rating、
            diamond_rating、stuck_count 的字典
        """
        self.placement_order = []
        self.steps = []
        self.candidates_at_stuck = []
        self.branch_count = 0
        self.techniques_used = []
        self.init_candidates()
        max_iter = 800
        if self._record_steps_for_score:
            self._solve_quality_mode(max_level, max_iter)
        else:
            self._solve_fast_mode(max_level, max_iter)
        done = all(self.grid[r][c] != 0 for r in range(9) for c in range(9))
        if not done:
            self.requires_guess = True
        return {
            "solved": done,
            "max_level_used": self.max_level_used,
            "requires_guess": self.requires_guess,
            "pearl_rating": self.pearl_rating,
            "diamond_rating": self.diamond_rating,
            "stuck_count": self.stuck_count,
        }

    def _solve_fast_mode(self, max_level, max_iter):
        """快速解题模式，不采集分支数据。"""
        for _ in range(max_iter):
            progress = False
            if self.try_last_value():
                self.techniques_used.append("try_last_value")
                progress = True
                continue
            if max_level >= 1:
                if self.try_naked_single():
                    self.techniques_used.append("try_naked_single")
                    progress = True
                    continue
                if self.try_hidden_single():
                    self.techniques_used.append("try_hidden_single")
                    progress = True
                    continue
            if max_level >= 2:
                if self.try_block_exclusion():
                    self.techniques_used.append("try_block_exclusion")
                    progress = True
                    continue
                if self.try_naked_pair():
                    self.techniques_used.append("try_naked_pair")
                    progress = True
                    continue
                if self.try_hidden_pair():
                    self.techniques_used.append("try_hidden_pair")
                    progress = True
                    continue
            if max_level >= 3:
                if self.try_naked_triplet():
                    self.techniques_used.append("try_naked_triplet")
                    progress = True
                    continue
                if self.try_hidden_triplet():
                    self.techniques_used.append("try_hidden_triplet")
                    progress = True
                    continue
                if self.try_x_wing():
                    self.techniques_used.append("try_x_wing")
                    progress = True
                    continue
                if self.try_swordfish():
                    self.techniques_used.append("try_swordfish")
                    progress = True
                    continue
            if max_level >= 4:
                if self.try_xy_wing():
                    self.techniques_used.append("try_xy_wing")
                    progress = True
                    continue
                if self.try_xyz_wing():
                    self.techniques_used.append("try_xyz_wing")
                    progress = True
                    continue
            if max_level >= 5:
                if self.try_unique_rectangle():
                    self.techniques_used.append("try_unique_rectangle")
                    progress = True
                    continue
                if self.try_naked_quad():
                    self.techniques_used.append("try_naked_quad")
                    progress = True
                    continue
                if self.try_hidden_quad():
                    self.techniques_used.append("try_hidden_quad")
                    progress = True
                    continue
                if self.try_jellyfish():
                    self.techniques_used.append("try_jellyfish")
                    progress = True
                    continue
                if self.try_bug():
                    self.techniques_used.append("try_bug")
                    progress = True
                    continue
            if not progress:
                self.stuck_count += 1
                break

    def _solve_quality_mode(self, max_level, max_iter):
        """质量模式：采集 steps、candidates_at_stuck、branch_count。优化：先找最低等级技巧，仅对同等级检测分支。"""
        for _ in range(max_iter):
            if all(self.grid[r][c] != 0 for r in range(9) for c in range(9)):
                return
            first_hint = None
            for level, name in _LOGIC_TECHNIQUES:
                if level > max_level:
                    break
                copy = self.clone()
                if getattr(copy, name)():
                    first_hint = (level, name)
                    break
            if first_hint is None:
                avg_cands = self._avg_candidates_at_empty()
                if avg_cands is not None:
                    self.candidates_at_stuck.append(avg_cands)
                self.stuck_count += 1
                break
            first_level = first_hint[0]
            same_level = [first_hint]
            for level, name in _LOGIC_TECHNIQUES:
                if level > first_level:
                    break
                if level == first_level and (level, name) != first_hint:
                    copy = self.clone()
                    if getattr(copy, name)():
                        same_level.append((level, name))
            if len(same_level) > 1:
                self.branch_count += 1
            applied = False
            for level, name in _LOGIC_TECHNIQUES:
                if level > max_level:
                    break
                if (level, name) in same_level and getattr(self, name)():
                    self.techniques_used.append(name)
                    applied = True
                    break
            if not applied:
                self.stuck_count += 1
                break


# =============================================================================
# 多维度加权综合评分（§2.1）
# =============================================================================


def compute_composite_score(se_base, steps, candidates_at_stuck, stuck_count, branch_count=0):
    """计算多维度加权综合评分。

    公式：综合分 = SE_base×0.65 + 高级技巧次数修正×0.15 + 路径唯一性×0.08
                 + 候选数修正×0.06 + 卡点修正×0.06
    各修正项控制在 [0, 1] 或 [0, 0.5]，使综合分与 SE_base 同量级。

    参数:
        se_base: 解题最高单步 SE 评分
        steps: 解题步骤列表 [{level, se_rating, is_placement}, ...]
        candidates_at_stuck: 每次卡点时的平均候选数列表
        stuck_count: 卡点次数
        branch_count: 同评分多技巧可选次数（默认 0）

    返回:
        含 composite_score、se_base、各修正项详情的字典
    """
    # 高级技巧使用次数：最高等级技巧被使用的次数
    max_level = max((s["level"] for s in steps), default=0)
    top_level_count = sum(1 for s in steps if s["level"] == max_level)
    adv_tech_mod = min(0.5, (top_level_count - 1) * 0.3) if top_level_count >= 2 else 0.0

    # 路径唯一性：唯一路径 +1；同评分多技巧可选每多 1 分支 -0.2，最低 0
    path_uniqueness = max(0.0, 1.0 - branch_count * 0.2)

    # 首次卡点前平均候选数：修正 = min(0.5, (avgCands - 2) × 0.1)
    avg_cands = candidates_at_stuck[0] if candidates_at_stuck else 2.0
    cand_mod = min(0.5, max(0.0, (avg_cands - 2) * 0.1))

    # 卡点数量：修正 = min(0.5, stuckCount × 0.1)
    stuck_mod = min(0.5, stuck_count * 0.1)

    composite = (
        se_base * 0.65
        + adv_tech_mod * 0.15
        + path_uniqueness * 0.08
        + cand_mod * 0.06
        + stuck_mod * 0.06
    )
    return {
        "composite_score": round(composite, 2),
        "se_base": se_base,
        "adv_tech_mod": round(adv_tech_mod, 3),
        "path_uniqueness": round(path_uniqueness, 3),
        "cand_mod": round(cand_mod, 3),
        "stuck_mod": round(stuck_mod, 3),
    }


def evaluate_difficulty(puzzle, fast=False):
    """评估题目逻辑难度，含多维度加权综合分。

    参数:
        puzzle: 9×9 题目盘面
        fast: 为 True 时跳过步骤采集与综合分计算，用于 create_puzzle 内部校验以加速

    返回:
        含 max_level_used、se_approx、requires_guess、pearl_rating、diamond_rating、
        stuck_count、techniques_used、composite_score（非 fast 时）等的字典
    """
    solver = LogicSolver(puzzle, record_steps_for_score=not fast)
    result = solver.solve(5)
    se_approx = LEVEL_TO_SE.get(solver.max_level_used, 6.0)
    out = {
        "max_level_used": solver.max_level_used,
        "se_approx": se_approx,
        "requires_guess": result["requires_guess"],
        "pearl_rating": result.get("pearl_rating", 0) or se_approx,
        "diamond_rating": result.get("diamond_rating", 0) or se_approx,
        "stuck_count": result.get("stuck_count", 0),
        "techniques_used": list(solver.techniques_used),
    }
    if not fast:
        comp = compute_composite_score(
            se_approx,
            solver.steps,
            solver.candidates_at_stuck,
            solver.stuck_count,
            solver.branch_count,
        )
        out["composite_score"] = comp["composite_score"]
        out["composite_detail"] = comp
    return out


def get_techniques_used(puzzle):
    """返回解题过程中实际使用过的技巧名集合。

    用于定向构造校验（§4.4）：检查是否使用了目标难度所需技巧。

    参数:
        puzzle: 9×9 题目盘面

    返回:
        技巧方法名集合，如 {"try_naked_single", "try_x_wing", ...}
    """
    solver = LogicSolver(puzzle, record_steps_for_score=False)
    solver.solve(5)
    return set(solver.techniques_used)


def anti_avoidance_check(puzzle, target_level):
    """反规避校验（§5.2）：确认目标等级技巧为解题必要条件。

    禁用 target_level 及以上技巧后求解，若仍能解完则存在低阶捷径，校验不通过。

    参数:
        puzzle: 9×9 题目盘面
        target_level: 目标技巧等级（1～5）

    返回:
        True 表示必须用到目标等级技巧，False 表示存在低阶捷径
    """
    if target_level <= 1:
        return True
    solver = LogicSolver(puzzle, record_steps_for_score=False)
    result = solver.solve(target_level - 1)
    return not result["solved"]


def count_hints(puzzle):
    """统计题目中的提示数（非零格子数）。

    参数:
        puzzle: 9×9 盘面

    返回:
        提示数数量 (17～81)
    """
    return sum(1 for r in range(9) for c in range(9) if puzzle[r][c] != 0)


def check_distribution_constraints(puzzle):
    """分布约束校验（§4.3.3）。

    校验项：每行/列/宫最少提示数≥1、空宫数量≤5、连续空宫≤2、提示数 17～40。

    参数:
        puzzle: 9×9 题目盘面

    返回:
        True 表示满足所有分布约束，False 表示不满足
    """
    hints = count_hints(puzzle)
    if hints < 17 or hints > 40:
        return False
    row_hints = [sum(1 for c in range(9) if puzzle[r][c] != 0) for r in range(9)]
    col_hints = [sum(1 for r in range(9) if puzzle[r][c] != 0) for c in range(9)]
    box_hints = [0] * 9
    for r in range(9):
        for c in range(9):
            if puzzle[r][c] != 0:
                box_hints[get_box(r, c)] += 1
    if any(h == 0 for h in row_hints) or any(h == 0 for h in col_hints):
        return False
    if any(h == 0 for h in box_hints):
        return False  # 每宫至少 1 提示
    # 连续空宫：3x3 宫格，行方向 (0,1,2)(3,4,5)(6,7,8)，列方向 (0,3,6)(1,4,7)(2,5,8)
    for i in range(3):
        row = [box_hints[i * 3 + j] for j in range(3)]
        if row.count(0) >= 3:
            return False
    for j in range(3):
        col = [box_hints[i * 3 + j] for i in range(3)]
        if col.count(0) >= 3:
            return False
    return True


# ---------------------------------------------------------------------------
# 定向构造目标技巧（§4.4）
# ---------------------------------------------------------------------------
# 中/困难级题目需使用对应集合中的至少一种技巧，简单级无此要求。
TARGET_TECHNIQUES = {
    "simple": set(),  # 简单级无需特定技巧
    "medium": {
        "try_x_wing",
        "try_swordfish",
        "try_naked_triplet",
        "try_hidden_triplet",
    },
    "hard": {
        "try_xy_wing",
        "try_xyz_wing",
        "try_unique_rectangle",
        "try_naked_quad",
        "try_hidden_quad",
        "try_jellyfish",
        "try_bug",
    },
}


# =============================================================================
# 定向构造与挖洞策略（§4.3、§4.4）
# =============================================================================


def _find_ur_candidates_in_solution(solution):
    """在终盘中检测 UR（唯一矩形）候选结构（§4.4）。
    四格构成矩形且恰在 2 宫 2 行 2 列，四格取值来自同一 2 元集 {a,b}。
    返回 [(frozenset({(r,c),...}), (a,b)), ...]，挖洞时优先挖这些格。
    """
    result = []
    for r1 in range(9):
        for r2 in range(r1 + 1, 9):
            for c1 in range(9):
                for c2 in range(c1 + 1, 9):
                    b1, b2 = get_box(r1, c1), get_box(r2, c2)
                    if b1 == b2:
                        continue
                    cells = [(r1, c1), (r1, c2), (r2, c1), (r2, c2)]
                    vals = [solution[r][c] for r, c in cells]
                    distinct = set(vals)
                    if len(distinct) == 2:
                        result.append((frozenset(cells), tuple(sorted(distinct))))
    return result


def _find_xy_wing_candidates_in_solution(_solution):
    """
    在终盘中检测 XY-Wing 候选结构 (§4.4)。
    找 3 格 (pivot, pincer1, pincer2)：pivot 与两 pincer 各共享一行/列/宫。
    返回 [(pivot, pincer1, pincer2), ...]，挖洞时优先挖这些格。
    优化：仅遍历与 pivot 可见的格（约 20 格），将 O(81³) 降为 O(81×20²)。
    """
    result = []
    for pr in range(9):
        for pc in range(9):
            pivot = (pr, pc)
            visible = _cells_visible_from(pr, pc)
            for i, p1 in enumerate(visible):
                for p2 in visible[i + 1 :]:
                    result.append((pivot, p1, p2))
                    if len(result) >= 60:
                        return result
    return result


def _cells_see_each_other(c1, c2):
    """两格是否同行/列/宫"""
    r1, c1 = c1
    r2, c2 = c2
    if r1 == r2 or c1 == c2:
        return True
    if (r1 // 3, c1 // 3) == (r2 // 3, c2 // 3):
        return True
    return False


def _cells_visible_from(r, c):
    """返回与 (r,c) 同行/列/宫的所有格（不含自身），最多 20 格。"""
    return _CELLS_VISIBLE_FROM[r][c]


def _init_cells_visible_from():
    """预计算每格可见格列表，用于 XY-Wing 定向构造。"""
    result = []
    for r in range(9):
        row = []
        for c in range(9):
            seen = set()
            for i in range(9):
                if i != c:
                    seen.add((r, i))
                if i != r:
                    seen.add((i, c))
            br, bc = (r // 3) * 3, (c // 3) * 3
            for i in range(3):
                for j in range(3):
                    seen.add((br + i, bc + j))
            seen.discard((r, c))
            row.append(tuple(seen))
        result.append(row)
    return result


_CELLS_VISIBLE_FROM = _init_cells_visible_from()


def _get_structure_dig_priority(solution, target_level):
    """
    返回 {(r,c): priority}，priority 越高越应优先挖（用于构造高阶结构）。
    target_level>=4 时检测 UR 与 XY-Wing 候选。
    """
    if target_level < 4:
        return {}
    priority = {}
    for cells, _ in _find_ur_candidates_in_solution(solution):
        for cell in cells:
            priority[cell] = priority.get(cell, 0) + 3
    for pivot, p1, p2 in _find_xy_wing_candidates_in_solution(solution):
        for cell in (pivot, p1, p2):
            priority[cell] = priority.get(cell, 0) + 2
    return priority


def _reverse_simulation_priority(puzzle, target_level):
    """
    反向模拟 (§4.3.1)：对每个已填格暂时挖空，用仅限目标等级以下技巧的求解器尝试能否解出。
    若不能解出，说明该格需高阶技巧才能填回，优先挖（使题目必须经过目标等级技巧）。
    返回 {(r,c): priority}，priority 越高越优先挖。仅在部分挖空时才有意义。
    优化：已填格较多时采样检查，减少求解次数。
    """
    if target_level <= 1:
        return {}
    filled = [(r, c) for r in range(9) for c in range(9) if puzzle[r][c] != 0]
    if len(filled) > 78:
        return {}  # 空格太少时反向模拟无区分度（至少 3 空才有意义）
    max_check = 28  # 已填格>35 时仅检查 28 格，兼顾效率与区分度
    to_check = filled if len(filled) <= max_check else random.sample(filled, max_check)
    priority = {}
    for r, c in to_check:
        test = [row[:] for row in puzzle]
        test[r][c] = 0
        solver = LogicSolver(test, record_steps_for_score=False)
        result = solver.solve(target_level - 1)
        if not result["solved"]:
            priority[(r, c)] = 2  # 低阶无法解出，优先挖
        else:
            priority[(r, c)] = 1
    return priority


def _get_solver_placement_order(puzzle, max_level):
    """
    用指定等级求解并记录填格顺序。
    返回 (solved, placement_order)，placement_order = [(r,c,level), ...]
    """
    solver = LogicSolver(puzzle, record_placements=True)
    result = solver.solve(max_level)
    return result["solved"], solver.placement_order


def _adjust_puzzle_too_hard(puzzle, solution, target_level, max_level):
    """
    动态调整 (§5.4)：难度过高时，回填能打开低阶路径的格。
    尝试：选空位 A 填回、选提示格 B 挖掉，保持提示数不变，使难度降低。
    """
    if max_level <= 1:
        return None
    empty_cells = [(r, c) for r in range(9) for c in range(9) if puzzle[r][c] == 0]
    filled_cells = [(r, c) for r in range(9) for c in range(9) if puzzle[r][c] != 0]
    if not empty_cells or not filled_cells:
        return None

    # 找「填回后能让 target_level-1 解出」的空格
    key_fill_candidates = []
    for r, c in empty_cells[:20]:  # 限制尝试数量
        test = [row[:] for row in puzzle]
        test[r][c] = solution[r][c]
        solver = LogicSolver(test)
        if solver.solve(target_level - 1)["solved"]:
            key_fill_candidates.append((r, c))

    random.shuffle(filled_cells)
    for r_fill, c_fill in key_fill_candidates[:5]:
        for r_dig, c_dig in filled_cells[:30]:
            if (r_fill, c_fill) == (r_dig, c_dig):
                continue
            test = [row[:] for row in puzzle]
            test[r_fill][c_fill] = solution[r_fill][c_fill]
            test[r_dig][c_dig] = 0
            if not verify_unique_solution(test):
                continue
            if not check_distribution_constraints(test):
                continue
            ev = evaluate_difficulty(test, fast=True)
            if ev["requires_guess"]:
                continue
            if ev["max_level_used"] <= max_level:
                return test
    return None


def _adjust_puzzle_too_easy(puzzle, solution, target_level):
    """
    动态调整 (§5.4)：难度过低时，换格挖。
    回填若干「低阶可填」的空格，挖掉若干「关键」提示格，使必须经过目标等级技巧。
    """
    if target_level <= 1:
        return None
    solved, placement_order = _get_solver_placement_order(puzzle, target_level - 1)
    if not solved or not placement_order:
        return None

    # 低阶可填 = 解题顺序中靠前填的空格（当前是空的）
    empty_in_puzzle = {(r, c) for r in range(9) for c in range(9) if puzzle[r][c] == 0}
    low_tier_fillable = [
        (r, c) for r, c, _ in placement_order if (r, c) in empty_in_puzzle
    ]
    # 关键格 = 挖掉后低阶无法解出的提示格
    rev_prio = _reverse_simulation_priority(puzzle, target_level)
    key_to_dig = [(r, c) for (r, c), p in rev_prio.items() if p == 2]
    if not low_tier_fillable or not key_to_dig:
        return None

    # 尝试互换：回填 K 个低阶可填格，挖掉 K 个关键格
    k = min(3, len(low_tier_fillable), len(key_to_dig))
    for _ in range(5):  # 多次尝试
        fill_set = set(random.sample(low_tier_fillable, min(k, len(low_tier_fillable))))
        dig_set = set(random.sample(key_to_dig, min(k, len(key_to_dig))))
        if fill_set & dig_set:
            continue
        test = [row[:] for row in puzzle]
        for r, c in fill_set:
            test[r][c] = solution[r][c]
        for r, c in dig_set:
            test[r][c] = 0
        if not verify_unique_solution(test):
            continue
        if not check_distribution_constraints(test):
            continue
        ev = evaluate_difficulty(test, fast=True)
        if ev["requires_guess"]:
            continue
        if ev["max_level_used"] >= target_level and anti_avoidance_check(
            test, target_level
        ):
            return test
    return None


def _puzzle_meets_difficulty(puzzle, difficulty):
    """检查题目是否满足某难度的所有要求（用于降级回收）"""
    cfg = DIFFICULTY_CONFIG[difficulty]
    h_min, h_max = cfg["min_hints"], cfg["max_hints"]
    se_min, se_max = cfg["se_min"], cfg["se_max"]
    min_level = cfg["min_level"]
    max_level = cfg.get("max_level", 5)

    hints = count_hints(puzzle)
    if hints < h_min or hints > h_max:
        return False
    if not verify_unique_solution(puzzle):
        return False
    ev = evaluate_difficulty(puzzle, fast=True)
    if ev["requires_guess"]:
        return False
    if not anti_avoidance_check(puzzle, min_level):
        return False
    if ev["max_level_used"] < min_level or ev["max_level_used"] > max_level:
        return False
    se_val = ev.get("se_approx", LEVEL_TO_SE.get(ev["max_level_used"], 3.0))
    if se_val < se_min or se_val > se_max:
        return False
    target = TARGET_TECHNIQUES.get(difficulty, set())
    if target:
        used = set(ev.get("techniques_used", []))
        if not used & target:
            return False
    if difficulty in ("medium", "hard") and ev.get("stuck_count", 0) > 5:
        return False
    return True


def _try_downgrade_recycle(puzzle, _solution, from_difficulty):
    """若题目不符合 from_difficulty，尝试降级回收到更低难度。返回符合的难度或 None"""
    order = ["hard", "medium", "simple"]
    idx = order.index(from_difficulty)
    for lower in order[idx + 1 :]:
        if _puzzle_meets_difficulty(puzzle, lower):
            return lower
    return None


def create_puzzle(solution, difficulty, retry_count=0):
    """难度定向挖洞（§4.3）：从终盘挖洞生成符合目标难度的题目。

    采用反向模拟、结构优先、分布约束、动态调整、反规避校验、降级回收等策略。

    参数:
        solution: 9×9 终盘
        difficulty: 目标难度 "simple" | "medium" | "hard"
        retry_count: 当前重试次数（内部递归用）

    返回:
        (puzzle, actual_difficulty) 成功时，actual 可能为降级难度；
        (None, None) 失败时
    """
    cfg = DIFFICULTY_CONFIG[difficulty]
    target_min = cfg["min_hints"]
    target_max = cfg["max_hints"]
    target_level = cfg["min_level"]
    # 提示数在目标区间内随机（质量优先）
    target_hints = random.randint(target_min, target_max)
    to_remove = 81 - target_hints
    max_retry = 18 if difficulty == "hard" else (20 if difficulty == "medium" else 15)

    puzzle = [row[:] for row in solution]
    cells = [(i, j) for i in range(9) for j in range(9)]
    row_count = [0] * 9
    col_count = [0] * 9
    box_count = [0] * 9

    struct_priority = _get_structure_dig_priority(solution, target_level)

    def score(r, c, rev_priority):
        max_r, max_c = max(row_count), max(col_count)
        max_b = max(box_count)
        b = get_box(r, c)
        dist = (max_r - row_count[r]) + (max_c - col_count[c]) + (max_b - box_count[b])
        prio = rev_priority.get((r, c), 1)
        struct = struct_priority.get((r, c), 0)
        return struct * 10000 + prio * 1000 + dist  # 结构格 > 反向模拟 > 分布

    random.shuffle(cells)
    removed = 0
    max_attempts = len(cells) * 3  # 质量优先，增加挖洞尝试
    attempts = 0
    rev_priority = {}
    rev_computed_at = -1  # 反向模拟已计算的挖洞数

    while removed < to_remove and attempts < max_attempts:
        attempts += 1
        # 挖洞达 3 格时即启用反向模拟，之后每 12 格更新（兼顾效率与质量）
        if removed >= 3 and (removed - rev_computed_at >= 12 or rev_computed_at < 0):
            rev_priority = _reverse_simulation_priority(puzzle, target_level)
            rev_computed_at = removed
        cells.sort(key=lambda p: -score(p[0], p[1], rev_priority))
        done = False
        for r, c in cells:
            if puzzle[r][c] == 0:
                continue
            backup = puzzle[r][c]
            puzzle[r][c] = 0
            if verify_unique_solution(puzzle):
                if (
                    row_count[r] >= 8
                    or col_count[c] >= 8
                    or box_count[get_box(r, c)] >= 8
                ):
                    puzzle[r][c] = backup
                    continue
                removed += 1
                row_count[r] += 1
                col_count[c] += 1
                box_count[get_box(r, c)] += 1
                done = True
                break
            puzzle[r][c] = backup
        if not done:
            break

    def _retry_or_downgrade():
        fallback = _try_downgrade_recycle(puzzle, solution, difficulty)
        if fallback:
            return (puzzle, fallback)
        if retry_count < max_retry:
            return create_puzzle(solution, difficulty, retry_count + 1)
        return (None, None)

    hints = count_hints(puzzle)
    if hints < target_min or hints > target_max:
        return _retry_or_downgrade()

    # 分布约束校验 (§4.3.3)
    if not check_distribution_constraints(puzzle):
        return _retry_or_downgrade()

    eval_result = evaluate_difficulty(puzzle, fast=True)
    if eval_result["requires_guess"]:
        # 需试数题目任何难度都不接受，不尝试降级
        if retry_count < max_retry:
            return create_puzzle(solution, difficulty, retry_count + 1)
        return (None, None)

    if not anti_avoidance_check(puzzle, target_level):
        # 反规避不通过：先尝试换格挖（§5.4 动态调整）
        if target_level > 1:
            adjusted = _adjust_puzzle_too_easy(puzzle, solution, target_level)
            if adjusted is not None:
                return (adjusted, difficulty)
        return _retry_or_downgrade()

    # 难度过高：尝试回填关键格降低难度（§5.4）
    max_level = cfg.get("max_level", 5)
    if eval_result["max_level_used"] > max_level and target_level > 1:
        adjusted = _adjust_puzzle_too_hard(puzzle, solution, target_level, max_level)
        if adjusted is not None:
            return (adjusted, difficulty)
        return _retry_or_downgrade()

    # 难度过低：尝试换格挖（§5.4）
    if eval_result["max_level_used"] < target_level and target_level > 1:
        adjusted = _adjust_puzzle_too_easy(puzzle, solution, target_level)
        if adjusted is not None:
            return (adjusted, difficulty)
        return _retry_or_downgrade()

    # 流畅度校验 (§5.6)：中高阶卡点数量不宜过多
    stuck = eval_result.get("stuck_count", 0)
    if difficulty in ("medium", "hard") and stuck > 5:
        return _retry_or_downgrade()

    # 定向构造校验 (§4.4)：中/困难级需使用目标技巧
    target = TARGET_TECHNIQUES.get(difficulty, set())
    if target:
        used = set(eval_result.get("techniques_used", []))
        if not used & target:
            return _retry_or_downgrade()

    return (puzzle, difficulty)


def puzzle_to_grid81(grid):
    """将 9×9 盘面转为 81 字符数字串（行优先，0 表示空格）。

    参数:
        grid: 9×9 二维列表

    返回:
        长度为 81 的字符串
    """
    return "".join(str(grid[r][c]) for r in range(9) for c in range(9))


def grid81_to_puzzle(s):
    """将 81 字符数字串转为 9×9 盘面。

    参数:
        s: 长度为 81 的字符串，0 或 . 表示空格

    返回:
        9×9 二维列表
    """
    return [[int(s[r * 9 + c]) for c in range(9)] for r in range(9)]


# =============================================================================
# 外部 SE 评分工具（§1.6 serate 命令行）
# =============================================================================


def find_serate():
    """查找 serate 可执行路径（SukakuExplainer.jar 或 SudokuExplainer.jar）。

    返回:
        ["java", "-cp", jar_path, "diuf.sudoku.test.serate"] 或 None
    """
    base = Path(__file__).parent
    for name in ["SukakuExplainer.jar", "SudokuExplainer.jar"]:
        p = base / name
        if p.exists():
            return ["java", "-cp", str(p), "diuf.sudoku.test.serate"]
    return None


def rate_with_serate(puzzle_str):
    """调用 serate 获取精确 SE 评分。

    参数:
        puzzle_str: 81 字符题目串

    返回:
        SE 评分浮点数，失败时返回 None
    """
    serate = find_serate()
    if not serate:
        return None
    try:
        result = subprocess.run(
            serate + ["--format=%r", puzzle_str],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        if result.returncode == 0 and result.stdout and result.stdout.strip():
            return float(result.stdout.strip().split("/")[0])
    except (subprocess.TimeoutExpired, ValueError, FileNotFoundError, OSError):
        pass
    return None


def compute_target_composite_center(se_min, se_max):
    """计算目标难度对应的综合分中心值（用于质量排序与择优）。

    参数:
        se_min, se_max: 目标 SE 区间

    返回:
        综合分中心近似值
    """
    se_center = (se_min + se_max) / 2
    return 0.65 * se_center + 0.2  # 基准修正项约 0.2


def generate_one(difficulty, use_serate=True, progress_callback=None):
    """生成一道符合目标难度的题目。

    质量优先：多候选时取综合分最接近目标中心者；降级回收的题目直接返回。

    参数:
        difficulty: 目标难度 "simple" | "medium" | "hard"
        use_serate: 是否调用 serate 获取精确 SE 评分
        progress_callback: 进度回调 (attempt, max_attempts, pool_size)

    返回:
        (item, actual_difficulty)：item 含 puzzle、solution、se_rating 等；
        actual 可能为目标难度或降级难度；失败时 (None, None)
    """
    cfg = DIFFICULTY_CONFIG[difficulty]
    target_min = cfg["se_min"]
    target_max = cfg["se_max"]
    target_composite_center = compute_target_composite_center(target_min, target_max)
    max_attempts = {"simple": 60, "medium": 90, "hard": 100}.get(difficulty, 80)
    quality_pool_size = 5  # 最多保留 5 个候选，择优返回

    pool = []
    for attempt in range(max_attempts):
        if progress_callback:
            progress_callback(attempt + 1, max_attempts, len(pool))
        solution = generate_solution()
        puzzle, actual = create_puzzle(solution, difficulty)
        if puzzle is None:
            continue

        p81 = puzzle_to_grid81(puzzle)
        se = rate_with_serate(p81) if use_serate else None

        eval_result = evaluate_difficulty(puzzle)
        se_val = se if se is not None else eval_result["se_approx"]
        actual_cfg = DIFFICULTY_CONFIG[actual]
        actual_min, actual_max = actual_cfg["se_min"], actual_cfg["se_max"]

        # 降级回收：create_puzzle 已校验，直接构建并返回
        if actual != difficulty:
            if actual_min <= se_val <= actual_max:
                composite = eval_result.get("composite_score", se_val)
                item = {
                    "puzzle": puzzle,
                    "solution": solution,
                    "se_rating": se_val,
                    "hints": count_hints(puzzle),
                    "difficulty": actual,
                    "pearl_rating": eval_result.get("pearl_rating"),
                    "diamond_rating": eval_result.get("diamond_rating"),
                    "composite_score": composite,
                    "composite_detail": eval_result.get("composite_detail"),
                    "techniques_used": eval_result.get("techniques_used", []),
                }
                return (item, actual)
            continue  # serate 与 se_approx 偏差大时跳过

        if target_min <= se_val <= target_max:
            composite = eval_result.get("composite_score", se_val)
            dist = abs(composite - target_composite_center)
            item = {
                "puzzle": puzzle,
                "solution": solution,
                "se_rating": se_val,
                "hints": count_hints(puzzle),
                "difficulty": difficulty,
                "pearl_rating": eval_result.get("pearl_rating"),
                "diamond_rating": eval_result.get("diamond_rating"),
                "composite_score": composite,
                "composite_detail": eval_result.get("composite_detail"),
                "techniques_used": eval_result.get("techniques_used", []),
            }
            struct_bonus = len(set(eval_result.get("techniques_used", [])) & TARGET_TECHNIQUES.get(difficulty, set()))
            pool.append((dist - struct_bonus * 0.1, item))
            pool.sort(key=lambda x: x[0])
            pool = pool[:quality_pool_size]
            if len(pool) >= 3:
                if pool[0][0] < 0.15:
                    return (pool[0][1], difficulty)
    return (pool[0][1], difficulty) if pool else (None, None)


def generate_batch(difficulty, count=10, verbose=False, progress_callback=None, on_puzzle_callback=None):
    """批量生成指定难度的题目。

    参数:
        difficulty: 目标难度
        count: 目标数量（仅统计符合目标难度的题目）
        verbose: 是否打印每题结果
        progress_callback: 进度回调
        on_puzzle_callback: 每生成一道合格题即调用 (actual_level, puzzle_item)，
            降级回收的题目会传入实际难度

    返回:
        符合目标难度的题目列表（不含降级回收题，但降级题会通过 on_puzzle_callback 传出）
    """
    results = []
    use_serate = find_serate() is not None
    max_tries = count * 15  # 中高难度需更多尝试

    def _inner_progress(inner_attempt, inner_max, pool_size):
        if progress_callback:
            progress_callback(
                len(results), count, i + 1, max_tries,
                inner_attempt, inner_max, pool_size,
            )

    for i in range(max_tries):
        if len(results) >= count:
            break
        if progress_callback:
            progress_callback(len(results), count, i + 1, max_tries, 0, 60, 0)
        r, actual = generate_one(difficulty, use_serate, progress_callback=_inner_progress)
        if r:
            if actual == difficulty:
                results.append(r)
            if on_puzzle_callback:
                on_puzzle_callback(actual, r)
            if verbose:
                downgrade = f" [降级→{actual}]" if actual != difficulty else ""
                print(f"OK SE={r['se_rating']:.1f}{downgrade}")
        elif verbose:
            print("跳过")
    return results


def append_single_puzzle(level, puzzle_item, out_dir, append=True):
    """将单道题目立即写入输出目录。

    参数:
        level: 难度等级 "simple" | "medium" | "hard"
        puzzle_item: 题目项（含 puzzle、solution、se_rating、hints 等）
        out_dir: 输出目录路径
        append: True 追加到已有文件，False 覆盖该等级原有题目
    """
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    cfg = DIFFICULTY_CONFIG[level]

    item = {
        "puzzle": puzzle_item["puzzle"],
        "solution": puzzle_item["solution"],
        "se_rating": puzzle_item["se_rating"],
        "hints": puzzle_item["hints"],
        **({"composite_score": puzzle_item["composite_score"]} if "composite_score" in puzzle_item else {}),
    }

    fn = out_dir / f"puzzles_{level}.json"
    existing = []
    if append and fn.exists():
        try:
            with open(fn, "r", encoding="utf-8") as f:
                old = json.load(f)
                existing = old.get("puzzles", [])
        except (json.JSONDecodeError, KeyError):
            pass

    new_items = existing + [item]
    data = {
        "difficulty": level,
        "name": cfg["name"],
        "se_range": [cfg["se_min"], cfg["se_max"]],
        "puzzles": new_items,
    }
    with open(fn, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    fn_txt = out_dir / f"puzzles_{level}.txt"
    with open(fn_txt, "a" if append and fn_txt.exists() else "w", encoding="utf-8") as f:
        if append and fn_txt.exists():
            f.write("\n")
        f.write(puzzle_to_grid81(puzzle_item["puzzle"]) + "\n")

    # 更新 puzzles_all.json
    all_data = {}
    for lvl in ["simple", "medium", "hard"]:
        fp = out_dir / f"puzzles_{lvl}.json"
        if fp.exists():
            try:
                with open(fp, "r", encoding="utf-8") as f:
                    all_data[lvl] = json.load(f)
            except (json.JSONDecodeError, KeyError):
                pass
    if all_data:
        with open(out_dir / "puzzles_all.json", "w", encoding="utf-8") as f:
            json.dump(all_data, f, ensure_ascii=False, indent=2)


def clear_level_files(level, out_dir):
    """清空某等级的 JSON 与 TXT 输出文件。

    参数:
        level: 难度等级
        out_dir: 输出目录路径
    """
    out_dir = Path(out_dir)
    for ext in ("json", "txt"):
        fn = out_dir / f"puzzles_{level}.{ext}"
        if fn.exists():
            fn.unlink()


def save_puzzles(puzzles_by_level, out_dir, append=True):
    """将按难度分组的题目批量保存到 JSON 与 TXT 文件。

    参数:
        puzzles_by_level: {level: [puzzle_item, ...]} 字典
        out_dir: 输出目录路径
        append: True 追加新题，False 覆盖

    返回:
        输出目录 Path 对象
    """
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    all_data = {}
    for level, puzzles in puzzles_by_level.items():
        cfg = DIFFICULTY_CONFIG[level]
        new_items = [
            {
                "puzzle": p["puzzle"],
                "solution": p["solution"],
                "se_rating": p["se_rating"],
                "hints": p["hints"],
                **({"composite_score": p["composite_score"]} if "composite_score" in p else {}),
            }
            for p in puzzles
        ]

        fn = out_dir / f"puzzles_{level}.json"
        if append and fn.exists():
            try:
                with open(fn, "r", encoding="utf-8") as f:
                    old = json.load(f)
                existing = old.get("puzzles", [])
                new_items = existing + new_items
            except (json.JSONDecodeError, KeyError):
                pass

        data = {
            "difficulty": level,
            "name": cfg["name"],
            "se_range": [cfg["se_min"], cfg["se_max"]],
            "puzzles": new_items,
        }
        all_data[level] = data
        with open(fn, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)

        fn_txt = out_dir / f"puzzles_{level}.txt"
        mode = "a" if append and fn_txt.exists() else "w"
        with open(fn_txt, mode, encoding="utf-8") as f:
            if mode == "a":
                f.write("\n")
            for p in puzzles:
                f.write(puzzle_to_grid81(p["puzzle"]) + "\n")

    fn_all = out_dir / "puzzles_all.json"
    with open(fn_all, "w", encoding="utf-8") as f:
        json.dump(all_data, f, ensure_ascii=False, indent=2)

    return out_dir


def main():
    """主入口：按难度批量生成题目并保存。"""
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    flags = [a for a in sys.argv[1:] if a.startswith("--")]
    per_level = int(args[0]) if args else 10
    overwrite = "--overwrite" in flags or "-o" in flags
    out_dir = Path(__file__).parent / "output"

    print("数独难度可控出题器")
    print("(高难度优先生成，不符合的题自动降级回收到中等/简单)")
    print("(每级约需 1–2 分钟，请耐心等待)")
    print("=" * 50)
    serate = find_serate()
    if serate:
        print("使用 SudokuExplainer serate 进行 SE 精确评分")
    else:
        print("未检测到 SukakuExplainer.jar，使用内置近似评分")
        print("建议将 SukakuExplainer.jar 放入 generator 目录以获得精确 SE 评分")
    print()

    puzzles_by_level = {}
    if overwrite:
        for lvl in ["simple", "medium", "hard"]:
            clear_level_files(lvl, out_dir)
    for level in ["hard", "medium", "simple"]:  # 高难度优先，降级回收的题可补充低难度
        cfg = DIFFICULTY_CONFIG[level]
        print(f"生成 {cfg['name']} 题目 (SE {cfg['se_min']}~{cfg['se_max']}) x {per_level}...")

        def _progress(done, total, attempt, max_tries, inner_a, inner_max, pool=0):
            bar_w = 20
            pct = total and (done / total)
            filled = int(bar_w * pct) if total else 0
            progress_bar = "=" * filled + "-" * (bar_w - filled)
            inner = f" | 单题 {inner_a}/{inner_max}" if inner_max else ""
            pool_str = f" 候选{pool}" if pool else ""
            msg = f"  [{progress_bar}] {done}/{total}{pool_str}{inner} (总尝试 {attempt}/{max_tries})"
            print(f"\r{msg}", end="", flush=True)

        def _on_puzzle(lvl, p):
            # overwrite 时已清空该等级，此处始终追加（新建或追加到当前批次）
            append_single_puzzle(lvl, p, out_dir, append=True)

        puzzles = generate_batch(
            level, per_level, verbose=False,
            progress_callback=_progress,
            on_puzzle_callback=_on_puzzle,
        )
        print()  # 换行
        puzzles_by_level[level] = puzzles
        print(f"  完成 {len(puzzles)} 题", flush=True)
        if puzzles:
            for i, p in enumerate(puzzles[:3]):
                comp = p.get("composite_score", "")
                comp_str = f" 综合={comp:.2f}" if isinstance(comp, (int, float)) else ""
                print(f"    #{i+1}: SE={p['se_rating']:.1f} 提示={p['hints']}{comp_str}")

    print()
    print(f"已保存到: {out_dir.absolute()}" + (" (追加，每道合格题即时写入)" if not overwrite else " (覆盖，每道合格题即时写入)"))
    print("  - puzzles_simple.json / .txt")
    print("  - puzzles_medium.json / .txt")
    print("  - puzzles_hard.json / .txt")
    print("  - puzzles_all.json")


if __name__ == "__main__":
    main()
