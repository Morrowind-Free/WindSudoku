#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
调研：完整出题流程耗时分解

模拟 generate_one 的单次尝试，分解各环节耗时：
- generate_solution
- create_puzzle（挖洞主循环）
- evaluate_difficulty
- anti_avoidance_check
- rate_with_serate（若可用）

用于定位瓶颈，指导优化方向。
"""

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "generator"))
from sudoku_generator import (
    generate_solution,
    create_puzzle,
    evaluate_difficulty,
    puzzle_to_grid81,
    rate_with_serate,
    DIFFICULTY_CONFIG,
)


def benchmark_single_attempt(difficulty="medium"):
    """单次 generate_one 尝试的耗时分解。"""
    cfg = DIFFICULTY_CONFIG[difficulty]
    timings = {}

    t0 = time.perf_counter()
    solution = generate_solution()
    timings["generate_solution"] = (time.perf_counter() - t0) * 1000

    t0 = time.perf_counter()
    puzzle, actual = create_puzzle(solution, difficulty)
    timings["create_puzzle"] = (time.perf_counter() - t0) * 1000

    if puzzle is None:
        return timings, None

    t0 = time.perf_counter()
    ev = evaluate_difficulty(puzzle)
    timings["evaluate_difficulty"] = (time.perf_counter() - t0) * 1000

    t0 = time.perf_counter()
    p81 = puzzle_to_grid81(puzzle)
    se = rate_with_serate(p81)
    timings["rate_with_serate"] = (time.perf_counter() - t0) * 1000

    return timings, {"puzzle": puzzle, "actual": actual, "se": se, "ev": ev}


def run_pipeline_benchmark(n_attempts=5, difficulty="medium"):
    """运行多次尝试，汇总各环节平均耗时。"""
    print(f"\n=== 完整出题流程耗时分解（难度={difficulty}，尝试{n_attempts}次）===")
    all_timings = []
    success_count = 0

    for i in range(n_attempts):
        timings, result = benchmark_single_attempt(difficulty)
        all_timings.append(timings)
        if result is not None:
            success_count += 1
            print(f"  第{i+1}次: 成功, actual={result['actual']}, "
                  f"create_puzzle={timings['create_puzzle']:.0f}ms")
        else:
            print(f"  第{i+1}次: 失败, create_puzzle={timings['create_puzzle']:.0f}ms")

    if not all_timings:
        return

    print("\n--- 各环节平均耗时 (ms) ---")
    keys = ["generate_solution", "create_puzzle", "evaluate_difficulty", "rate_with_serate"]
    for k in keys:
        vals = [t[k] for t in all_timings if k in t and t[k] is not None]
        if vals:
            avg = sum(vals) / len(vals)
            print(f"  {k}: {avg:.1f} ms")
    total_avg = sum(sum(t.get(k, 0) or 0 for k in keys) for t in all_timings) / len(all_timings)
    print(f"  单次尝试总耗时: ~{total_avg:.0f} ms")
    print(f"  成功率: {success_count}/{n_attempts} = {100*success_count/n_attempts:.0f}%")


def main():
    print("数独出题器 - 完整出题流程耗时调研")
    print("=" * 50)
    run_pipeline_benchmark(n_attempts=5, difficulty="medium")
    print("\n" + "=" * 50)
    print("结论：create_puzzle 通常为最大瓶颈；")
    print("      rate_with_serate 依赖 JAR，若未安装则跳过；")
    print("      generate_one 需多次尝试才成功，实际单题耗时 = 单次耗时 × 尝试次数。")


if __name__ == "__main__":
    main()
