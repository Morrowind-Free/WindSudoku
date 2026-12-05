#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
调研总入口：依次运行所有基准测试与探索脚本。
"""

import subprocess
import sys
from pathlib import Path

RESEARCH_DIR = Path(__file__).parent
SCRIPTS = [
    "benchmark_core_ops.py",
    "benchmark_dig_strategies.py",
    "benchmark_full_pipeline.py",
    "explore_xwing_structure.py",
    # 深入调研
    "explore_reverse_sim_frequency.py",
    "explore_xwing_dig_pattern.py",
    "explore_create_puzzle_retries.py",
    "explore_logic_solver_profile.py",
    "explore_xywing_ur_structure.py",
    "run_construct_benchmark.py",
]


def main():
    print("=" * 60)
    print("数独出题器 - 阶段性调研")
    print("=" * 60)
    for name in SCRIPTS:
        path = RESEARCH_DIR / name
        if not path.exists():
            print(f"\n[跳过] {name} 不存在")
            continue
        print(f"\n>>> 运行 {name}")
        print("-" * 50)
        ret = subprocess.run(
            [sys.executable, str(path)],
            cwd=str(RESEARCH_DIR),
            timeout=300,
        )
        if ret.returncode != 0:
            print(f"[警告] {name} 退出码 {ret.returncode}")
    print("\n" + "=" * 60)
    print("调研完成，详见 research/REPORT.md")


if __name__ == "__main__":
    main()
