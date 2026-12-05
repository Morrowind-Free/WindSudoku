#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
调研：XY-Wing 与 UR（唯一矩形）结构检测与构造探索

1. 统计终盘中 UR、XY-Wing 结构的出现频率
2. UR 构造：四格跨两宫，三格 {a,b} 双值、第四格多值含 a/b
3. XY-Wing 构造：pivot {X,Y}，两 pincer {X,Z}、{Y,Z}，共享 Z

复用 generator 的 _find_ur_candidates_in_solution、_find_xy_wing_candidates_in_solution。
"""

import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "generator"))
from sudoku_generator import (
    generate_solution,
    verify_unique_solution,
    evaluate_difficulty,
    count_hints,
    get_box,
    _find_ur_candidates_in_solution,
    _find_xy_wing_candidates_in_solution,
)


def run_ur_survey(n_solutions=50):
    """UR 结构在终盘中的出现频率。"""
    print("\n=== UR（唯一矩形）结构出现频率 ===")
    total = 0
    with_ur = 0
    for _ in range(n_solutions):
        sol = generate_solution()
        urs = _find_ur_candidates_in_solution(sol)
        if urs:
            with_ur += 1
            total += len(urs)
    print(f"  生成 {n_solutions} 个终盘，{with_ur} 个含 UR 结构")
    print(f"  共 {total} 个 UR 候选，平均 {total/max(1,n_solutions):.1f} 个/终盘")


def run_xywing_survey(n_solutions=50):
    """XY-Wing 几何结构在终盘中的出现频率。"""
    print("\n=== XY-Wing 几何结构出现频率 ===")
    # _find_xy_wing_candidates_in_solution 返回 (pivot, p1, p2) 的几何组合，上限 60
    total = 0
    for _ in range(n_solutions):
        sol = generate_solution()
        xys = _find_xy_wing_candidates_in_solution(sol)
        total += len(xys)
    print(f"  生成 {n_solutions} 个终盘，平均 {total/n_solutions:.1f} 个 XY-Wing 几何候选/终盘")
    print("  （注：仅为几何关系，未校验候选值是否符合 XY-Wing 条件）")


def dig_preserving_ur(solution, ur_cells, target_hints):
    """挖洞时保留 UR 四格。"""
    puzzle = [row[:] for row in solution]
    to_remove = 81 - target_hints
    protected = set(ur_cells)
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


def run_ur_dig_trial(n_trials=30, target_hints=25):
    """保留 UR 四格挖洞 vs 随机挖洞，UR 技巧命中率。"""
    print("\n=== UR 定向挖洞 vs 随机挖洞 命中率 ===")
    hit_ur_preserve = 0
    hit_ur_random = 0
    trials_with_ur = 0

    for _ in range(n_trials):
        sol = generate_solution()
        urs = _find_ur_candidates_in_solution(sol)
        if not urs:
            continue
        trials_with_ur += 1
        cells, _ = urs[0]
        ur_cells = list(cells)

        puzzle_preserve = dig_preserving_ur(sol, ur_cells, target_hints)
        puzzle_random = dig_preserving_ur(sol, set(), target_hints)  # 无保护=随机

        ev_p = evaluate_difficulty(puzzle_preserve, fast=True)
        ev_r = evaluate_difficulty(puzzle_random, fast=True)
        if "try_unique_rectangle" in ev_p.get("techniques_used", []):
            hit_ur_preserve += 1
        if "try_unique_rectangle" in ev_r.get("techniques_used", []):
            hit_ur_random += 1

    if trials_with_ur > 0:
        print(f"  含 UR 终盘数: {trials_with_ur}")
        print(f"  保留 UR 挖: {hit_ur_preserve}/{trials_with_ur} = "
              f"{100*hit_ur_preserve/trials_with_ur:.0f}%")
        print(f"  随机挖: {hit_ur_random}/{trials_with_ur} = "
              f"{100*hit_ur_random/trials_with_ur:.0f}%")


def main():
    print("数独出题器 - XY-Wing / UR 结构调研")
    print("=" * 50)
    run_ur_survey(n_solutions=50)
    run_xywing_survey(n_solutions=50)
    run_ur_dig_trial(n_trials=40, target_hints=25)
    print("\n" + "=" * 50)
    print("结论: UR 结构在终盘中较常见；保留结构挖洞可能提高 UR 技巧命中率。")


if __name__ == "__main__":
    main()
