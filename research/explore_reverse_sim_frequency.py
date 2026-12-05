#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
调研：反向模拟更新频率对耗时与命中率的影响

create_puzzle 中反向模拟每 12 格更新一次。本脚本测试不同频率：
- 每 6 格更新（更频繁，质量可能更高，更慢）
- 每 12 格（当前默认）
- 每 20 格
- 每 24 格
- 仅挖洞阶段启用一次（removed>=20 时）
- 完全禁用（仅分布优先）

目标：找到耗时与命中率的最优平衡点。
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
    _reverse_simulation_priority,
    _get_structure_dig_priority,
    DIFFICULTY_CONFIG,
)


def dig_with_rev_freq(solution, target_hints, target_level, rev_interval):
    """
    按指定反向模拟更新间隔挖洞。
    rev_interval: 每 N 格更新一次；None 表示禁用；0 表示仅最后更新一次。
    """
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
        prio = rev_priority.get((r, c), 1) if rev_interval is not None else 1
        struct = struct_priority.get((r, c), 0)
        return struct * 10000 + prio * 1000 + dist

    cells = [(r, c) for r in range(9) for c in range(9)]
    random.shuffle(cells)
    removed = 0
    attempts = 0
    max_attempts = len(cells) * 3
    while removed < to_remove and attempts < max_attempts:
        attempts += 1
        do_rev = False
        if rev_interval is not None:
            if rev_interval == 0:  # 仅一次
                do_rev = removed >= 20 and rev_computed_at < 0
            else:
                do_rev = removed >= 3 and (removed - rev_computed_at >= rev_interval or rev_computed_at < 0)
        if do_rev:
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


def run_comparison(n_trials=8, target_hints=28):
    """对比不同反向模拟频率。"""
    target_level = 3
    configs = [
        ("每6格", 6),
        ("每12格(默认)", 12),
        ("每20格", 20),
        ("每24格", 24),
        ("仅一次(removed>=20)", 0),
        ("禁用", None),
    ]
    results = {name: {"time": [], "anti_ok": [], "level_ok": []} for name, _ in configs}

    print("\n=== 反向模拟更新频率对耗时与命中率的影响 ===")
    print(f"目标提示数 {target_hints}，难度等级 {target_level}，每配置 {n_trials} 次\n")

    for name, interval in configs:
        for i in range(n_trials):
            sol = generate_solution()
            t0 = time.perf_counter()
            puzzle = dig_with_rev_freq(sol, target_hints, target_level, interval)
            elapsed = time.perf_counter() - t0
            ev = evaluate_difficulty(puzzle, fast=True)
            anti_ok = anti_avoidance_check(puzzle, target_level)
            level_ok = ev["max_level_used"] >= target_level and not ev["requires_guess"]
            results[name]["time"].append(elapsed * 1000)
            results[name]["anti_ok"].append(anti_ok)
            results[name]["level_ok"].append(level_ok)
        avg_time = sum(results[name]["time"]) / n_trials
        anti_pct = sum(results[name]["anti_ok"]) / n_trials * 100
        level_pct = sum(results[name]["level_ok"]) / n_trials * 100
        print(f"  {name:20s}: 平均 {avg_time:6.0f} ms, 反规避 {anti_pct:5.1f}%, 难度达标 {level_pct:5.1f}%")

    print("\n--- 结论 ---")
    best = max(configs, key=lambda c: sum(results[c[0]]["level_ok"]) / n_trials)
    fastest_ok = min(
        [c for c in configs if sum(results[c[0]]["level_ok"]) / n_trials > 0.3],
        key=lambda c: sum(results[c[0]]["time"]) / n_trials,
        default=configs[0],
    )
    print(f"  难度达标最高: {best[0]}")
    if sum(results[fastest_ok[0]]["level_ok"]) > 0:
        print(f"  达标前提下最快: {fastest_ok[0]}")


def main():
    print("数独出题器 - 反向模拟频率调研")
    print("=" * 50)
    run_comparison(n_trials=8, target_hints=28)
    print("\n" + "=" * 50)


if __name__ == "__main__":
    main()
