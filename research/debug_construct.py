#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""调试构造器：单次尝试并打印失败原因。"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent / "generator"))

from sudoku_generator import generate_solution, verify_unique_solution, _find_ur_candidates_in_solution
from construct_by_technique import _dig_to_target, _validate_puzzle, evaluate_difficulty, count_hints

# UR 调试：逐步挖洞
print("=== UR 构造逐步调试 ===")
for i in range(10):
    sol = generate_solution()
    urs = _find_ur_candidates_in_solution(sol)
    if not urs:
        continue
    cells, (a, b) = urs[0]
    cells = list(cells)
    rr, rc = cells[0]  # roof
    for c in range(9):
        if (rr, c) in cells:
            continue
        x = sol[rr][c]
        if x in (a, b):
            continue
        puzzle = [row[:] for row in sol]
        puzzle[rr][c] = 0
        if not verify_unique_solution(puzzle):
            continue
        # 仅挖 roof（保留 3 格）
        puzzle[rr][rc] = 0
        if not verify_unique_solution(puzzle):
            print(f"  第{i+1}次: 挖 roof 后失去唯一解")
            continue
        h0 = count_hints(puzzle)
        ev = evaluate_difficulty(puzzle, fast=True)
        print(f"  挖洞后 hints={h0}, techniques={ev.get('techniques_used')}")
        if not ev.get('techniques_used'):
            continue
        p2 = _dig_to_target(puzzle, sol, 30)
        if p2:
            puzzle = p2
            print(f"  第{i+1}次: _dig_to_target 成功! hints={count_hints(puzzle)}")
            ev2 = evaluate_difficulty(puzzle, fast=True)
            print(f"    techniques_used={ev2.get('techniques_used')}")
            _validate_puzzle(puzzle, sol, min_level=4, want_ur=True, debug=True)
            break
        else:
            print(f"  第{i+1}次: _dig_to_target 失败, 直接验证未挖洞版")
            _validate_puzzle(puzzle, sol, min_level=4, want_ur=True, debug=True)
        break
    else:
        pass  # 未找到有效 x
else:
    print("  10次均未找到有效 x 或挖洞失败")
