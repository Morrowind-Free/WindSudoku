#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""运行构造器基准测试（精简版，便于快速验证）。"""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "generator"))
from construct_by_technique import (
    generate_solution,
    construct_simple_puzzle,
    construct_ur_puzzle,
    construct_xwing_puzzle,
    evaluate_difficulty,
    count_hints,
)

def run():
    print("=== 按技巧构造算法 - 基准测试 ===\n")
    n = 3
    for name, fn, th in [
        ("Simple(32)", lambda s: construct_simple_puzzle(s, 32), 32),
        ("UR(35)", lambda s: construct_ur_puzzle(s, 35), 35),
        ("X-Wing(28)", lambda s: construct_xwing_puzzle(s, 28), 28),
    ]:
        print(f"  测试 {name}...")
        ok, t = 0, []
        for _ in range(n):
            sol = generate_solution()
            t0 = time.perf_counter()
            p = fn(sol)
            t.append((time.perf_counter() - t0) * 1000)
            if p:
                ok += 1
                ev = evaluate_difficulty(p, fast=True)
                tech = ev.get("techniques_used", [])
                if "try_unique_rectangle" in tech or "try_x_wing" in tech:
                    print(f"  [{name}] 命中目标技巧: {tech}")
        avg = sum(t) / n
        print(f"  {name}: {ok}/{n} 成功, 平均 {avg:.0f} ms\n")

if __name__ == "__main__":
    run()
