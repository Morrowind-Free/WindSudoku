#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
数独题目精选器

从 generator/output 目录挑选质量最高的题目，保存到 generator/curated 目录。
支持移动（默认）或复制模式（--copy/-c）。
质量评分基于多维度加权（§2.1）：SE、提示数、综合分、唯一解、反规避、定向技巧。
"""

import json
import sys
from pathlib import Path

# ---------------------------------------------------------------------------
# 复用生成器的配置与验证逻辑（需先将 generator 加入路径）
# ---------------------------------------------------------------------------
sys.path.insert(0, str(Path(__file__).parent))
from sudoku_generator import (  # pylint: disable=wrong-import-position
    DIFFICULTY_CONFIG,
    TARGET_TECHNIQUES,
    verify_unique_solution,
    evaluate_difficulty,
    anti_avoidance_check,
    count_hints,
    puzzle_to_grid81,
    compute_target_composite_center,
)


# =============================================================================
# 工具函数
# =============================================================================


def puzzle_to_key(p):
    """生成题目去重/比较用键（81 字符数字串）。

    参数:
        p: 题目项，需含 "puzzle" 字段

    返回:
        81 字符字符串
    """
    return puzzle_to_grid81(p["puzzle"])


def score_puzzle(item, level):
    """综合质量评分（§2.1 多维度加权），越高越好。

    评分依据：SE/提示数在目标区间内且接近中心、综合分接近目标中心、
    唯一解、无试数、反规避通过、使用目标技巧加分。
    不满足基础校验时返回 -999，区间外返回 -500。

    参数:
        item: 题目项（含 puzzle、se_rating、hints 等）
        level: 难度等级 "simple" | "medium" | "hard"

    返回:
        质量分数，越高越好；-999 表示不合格，-500 表示区间外
    """
    cfg = DIFFICULTY_CONFIG[level]
    se_min, se_max = cfg["se_min"], cfg["se_max"]
    h_min, h_max = cfg["min_hints"], cfg["max_hints"]
    min_level = cfg["min_level"]

    puzzle = item["puzzle"]
    se = item.get("se_rating")
    hints = item.get("hints") or count_hints(puzzle)

    # 基础校验（先做反规避，失败则跳过昂贵的 evaluate，节省一次求解）
    if not verify_unique_solution(puzzle):
        return -999
    if not anti_avoidance_check(puzzle, min_level):
        return -999
    ev = evaluate_difficulty(puzzle)
    if ev["requires_guess"]:
        return -999

    # SE 使用记录值或近似值
    if se is None:
        se = ev["se_approx"]

    # 区间符合度
    se_center = (se_min + se_max) / 2
    se_ok = se_min <= se <= se_max
    se_dist = abs(se - se_center) if se_ok else 10

    hints_center = (h_min + h_max) / 2
    hints_ok = h_min <= hints <= h_max
    hints_dist = abs(hints - hints_center) if hints_ok else 20

    # 多维度综合分：越接近目标中心越好
    composite = ev.get("composite_score", se)
    target_composite = compute_target_composite_center(se_min, se_max)
    composite_dist = abs(composite - target_composite)

    # 综合分：区间内 + 越接近中心越高
    if not se_ok or not hints_ok:
        return -500  # 区间外降权

    score = 100 - se_dist * 5 - hints_dist * 0.5 - composite_dist * 8
    # 定向构造加分：使用目标技巧的题目优先
    used = set(ev.get("techniques_used", []))
    target = TARGET_TECHNIQUES.get(level, set())
    if target and (used & target):
        score += len(used & target) * 3
    return score


# =============================================================================
# 加载与筛选
# =============================================================================


def load_output_puzzles(output_dir):
    """从 output 目录加载所有按难度分组的题目。

    参数:
        output_dir: output 目录路径（含 puzzles_simple.json 等）

    返回:
        {level: [puzzle_item, ...]} 字典，level 为 "simple"|"medium"|"hard"
    """
    output_dir = Path(output_dir)
    by_level = {}
    for level in ["simple", "medium", "hard"]:
        fn = output_dir / f"puzzles_{level}.json"
        if not fn.exists():
            by_level[level] = []
            continue
        try:
            with open(fn, "r", encoding="utf-8") as f:
                data = json.load(f)
            by_level[level] = data.get("puzzles", [])
        except (json.JSONDecodeError, KeyError):
            by_level[level] = []
    return by_level


def select_best(by_level, top_per_level=5):
    """每级挑选质量最高的若干道题，去重后按分数降序取前 N 题。

    参数:
        by_level: {level: [puzzle_item, ...]} 题目字典
        top_per_level: 每级选取数量，默认 5

    返回:
        {level: [puzzle_item, ...]} 精选后的题目字典
    """
    selected = {}
    for level, puzzles in by_level.items():
        if not puzzles:
            selected[level] = []
            continue
        seen = set()
        scored = []
        for item in puzzles:
            key = puzzle_to_key(item)
            if key in seen:
                continue
            seen.add(key)
            s = score_puzzle(item, level)
            if s > -500:
                scored.append((s, item))
        scored.sort(key=lambda x: -x[0])
        selected[level] = [item for _, item in scored[:top_per_level]]
    return selected


# =============================================================================
# 输出与清理
# =============================================================================


def write_curated(selected, curated_dir):
    """将精选题目写入 curated 目录（JSON + TXT 格式）。

    参数:
        selected: {level: [puzzle_item, ...]} 精选题目字典
        curated_dir: 输出目录路径

    返回:
        curated_dir 的 Path 对象
    """
    curated_dir = Path(curated_dir)
    curated_dir.mkdir(parents=True, exist_ok=True)

    all_data = {}
    for level, puzzles in selected.items():
        if not puzzles:
            continue
        cfg = DIFFICULTY_CONFIG[level]
        data = {
            "difficulty": level,
            "name": cfg["name"],
            "se_range": [cfg["se_min"], cfg["se_max"]],
            "puzzles": puzzles,
        }
        all_data[level] = data
        fn = curated_dir / f"puzzles_{level}.json"
        with open(fn, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)

        fn_txt = curated_dir / f"puzzles_{level}.txt"
        with open(fn_txt, "w", encoding="utf-8") as f:
            for p in puzzles:
                f.write(puzzle_to_grid81(p["puzzle"]) + "\n")

    fn_all = curated_dir / "puzzles_all.json"
    with open(fn_all, "w", encoding="utf-8") as f:
        json.dump(all_data, f, ensure_ascii=False, indent=2)

    return curated_dir


def remove_from_output(selected, output_dir):
    """从 output 目录中移除已精选的题目（JSON 与 TXT 同步更新）。

    参数:
        selected: {level: [puzzle_item, ...]} 已精选题目
        output_dir: output 目录路径
    """
    output_dir = Path(output_dir)
    selected_keys = {
        level: {puzzle_to_key(p) for p in puzzles}
        for level, puzzles in selected.items()
    }

    for level in ["simple", "medium", "hard"]:
        fn = output_dir / f"puzzles_{level}.json"
        if not fn.exists():
            continue
        try:
            with open(fn, "r", encoding="utf-8") as f:
                data = json.load(f)
        except (json.JSONDecodeError, KeyError):
            continue

        keys_to_remove = selected_keys.get(level, set())
        remaining = [p for p in data.get("puzzles", []) if puzzle_to_key(p) not in keys_to_remove]

        data["puzzles"] = remaining
        with open(fn, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)

        fn_txt = output_dir / f"puzzles_{level}.txt"
        if fn_txt.exists():
            with open(fn_txt, "r", encoding="utf-8") as f:
                lines = [ln.strip() for ln in f if ln.strip()]
            kept = [ln for ln in lines if ln not in keys_to_remove]
            with open(fn_txt, "w", encoding="utf-8") as f:
                f.write("\n".join(kept) + ("\n" if kept else ""))

    # 更新 output/puzzles_all.json
    fn_all = output_dir / "puzzles_all.json"
    if fn_all.exists():
        all_data = {}
        for level in ["simple", "medium", "hard"]:
            fn = output_dir / f"puzzles_{level}.json"
            if fn.exists():
                try:
                    with open(fn, "r", encoding="utf-8") as f:
                        all_data[level] = json.load(f)
                except (json.JSONDecodeError, KeyError):
                    pass
        if all_data:
            with open(fn_all, "w", encoding="utf-8") as f:
                json.dump(all_data, f, ensure_ascii=False, indent=2)


def main():
    """主入口：加载 output、精选、保存到 curated，默认从 output 移除已精选题。

    命令行:
        python puzzle_curator.py [N] [--copy|-c]
        N: 每级选取数量，默认 5
        --copy/-c: 仅复制到 curated，不删除 output 中的题目

    返回:
        0 成功，1 失败（如 output 不存在或无符合质量的题目）
    """
    base = Path(__file__).parent
    output_dir = base / "output"
    curated_dir = base / "curated"

    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    flags = [a for a in sys.argv[1:] if a.startswith("--")]
    top_n = int(args[0]) if args else 5
    do_move = "--copy" not in flags and "-c" not in flags  # 默认移动

    print("数独题目精选器")
    print("=" * 50)
    print(f"从 {output_dir} 挑选每级前 {top_n} 题 -> {curated_dir}")

    if not output_dir.exists():
        print("output 目录不存在")
        return 1

    by_level = load_output_puzzles(output_dir)
    total = sum(len(p) for p in by_level.values())
    if total == 0:
        print("output 中无题目")
        return 1

    print(f"共加载 {total} 道题")
    selected = select_best(by_level, top_n)

    for level, puzzles in selected.items():
        cfg = DIFFICULTY_CONFIG[level]
        print(f"  {cfg['name']}: 精选 {len(puzzles)} 题")

    if not any(selected.values()):
        print("无符合质量的题目")
        return 1

    write_curated(selected, curated_dir)
    print(f"\n已保存到: {curated_dir.absolute()}")

    if do_move:
        remove_from_output(selected, output_dir)
        print("已从 output 中移除精选题目")
    else:
        print("(使用 --copy 可保留 output 中的题目，仅复制到 curated)")

    return 0


if __name__ == "__main__":
    sys.exit(main())
