#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
调研：不同挖洞策略的速度与命中率对比

对比三种策略：
1. 纯随机挖洞（仅唯一解验证 + 分布约束）
2. 分布优先挖洞（按行/列/宫空格数排序）
3. 完整策略（反向模拟 + 结构优先 + 分布，即 create_puzzle 逻辑）

目标：量化反向模拟等优化带来的收益与成本。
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
    anti_avoidance_check,
    count_hints,
    check_distribution_constraints,
    get_box,
    DIFFICULTY_CONFIG,
    _reverse_simulation_priority,
    _get_structure_dig_priority,
)


def strategy_random(solution, target_hints):
    """策略1：纯随机挖洞。"""
    puzzle = [row[:] for row in solution]
    to_remove = 81 - target_hints
    cells = [(r, c) for r in range(9) for c in range(9)]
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


def strategy_distribution(solution, target_hints):
    """策略2：分布优先（空格少的行/列/宫优先挖）。"""
    puzzle = [row[:] for row in solution]
    to_remove = 81 - target_hints
    row_count, col_count, box_count = [0] * 9, [0] * 9, [0] * 9

    def score(r, c):
        max_r, max_c = max(row_count), max(col_count)
        max_b = max(box_count)
        b = get_box(r, c)
        return (max_r - row_count[r]) + (max_c - col_count[c]) + (max_b - box_count[b])

    cells = [(r, c) for r in range(9) for c in range(9)]
    removed = 0
    attempts = 0
    max_attempts = len(cells) * 2
    while removed < to_remove and attempts < max_attempts:
        attempts += 1
        cells.sort(key=lambda p: -score(p[0], p[1]))
        done = False
        for r, c in cells:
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
                done = True
                break
            puzzle[r][c] = backup
        if not done:
            break
    return puzzle


def strategy_full(solution, target_hints, target_level=3):
    """策略3：完整策略（反向模拟 + 结构优先 + 分布）。"""
    puzzle = [row[:] for row in solution]
    to_remove = 81 - target_hints
    row_count, col_count, box_count = [0] * 9, [0] * 9, [0] * 9
    struct_priority = _get_structure_dig_priority(solution, target_level)
    rev_priority = {}
    rev_computed_at = -1

    def score(r, c):
        max_r, max_c = max(row_count), max(col_count)
        max_b = max(box_count)
        b = get_box(r, c)
        dist = (max_r - row_count[r]) + (max_c - col_count[c]) + (max_b - box_count[b])
        prio = rev_priority.get((r, c), 1)
        struct = struct_priority.get((r, c), 0)
        return struct * 10000 + prio * 1000 + dist

    cells = [(r, c) for r in range(9) for c in range(9)]
    random.shuffle(cells)
    removed = 0
    attempts = 0
    max_attempts = len(cells) * 3
    while removed < to_remove and attempts < max_attempts:
        attempts += 1
        if removed >= 3 and (removed - rev_computed_at >= 12 or rev_computed_at < 0):
            rev_priority = _reverse_simulation_priority(puzzle, target_level)
            rev_computed_at = removed
        cells.sort(key=lambda p: -score(p[0], p[1]))
        done = False
        for r, c in cells:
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
                done = True
                break
            puzzle[r][c] = backup
        if not done:
            break
    return puzzle


def run_comparison(n_trials=5, target_hints=28):
    """运行三种策略的耗时与质量对比。"""
    print("\n=== 挖洞策略对比（目标提示数 %d）===" % target_hints)
    results = {"random": [], "distribution": [], "full": []}
    target_level = 3  # medium

    for i in range(n_trials):
        sol = generate_solution()
        for name, fn in [
            ("random", lambda: strategy_random(sol, target_hints)),
            ("distribution", lambda: strategy_distribution(sol, target_hints)),
            ("full", lambda: strategy_full(sol, target_hints, target_level)),
        ]:
            t0 = time.perf_counter()
            puzzle = fn()
            elapsed = time.perf_counter() - t0
            hints = count_hints(puzzle)
            ok_dist = check_distribution_constraints(puzzle)
            ev = evaluate_difficulty(puzzle, fast=True)
            anti_ok = anti_avoidance_check(puzzle, target_level)
            level_ok = ev["max_level_used"] >= target_level and not ev["requires_guess"]
            results[name].append({
                "time_ms": elapsed * 1000,
                "hints": hints,
                "dist_ok": ok_dist,
                "anti_ok": anti_ok,
                "level_ok": level_ok,
            })
            print(f"  [{name}] 第{i+1}次: {elapsed*1000:.0f} ms, hints={hints}, "
                  f"dist={ok_dist}, anti={anti_ok}, level_ok={level_ok}")

    print("\n--- 汇总 ---")
    for name in results:
        data = results[name]
        avg_time = sum(d["time_ms"] for d in data) / len(data)
        dist_ok = sum(1 for d in data if d["dist_ok"]) / len(data) * 100
        anti_ok = sum(1 for d in data if d["anti_ok"]) / len(data) * 100
        level_ok = sum(1 for d in data if d["level_ok"]) / len(data) * 100
        print(f"  {name}: 平均 {avg_time:.0f} ms, 分布通过 {dist_ok:.0f}%, "
              f"反规避通过 {anti_ok:.0f}%, 难度达标 {level_ok:.0f}%")


def main():
    print("数独出题器 - 挖洞策略速度与命中率调研")
    print("=" * 50)
    run_comparison(n_trials=5, target_hints=28)
    print("\n" + "=" * 50)
    print("结论：full 策略因反向模拟更慢，但理论上命中率更高；")
    print("      若 random/distribution 命中率尚可，可考虑简化以提速。")


if __name__ == "__main__":
    main()
