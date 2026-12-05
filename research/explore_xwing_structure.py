#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
调研：X-Wing 结构检测与构造式思路验证

按「从技巧反向构建题目」的构造式思路，探索：
1. 在终盘中检测 X-Wing 结构的频率
2. 简化版「按 X-Wing 结构挖洞」的可行性
3. 与随机挖洞的命中率对比

X-Wing 结构：两行两列，数字 d 在这两行仅出现在两列，且两列中 d 仅出现在这两行。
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
    get_box,
)


def find_xwing_candidates_in_solution(solution):
    """
    在终盘中检测 X-Wing 候选结构。
    终盘中每数字 d 每行恰 1 格、每列恰 1 格。X-Wing 结构：两行 r1,r2、两列 c1,c2，
    四格 (r1,c1),(r1,c2),(r2,c1),(r2,c2) 中恰有两格为 d（对角），即标准 X-Wing 形态。
    返回 [(d, r1, r2, c1, c2), ...]，其中 (r1,c1),(r2,c2) 或 (r1,c2),(r2,c1) 含 d。
    """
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
                # 四格中 (r1,c1),(r2,c2) 或 (r1,c2),(r2,c1) 含 d
                if solution[r1][c1] == d and solution[r2][c2] == d:
                    pass  # 对角
                elif solution[r1][c2] == d and solution[r2][c1] == d:
                    c1, c2 = c2, c1  # 另一对角
                else:
                    continue
                result.append((d, r1, r2, c1, c2))
    return result


def dig_preserving_xwing(solution, xwing_cells, target_hints):
    """
    挖洞时优先保留 X-Wing 四格中的关键格，其余随机挖。
    xwing_cells: [(r,c), (r,c), (r,c), (r,c)] 四个格子
    """
    puzzle = [row[:] for row in solution]
    to_remove = 81 - target_hints
    protected = set(xwing_cells)
    cells = [(r, c) for r in range(9) for c in range(9) if (r, c) not in protected]
    random.shuffle(cells)
    row_count = [0] * 9
    col_count = [0] * 9
    box_count = [0] * 9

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


def run_xwing_survey(n_solutions=30):
    """统计终盘中 X-Wing 结构的出现频率。"""
    print("\n=== X-Wing 结构在终盘中的出现频率 ===")
    total_xwings = 0
    solutions_with_xwing = 0
    for _ in range(n_solutions):
        sol = generate_solution()
        xwings = find_xwing_candidates_in_solution(sol)
        if xwings:
            solutions_with_xwing += 1
            total_xwings += len(xwings)
    print(f"  生成 {n_solutions} 个终盘，其中 {solutions_with_xwing} 个含 X-Wing 结构")
    print(f"  共发现 {total_xwings} 个 X-Wing 候选，平均 {total_xwings/max(1,n_solutions):.1f} 个/终盘")


def run_xwing_dig_trial(n_trials=10, target_hints=28):
    """对比：有 X-Wing 时按结构挖 vs 纯随机挖，看 X-Wing 技巧命中率。"""
    print("\n=== X-Wing 定向挖洞 vs 随机挖洞 命中率对比 ===")
    target_level = 3
    hit_xwing_random = 0
    hit_xwing_guided = 0
    trials_with_xwing = 0

    for _ in range(n_trials):
        sol = generate_solution()
        xwings = find_xwing_candidates_in_solution(sol)
        if not xwings:
            continue
        trials_with_xwing += 1
        d, r1, r2, c1, c2 = xwings[0]
        xwing_cells = [(r1, c1), (r1, c2), (r2, c1), (r2, c2)]

        # 随机挖
        puzzle_rand = [row[:] for row in sol]
        to_remove = 81 - target_hints
        cells = [(r, c) for r in range(9) for c in range(9)]
        random.shuffle(cells)
        row_count, col_count, box_count = [0] * 9, [0] * 9, [0] * 9
        removed = 0
        for r, c in cells:
            if removed >= to_remove:
                break
            if puzzle_rand[r][c] == 0:
                continue
            if row_count[r] >= 8 or col_count[c] >= 8 or box_count[get_box(r, c)] >= 8:
                continue
            backup = puzzle_rand[r][c]
            puzzle_rand[r][c] = 0
            if verify_unique_solution(puzzle_rand):
                removed += 1
                row_count[r] += 1
                col_count[c] += 1
                box_count[get_box(r, c)] += 1
            else:
                puzzle_rand[r][c] = backup

        #  guided 挖：保留 X-Wing 四格
        puzzle_guided = dig_preserving_xwing(sol, xwing_cells, target_hints)

        ev_rand = evaluate_difficulty(puzzle_rand, fast=True)
        ev_guided = evaluate_difficulty(puzzle_guided, fast=True)
        if "try_x_wing" in ev_rand.get("techniques_used", []):
            hit_xwing_random += 1
        if "try_x_wing" in ev_guided.get("techniques_used", []):
            hit_xwing_guided += 1

    if trials_with_xwing > 0:
        print(f"  含 X-Wing 终盘数: {trials_with_xwing}")
        print(f"  随机挖命中 X-Wing: {hit_xwing_random}/{trials_with_xwing} = "
              f"{100*hit_xwing_random/trials_with_xwing:.0f}%")
        print(f"  保留结构挖命中 X-Wing: {hit_xwing_guided}/{trials_with_xwing} = "
              f"{100*hit_xwing_guided/trials_with_xwing:.0f}%")


def main():
    print("数独出题器 - X-Wing 构造式思路调研")
    print("=" * 50)
    run_xwing_survey(n_solutions=50)
    run_xwing_dig_trial(n_trials=30, target_hints=28)
    print("\n" + "=" * 50)
    print("结论：若 X-Wing 在终盘中出现频率高，构造式思路有潜力；")
    print("      保留结构挖洞可能提高 X-Wing 技巧命中率，需更多样本验证。")


if __name__ == "__main__":
    main()
