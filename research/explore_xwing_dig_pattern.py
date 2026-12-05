#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
调研：X-Wing 正确挖洞模式

文档指出：挖掉 (r1,c1),(r1,c2),(r2,c1),(r2,c2) 中**部分格**，使候选数呈现 X-Wing 形态。
四格中两格有 d（解），两格无 d。正确策略：**挖掉无 d 的两格**，使它们变为空格且 d 成为候选，
从而形成「两行两列中 d 仅出现在四格」的 X-Wing 候选形态。

本脚本对比：
1. 保留四格不挖（基线）
2. 挖掉无 d 的两格，优先保留有 d 的两格
3. 挖掉有 d 的两格（错误做法，作对照）
"""

import random
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "generator"))
from sudoku_generator import (
    generate_solution,
    verify_unique_solution,
    evaluate_difficulty,
    count_hints,
    get_box,
)
# 复用 X-Wing 检测逻辑
def find_xwing_candidates_in_solution(solution):
    result = []
    for d in range(1, 10):
        row_pos = {r: c for r in range(9) for c in range(9) if solution[r][c] == d}
        for r1 in range(9):
            for r2 in range(r1 + 1, 9):
                c1, c2 = row_pos[r1], row_pos[r2]
                if c1 == c2:
                    continue
                if c1 > c2:
                    c1, c2 = c2, c1
                if solution[r1][c1] == d and solution[r2][c2] == d:
                    result.append((d, r1, r2, c1, c2))
                elif solution[r1][c2] == d and solution[r2][c1] == d:
                    result.append((d, r1, r2, c2, c1))
    return result


def dig_xwing_strategy_a(solution, xwing, target_hints):
    """策略A：保留四格不挖（基线）。"""
    d, r1, r2, c1, c2 = xwing
    protected = {(r1, c1), (r1, c2), (r2, c1), (r2, c2)}
    return _dig_avoiding(solution, protected, target_hints)


def dig_xwing_strategy_b(solution, xwing, target_hints):
    """策略B：挖掉无 d 的两格。四格中 (r1,c1)=d, (r2,c2)=d，挖 (r1,c2),(r2,c1)。"""
    d, r1, r2, c1, c2 = xwing
    # 确定哪两格有 d
    cells_with_d = [(r, c) for r in (r1, r2) for c in (c1, c2) if solution[r][c] == d]
    cells_without_d = [(r, c) for r in (r1, r2) for c in (c1, c2) if solution[r][c] != d]
    # 优先挖无 d 的格（必须挖），其余正常挖
    must_dig = set(cells_without_d)
    return _dig_prefer(solution, must_dig, target_hints)


def dig_xwing_strategy_c(solution, xwing, target_hints):
    """策略C：挖掉有 d 的两格（错误对照）。"""
    d, r1, r2, c1, c2 = xwing
    cells_with_d = [(r, c) for r in (r1, r2) for c in (c1, c2) if solution[r][c] == d]
    must_dig = set(cells_with_d)
    return _dig_prefer(solution, must_dig, target_hints)


def _dig_avoiding(solution, protected, target_hints):
    """挖洞时避开 protected 中的格。"""
    puzzle = [row[:] for row in solution]
    to_remove = 81 - target_hints
    cells = [(r, c) for r in range(9) for c in range(9) if (r, c) not in protected]
    random.shuffle(cells)
    row_count, col_count, box_count = [0] * 9, [0] * 9, [0] * 9
    removed = 0
    for r, c in cells:
        if removed >= to_remove:
            break
        if puzzle[r][c] == 0:
            continue
        if row_count[r] >= 8 or col_count[c] >= 8 or box_count[get_box(r, c)] >= 8:
            continue
        backup = puzzle[r][c]
        puzzle[r][c] = 0
        if verify_unique_solution(puzzle):
            removed += 1
            row_count[r] += 1
            col_count[c] += 1
            box_count[get_box(r, c)] += 1
        else:
            puzzle[r][c] = backup
    return puzzle


def _dig_prefer(solution, must_dig, target_hints):
    """挖洞时优先挖 must_dig 中的格（若可挖），其余正常挖。"""
    puzzle = [row[:] for row in solution]
    to_remove = 81 - target_hints
    row_count, col_count, box_count = [0] * 9, [0] * 9, [0] * 9
    removed = 0
    # 先尝试挖 must_dig
    for r, c in must_dig:
        if removed >= to_remove:
            break
        if puzzle[r][c] == 0:
            continue
        if row_count[r] >= 8 or col_count[c] >= 8 or box_count[get_box(r, c)] >= 8:
            continue
        backup = puzzle[r][c]
        puzzle[r][c] = 0
        if verify_unique_solution(puzzle):
            removed += 1
            row_count[r] += 1
            col_count[c] += 1
            box_count[get_box(r, c)] += 1
        else:
            puzzle[r][c] = backup
    # 再随机挖其余
    cells = [(r, c) for r in range(9) for c in range(9)]
    random.shuffle(cells)
    for r, c in cells:
        if removed >= to_remove:
            break
        if puzzle[r][c] == 0:
            continue
        if row_count[r] >= 8 or col_count[c] >= 8 or box_count[get_box(r, c)] >= 8:
            continue
        backup = puzzle[r][c]
        puzzle[r][c] = 0
        if verify_unique_solution(puzzle):
            removed += 1
            row_count[r] += 1
            col_count[c] += 1
            box_count[get_box(r, c)] += 1
        else:
            puzzle[r][c] = backup
    return puzzle


def run_comparison(n_trials=40, target_hints=28):
    """对比三种挖洞策略的 X-Wing 命中率。"""
    print("\n=== X-Wing 挖洞模式对比 ===")
    print("A: 保留四格  B: 挖无d两格  C: 挖有d两格(对照)\n")
    results = {"A": 0, "B": 0, "C": 0}
    trials_done = {k: 0 for k in results}

    for _ in range(n_trials):
        sol = generate_solution()
        xwings = find_xwing_candidates_in_solution(sol)
        if not xwings:
            continue
        xwing = xwings[0]
        for name, fn in [
            ("A", lambda: dig_xwing_strategy_a(sol, xwing, target_hints)),
            ("B", lambda: dig_xwing_strategy_b(sol, xwing, target_hints)),
            ("C", lambda: dig_xwing_strategy_c(sol, xwing, target_hints)),
        ]:
            puzzle = fn()
            ev = evaluate_difficulty(puzzle, fast=True)
            if "try_x_wing" in ev.get("techniques_used", []):
                results[name] += 1
            trials_done[name] += 1

    print("  X-Wing 技巧命中次数 / 有效试验数:")
    for name in "ABC":
        n = trials_done[name]
        h = results[name]
        pct = 100 * h / n if n else 0
        print(f"    策略{name}: {h}/{n} = {pct:.1f}%")
    print("\n  结论: 策略B(挖无d两格)应更易呈现X-Wing候选形态")


def main():
    print("数独出题器 - X-Wing 挖洞模式调研")
    print("=" * 50)
    run_comparison(n_trials=50, target_hints=28)
    print("\n" + "=" * 50)


if __name__ == "__main__":
    main()
