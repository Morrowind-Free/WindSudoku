#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
按技巧构造算法 - 调研实现

实现从技巧反向构建题目的单技巧构造器，验证可行性。
- construct_ur_puzzle: UR（唯一矩形）构造
- construct_xwing_puzzle: X-Wing 构造
- construct_hidden_single_puzzle: Hidden Single 简单级构造
"""

import random
import sys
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
    _find_ur_candidates_in_solution,
)


# =============================================================================
# UR（唯一矩形）构造
# =============================================================================
# 结构：四格跨两宫，值 {a,b}。挖洞后 3 格 {a,b} 双值，1 格（roof）{a,b,x}。
# 关键：先挖 roof 所在行中值为 x 的格，使 roof 获得 x 候选，再挖四格。


def construct_ur_puzzle(solution, target_hints, max_attempts=5):
    """
    尝试构造需 UR 技巧的题目。

    Avoidable Rectangle：3 格为提示（{a,b}），1 格（roof）为空且候选含 {a,b,x}。
    步骤：
    1. 找 UR 结构（四格 {a,b}，跨两宫）
    2. 选一格为 roof，找其行中某值 x（x not in {a,b}）所在格
    3. 先挖 x 格（使 roof 获 x 候选），再仅挖 roof（保留 3 格为提示）
    4. 继续挖至目标提示数
    """
    urs = _find_ur_candidates_in_solution(solution)
    random.shuffle(urs)
    for cells, (a, b) in urs[:max_attempts]:
        cells = list(cells)
        for roof_idx in range(4):
            roof = cells[roof_idx]
            rr, rc = roof
            for c in range(9):
                if (rr, c) in cells:
                    continue
                x = solution[rr][c]
                if x in (a, b):
                    continue
                puzzle = [row[:] for row in solution]
                puzzle[rr][c] = 0
                if not verify_unique_solution(puzzle):
                    continue
                puzzle[rr][rc] = 0  # 仅挖 roof，保留 3 格
                if not verify_unique_solution(puzzle):
                    continue
                floor_cells = {(r, c) for r, c in cells if (r, c) != (rr, rc)}
                th = max(target_hints, 35)
                puzzle = _dig_to_target(puzzle, solution, th, protected=floor_cells)
                if puzzle and _validate_puzzle(puzzle, solution, min_level=4, want_ur=True):
                    return puzzle
    return None


# =============================================================================
# X-Wing 构造
# =============================================================================
# 结构：两行 r1,r2，两列 c1,c2，数字 d 在这两行仅出现在两列（作为候选）。
# 终盘中 (r1,c1)=d, (r2,c2)=d。需挖掉四格使候选呈现 X-Wing。
# 关键：挖四格后，四格均为空且 d 为候选；需存在 elimination 格。


def find_xwing_structures(solution):
    """找 X-Wing 结构：(d, r1, r2, c1, c2)，其中 (r1,c1)=d, (r2,c2)=d。"""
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
    return result


def construct_xwing_puzzle(solution, target_hints, max_attempts=10):
    """
    X-Wing 构造：挖掉四格 (r1,c1),(r1,c2),(r2,c1),(r2,c2)，使 d 在两行两列仅出现在四格。
    需存在 elimination 格：在列 c1 或 c2、行 r not in {r1,r2}，且该格有 d 候选。
    为让 elimination 格有 d：需挖掉该格所在行/列中值为 d 的格。
    """
    xwings = find_xwing_structures(solution)
    random.shuffle(xwings)
    for d, r1, r2, c1, c2 in xwings[:max_attempts]:
        cells = [(r1, c1), (r1, c2), (r2, c1), (r2, c2)]
        # 找 elimination 格：行 r not in {r1,r2}，列 c in {c1,c2}
        for r in range(9):
            if r in (r1, r2):
                continue
            for c in (c1, c2):
                # (r,c) 为 elimination 格。需挖掉 (r, col_of_d_in_row_r) 和 (row_of_d_in_col_c, c)
                # 使 (r,c) 有 d 候选。若 (r,c) 的 solution 值已是 d，则需挖 (r,c) 本身。
                if solution[r][c] == d:
                    continue  # 若该格是 d，挖掉后它会有 d 候选
                col_d_in_r = next(c0 for c0 in range(9) if solution[r][c0] == d)
                row_d_in_c = next(r0 for r0 in range(9) if solution[r0][c] == d)
                puzzle = [row[:] for row in solution]
                # 先挖 (r,c) 本身（若它不是 d）以及 (r,col_d_in_r) 和 (row_d_in_c,c) 使 (r,c) 有 d
                # 实际上 (r,c) 的候选：若挖掉 (r,col_d_in_r) 则 r 行无 d；挖掉 (row_d_in_c,c) 则 c 列无 d
                # 所以 (r,c) 会有 d。但 (r,c) 的 solution 值不是 d，需挖 (r,c)。
                puzzle[r][c] = 0
                if not verify_unique_solution(puzzle):
                    continue
                puzzle[r][col_d_in_r] = 0
                if not verify_unique_solution(puzzle):
                    continue
                puzzle[row_d_in_c][c] = 0
                if not verify_unique_solution(puzzle):
                    continue
                # 挖四格
                for r0, c0 in cells:
                    if puzzle[r0][c0] == 0:
                        continue
                    puzzle[r0][c0] = 0
                    if not verify_unique_solution(puzzle):
                        puzzle[r0][c0] = solution[r0][c0]
                        break
                else:
                    puzzle = _dig_to_target(puzzle, solution, target_hints)
                    if puzzle and _validate_puzzle(puzzle, solution, min_level=3, want_xwing=True):
                        return puzzle
    return None


# =============================================================================
# Hidden Single 简单级构造
# =============================================================================
# 使某行/列/宫中某数字仅在一格可填。


def construct_simple_puzzle(solution, target_hints):
    """简单构造：纯随机挖洞+分布约束，作为基线。"""
    puzzle = [row[:] for row in solution]
    return _dig_to_target(puzzle, solution, target_hints)


def construct_hidden_single_puzzle(solution, target_hints, max_attempts=50):
    """
    构造需 Hidden Single 的题目。在终盘选一行，挖掉若干格使某数字 d 仅在一格可填。
    简化：选一行，保留 d 所在格，挖掉同行其他格中「使 d 成为 hidden single」的格。
    """
    for _ in range(max_attempts):
        r = random.randint(0, 8)
        d = random.randint(1, 9)
        c_keep = next(c for c in range(9) if solution[r][c] == d)
        puzzle = [row[:] for row in solution]
        # 挖掉该行除 (r,c_keep) 外的一些格，使 d 在行中仅 (r,c_keep) 可填
        # 但 (r,c_keep) 是 hint，所以 d 已在行中。Hidden Single 是空格的候选。
        # 改：选一宫，挖若干格使某数字 d 在宫中仅在一格可填
        br, bc = (r // 3) * 3, random.randint(0, 2) * 3
        for i in range(3):
            for j in range(3):
                cr, cc = br + i, bc + j
                if solution[cr][cc] == d:
                    continue
                # 随机挖
                if random.random() < 0.5:
                    backup = puzzle[cr][cc]
                    puzzle[cr][cc] = 0
                    if verify_unique_solution(puzzle):
                        pass
                    else:
                        puzzle[cr][cc] = backup
        puzzle = _dig_to_target(puzzle, solution, target_hints)
        if puzzle and _validate_puzzle(puzzle, solution, min_level=1):
            return puzzle
    return None


# =============================================================================
# 通用辅助
# =============================================================================


def _dig_to_target(puzzle, solution, target_hints, protected=None):
    """在保持唯一解和分布约束下，挖至目标提示数。protected 为不可挖的格集合。"""
    protected = protected or set()
    to_remove = count_hints(puzzle) - target_hints
    if to_remove <= 0:
        return puzzle if check_distribution_constraints(puzzle) else None
    cells = [(r, c) for r in range(9) for c in range(9)
             if puzzle[r][c] != 0 and (r, c) not in protected]
    for _ in range(1):
        random.shuffle(cells)
        removed, rc, cc, bc = 0, [0] * 9, [0] * 9, [0] * 9
        p = [row[:] for row in puzzle]
        for r, c in cells:
            if removed >= to_remove:
                break
            if rc[r] >= 8 or cc[c] >= 8 or bc[get_box(r, c)] >= 8:
                continue
            backup = p[r][c]
            p[r][c] = 0
            if verify_unique_solution(p):
                removed += 1
                rc[r] += 1
                cc[c] += 1
                bc[get_box(r, c)] += 1
            else:
                p[r][c] = backup
        if check_distribution_constraints(p):
            return p
    return None


def _validate_puzzle(puzzle, solution, min_level=1, want_ur=False, want_xwing=False, debug=False):
    """校验：唯一解、分布、难度、反规避、目标技巧。"""
    if not verify_unique_solution(puzzle):
        if debug:
            print("  fail: unique")
        return False
    if not check_distribution_constraints(puzzle):
        if debug:
            print("  fail: distribution")
        return False
    ev = evaluate_difficulty(puzzle, fast=True)
    if ev["requires_guess"]:
        if debug:
            print("  fail: guess")
        return False
    if ev["max_level_used"] < min_level:
        if debug:
            print(f"  fail: level {ev['max_level_used']} < {min_level}")
        return False
    if not anti_avoidance_check(puzzle, min_level):
        if debug:
            print("  fail: anti_avoidance")
        return False
    used = set(ev.get("techniques_used", []))
    if want_ur and "try_unique_rectangle" not in used:
        if debug:
            print(f"  fail: no UR, used={used}")
        return False
    if want_xwing and "try_x_wing" not in used:
        if debug:
            print(f"  fail: no X-Wing, used={used}")
        return False
    return True


# =============================================================================
# 基准测试
# =============================================================================


def benchmark_constructors(n_trials=8):
    """测试各构造器的成功率与耗时。"""
    import time
    results = {}
    for name, fn in [
        ("Simple", lambda s: construct_simple_puzzle(s, 32)),
        ("UR", lambda s: construct_ur_puzzle(s, 25)),
        ("X-Wing", lambda s: construct_xwing_puzzle(s, 28)),
        ("HiddenSingle", lambda s: construct_hidden_single_puzzle(s, 32)),
    ]:
        success = 0
        times = []
        for _ in range(n_trials):
            sol = generate_solution()
            t0 = time.perf_counter()
            p = fn(sol)
            elapsed = time.perf_counter() - t0
            times.append(elapsed * 1000)
            if p is not None:
                success += 1
        results[name] = {"success": success, "times": times}
        avg = sum(times) / len(times)
        print(f"  {name}: 成功 {success}/{n_trials}, 平均 {avg:.0f} ms")
    return results


def main():
    import time
    print("数独出题器 - 按技巧构造算法调研")
    print("=" * 50)
    print("\n=== 构造器基准测试 ===\n")
    t0 = time.perf_counter()
    benchmark_constructors(n_trials=12)
    print(f"\n总耗时: {time.perf_counter()-t0:.1f}s")
    print("\n" + "=" * 50)


if __name__ == "__main__":
    main()
