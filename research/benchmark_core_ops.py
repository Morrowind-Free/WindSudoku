#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
调研：核心操作耗时基准测试

测试 verify_unique_solution、evaluate_difficulty、anti_avoidance_check、
_reverse_simulation_priority 等环节的单次耗时与调用频率影响。
"""

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "generator"))
from sudoku_generator import (
    generate_solution,
    verify_unique_solution,
    evaluate_difficulty,
    anti_avoidance_check,
    count_hints,
    check_distribution_constraints,
    LogicSolver,
    DIFFICULTY_CONFIG,
)


def _simple_dig(solution, target_hints):
    """简单随机挖洞（仅分布约束，无反向模拟）。"""
    import random
    puzzle = [row[:] for row in solution]
    to_remove = 81 - target_hints
    cells = [(r, c) for r in range(9) for c in range(9)]
    random.shuffle(cells)
    row_count = [0] * 9
    col_count = [0] * 9
    box_count = [0] * 9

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


def benchmark_verify(n=50):
    """verify_unique_solution 单次耗时。"""
    print("\n=== verify_unique_solution 基准 ===")
    times = []
    for _ in range(n):
        sol = generate_solution()
        puzzle = _simple_dig(sol, 28)
        t0 = time.perf_counter()
        verify_unique_solution(puzzle)
        times.append(time.perf_counter() - t0)
    avg = sum(times) / len(times) * 1000
    print(f"  样本数: {n}, 平均: {avg:.2f} ms, 单题挖洞约 50 次 verify -> 约 {avg * 50:.0f} ms/题")


def benchmark_evaluate(n=30):
    """evaluate_difficulty 单次耗时。"""
    print("\n=== evaluate_difficulty 基准 ===")
    times = []
    for _ in range(n):
        sol = generate_solution()
        puzzle = _simple_dig(sol, 28)
        t0 = time.perf_counter()
        evaluate_difficulty(puzzle, fast=True)
        times.append(time.perf_counter() - t0)
    avg = sum(times) / len(times) * 1000
    print(f"  样本数: {n}, 平均: {avg:.2f} ms")


def benchmark_anti_avoidance(n=30):
    """anti_avoidance_check 单次耗时。"""
    print("\n=== anti_avoidance_check 基准 ===")
    times = []
    for _ in range(n):
        sol = generate_solution()
        puzzle = _simple_dig(sol, 28)
        t0 = time.perf_counter()
        anti_avoidance_check(puzzle, 3)
        times.append(time.perf_counter() - t0)
    avg = sum(times) / len(times) * 1000
    print(f"  样本数: {n}, 平均: {avg:.2f} ms (target_level=3)")


def benchmark_reverse_simulation(n=20):
    """反向模拟：需从 generator 导入内部函数。"""
    print("\n=== _reverse_simulation_priority 基准 ===")
    from sudoku_generator import _reverse_simulation_priority
    times = []
    for _ in range(n):
        sol = generate_solution()
        puzzle = _simple_dig(sol, 35)  # 约 46 已填格
        t0 = time.perf_counter()
        _reverse_simulation_priority(puzzle, 3)
        times.append(time.perf_counter() - t0)
    avg = sum(times) / len(times) * 1000
    filled = sum(1 for r in range(9) for c in range(9) if puzzle[r][c] != 0)
    print(f"  样本数: {n}, 平均: {avg:.2f} ms (约 {filled} 已填格，最多检查 28 格)")


def main():
    print("数独出题器 - 核心操作耗时调研")
    print("=" * 50)
    benchmark_verify()
    benchmark_evaluate()
    benchmark_anti_avoidance()
    benchmark_reverse_simulation()
    print("\n" + "=" * 50)
    print("结论：verify 每挖一格调用 1 次，是挖洞主循环的主要成本；")
    print("      reverse_simulation 每 12 格更新，单次约 28 次 LogicSolver.solve；")
    print("      evaluate + anti_avoidance 每题各 1 次，但 evaluate 含完整解题。")


if __name__ == "__main__":
    main()
