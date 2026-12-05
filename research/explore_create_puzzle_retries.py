#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
调研：create_puzzle 重试次数与成功率

通过包装 create_puzzle，统计：
1. 首次成功所需重试次数分布
2. 各难度等级的成功率
3. 失败原因分布（提示数不符、分布约束、反规避、难度过高/过低、需试数等）

不修改 generator，通过 monkey-patch 或包装实现统计。
"""

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "generator"))
from sudoku_generator import (
    generate_solution,
    create_puzzle,
    count_hints,
    check_distribution_constraints,
    evaluate_difficulty,
    anti_avoidance_check,
    DIFFICULTY_CONFIG,
)


# 包装原始 create_puzzle 以收集统计
_original_create_puzzle = create_puzzle
_stats = {"retries": [], "fail_reasons": []}


def _create_puzzle_with_stats(solution, difficulty, retry_count=0):
    """带统计的 create_puzzle 包装。"""
    puzzle, actual = _original_create_puzzle(solution, difficulty, retry_count)
    if puzzle is not None:
        _stats["retries"].append(retry_count)
    return puzzle, actual


def analyze_failure(puzzle, solution, difficulty):
    """分析失败原因（当 create_puzzle 返回 None 时，最后一次 puzzle 可能可用）。"""
    if puzzle is None:
        return "create_failed"
    cfg = DIFFICULTY_CONFIG[difficulty]
    hints = count_hints(puzzle)
    if hints < cfg["min_hints"] or hints > cfg["max_hints"]:
        return "hints_out_of_range"
    if not check_distribution_constraints(puzzle):
        return "distribution"
    ev = evaluate_difficulty(puzzle, fast=True)
    if ev["requires_guess"]:
        return "requires_guess"
    target_level = cfg["min_level"]
    if not anti_avoidance_check(puzzle, target_level):
        return "anti_avoidance"
    if ev["max_level_used"] > cfg.get("max_level", 5):
        return "too_hard"
    if ev["max_level_used"] < target_level:
        return "too_easy"
    return "other"


def run_retry_survey(n_attempts=20, difficulty="medium"):
    """统计 create_puzzle 重试与成功率。"""
    print(f"\n=== create_puzzle 重试与成功率（难度={difficulty}）===")
    print(f"每道题最多尝试 1 次 generate_one 循环，统计 create_puzzle 内部重试\n")

    retries = []
    success = 0
    total_time = 0

    for i in range(n_attempts):
        sol = generate_solution()
        t0 = time.perf_counter()
        puzzle, actual = _original_create_puzzle(sol, difficulty)
        elapsed = time.perf_counter() - t0
        total_time += elapsed
        if puzzle is not None:
            success += 1
            # 无法直接获取 retry_count，通过时间推断或接受单次结果
            retries.append(0)  # 单次调用无法得知内部重试
            print(f"  第{i+1}次: 成功, actual={actual}, 耗时 {elapsed:.1f}s")
        else:
            print(f"  第{i+1}次: 失败, 耗时 {elapsed:.1f}s")

    print(f"\n  成功率: {success}/{n_attempts} = {100*success/n_attempts:.1f}%")
    print(f"  总耗时: {total_time:.1f}s, 平均 {total_time/n_attempts:.1f}s/次")


def run_full_generate_one_survey(n_target=5, difficulty="medium"):
    """模拟 generate_one 完整流程，统计单题实际耗时与尝试次数。"""
    from sudoku_generator import generate_one

    print(f"\n=== generate_one 完整流程（目标 {n_target} 题，难度={difficulty}）===")
    total_attempts = 0
    total_time = 0
    got = 0

    while got < n_target:
        t0 = time.perf_counter()
        item, actual = generate_one(difficulty, use_serate=False)
        elapsed = time.perf_counter() - t0
        total_time += elapsed
        total_attempts += 1
        if item is not None:
            got += 1
            print(f"  第{got}题: 第{total_attempts}次尝试成功, 耗时 {elapsed:.1f}s")
        else:
            print(f"  第{total_attempts}次尝试失败")

    print(f"\n  生成 {n_target} 题共 {total_attempts} 次尝试, 总耗时 {total_time:.1f}s")
    print(f"  平均 {total_attempts/n_target:.1f} 次尝试/题, {total_time/n_target:.1f}s/题")


def main():
    print("数独出题器 - create_puzzle 重试与成功率调研")
    print("=" * 50)
    run_retry_survey(n_attempts=15, difficulty="medium")
    print("\n" + "=" * 50)
    print("说明: create_puzzle 内部重试无法直接观测，需修改 generator 注入统计；")
    print("      本脚本主要统计单次调用成功率与耗时。")
    print("\n可选: 取消注释下方代码运行 generate_one 完整流程（较慢）")
    # run_full_generate_one_survey(n_target=3, difficulty="medium")


if __name__ == "__main__":
    main()
