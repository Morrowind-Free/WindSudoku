#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
调研：LogicSolver 各技巧耗时剖析

使用 cProfile 对 evaluate_difficulty 进行性能剖析，识别：
1. 哪些技巧方法调用最频繁
2. 哪些函数占用 CPU 时间最多
3. 优化方向建议
"""

import cProfile
import io
import pstats
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "generator"))
from sudoku_generator import (
    generate_solution,
    evaluate_difficulty,
    verify_unique_solution,
)


def _simple_dig(solution, target_hints=28):
    """简单随机挖洞生成测试题。"""
    import random
    puzzle = [row[:] for row in solution]
    to_remove = 81 - target_hints
    cells = [(r, c) for r in range(9) for c in range(9)]
    random.shuffle(cells)
    row_count, col_count, box_count = [0] * 9, [0] * 9, [0] * 9

    def box(r, c):
        return (r // 3) * 3 + (c // 3)

    removed = 0
    for r, c in cells:
        if removed >= to_remove:
            break
        if puzzle[r][c] == 0:
            continue
        if row_count[r] >= 8 or col_count[c] >= 8 or box_count[box(r, c)] >= 8:
            continue
        backup = puzzle[r][c]
        puzzle[r][c] = 0
        if verify_unique_solution(puzzle):
            removed += 1
            row_count[r] += 1
            col_count[c] += 1
            box_count[box(r, c)] += 1
        else:
            puzzle[r][c] = backup
    return puzzle


def profile_evaluate(n_puzzles=20):
    """对 evaluate_difficulty 进行 cProfile 剖析。"""
    print("\n=== LogicSolver / evaluate_difficulty 性能剖析 ===")
    puzzles = []
    for _ in range(n_puzzles):
        sol = generate_solution()
        p = _simple_dig(sol, 28)
        puzzles.append(p)

    def run():
        for p in puzzles:
            evaluate_difficulty(p, fast=True)

    pr = cProfile.Profile()
    pr.enable()
    run()
    pr.disable()

    s = io.StringIO()
    ps = pstats.Stats(pr, stream=s)
    ps.strip_dirs()
    ps.sort_stats(pstats.SortKey.CUMULATIVE)
    print("\n--- 按累计耗时排序 (前 25) ---")
    ps.print_stats(25)
    print(s.getvalue())

    # 按技巧名筛选
    s2 = io.StringIO()
    ps2 = pstats.Stats(pr, stream=s2)
    ps2.strip_dirs()
    ps2.sort_stats(pstats.SortKey.CUMULATIVE)
    print("\n--- 含 try_ 的调用（技巧相关）---")
    ps2.print_callers("try_")
    print(s2.getvalue()[:2000])


def main():
    print("数独出题器 - LogicSolver 性能剖析")
    print("=" * 50)
    profile_evaluate(n_puzzles=15)
    print("\n" + "=" * 50)
    print("结论: 根据 profile 结果识别热点，考虑优化高频调用的技巧实现。")


if __name__ == "__main__":
    main()
