# 数独出题器调研报告

## 调研结论摘要

| 发现 | 建议 |
|------|------|
| **create_puzzle** 占单次尝试 99%+ 耗时（约 5s） | 核心优化目标 |
| **反向模拟每 24 格** 比每 12 格更快且命中率相当或更高 | 建议把 generator 中 `rev_computed_at >= 12` 的间隔调到 24 |
| **X-Wing/UR 保留结构挖洞** 命中率均为 0% | 构造式需更精细的候选呈现设计 |
| **LogicSolver** 热点：try_last_value(812 次)、try_hidden_quad(15 次) | 可优化 last_value 批量检测、hidden_quad 剪枝 |
| **random/distribution 挖洞** 难度达标率 0～20% | 必须保留反向模拟或构造式 |

---

## 一、调研目标

围绕「从技巧反向构建题目」的构造式思路，并参考《数独难度可控出题器：技术规范与实现指南》，对现有出题流程进行性能与可行性调研，探索：

1. **各环节耗时**：`verify_unique_solution`、`evaluate_difficulty`、`anti_avoidance_check`、`_reverse_simulation_priority` 等
2. **挖洞策略对比**：纯随机 vs 分布优先 vs 完整策略（反向模拟+结构优先）的速度与命中率
3. **构造式思路验证**：X-Wing 结构在终盘中的出现频率，以及「保留结构挖洞」对技巧命中率的影响
4. **完整流程瓶颈**：`generate_one` 单次尝试的耗时分解

## 二、调研脚本说明

| 脚本 | 用途 |
|------|------|
| `benchmark_core_ops.py` | 核心操作单次耗时（verify/evaluate/anti_avoidance/reverse_simulation） |
| `benchmark_dig_strategies.py` | 三种挖洞策略的速度与命中率对比 |
| `benchmark_full_pipeline.py` | 完整出题流程各环节耗时分解 |
| `explore_xwing_structure.py` | X-Wing 结构检测与构造式思路可行性 |
| `run_all.py` | 依次运行 10 个基准与探索脚本；不含 `construct_by_technique.py`（由 `run_construct_benchmark.py` 调用）与 `debug_construct.py` |

运行方式：

```bash
cd research
python run_all.py
# 或单独运行
python benchmark_core_ops.py
python benchmark_dig_strategies.py
python benchmark_full_pipeline.py
python explore_xwing_structure.py
```

## 三、实测结果

### 3.1 核心操作耗时 (benchmark_core_ops)

| 操作 | 样本数 | 平均耗时 | 说明 |
|------|--------|----------|------|
| verify_unique_solution | 50 | 8.04 ms | 每挖一格 1 次，单题约 50 次 → 约 400 ms/题 |
| evaluate_difficulty | 30 | 13.19 ms | 完整 LogicSolver 解题 |
| anti_avoidance_check | 30 | 6.78 ms | target_level=3 |
| _reverse_simulation_priority | 20 | 134.82 ms | 约 28 格×LogicSolver.solve，每 12 格更新 |

### 3.2 挖洞策略对比 (benchmark_dig_strategies)

目标提示数 28，5 次试验：

| 策略 | 平均耗时 | 分布通过 | 反规避通过 | 难度达标 |
|------|----------|----------|------------|----------|
| random | 164 ms | 100% | 40% | 0% |
| distribution | 110 ms | 100% | 0% | 0% |
| full | 815 ms | 100% | 60% | 60% |

**结论**：full 策略（含反向模拟）耗时约 8 倍于 random，但反规避与难度达标率显著更高；random/distribution 无法稳定产出符合中等难度的题目。

### 3.3 完整流程耗时分解 (benchmark_full_pipeline)

难度=medium，5 次尝试均成功：

| 环节 | 平均耗时 |
|------|----------|
| generate_solution | 5.4 ms |
| create_puzzle | **4870.3 ms** |
| evaluate_difficulty | 20.4 ms |
| rate_with_serate | 0.4 ms |

**结论**：create_puzzle 占单次尝试总耗时的 99%+，是核心瓶颈；单次成功约 5 秒，generate_one 需多次尝试时实际单题耗时可至数十秒～数分钟。

### 3.4 X-Wing 构造式思路 (explore_xwing_structure)

- **结构出现频率**：50 个终盘均含 X-Wing 结构，平均每终盘约 324 个候选
- **技巧命中率**：随机挖洞与「保留 X-Wing 四格」挖洞，均 0/30 命中 X-Wing 技巧
- **结论**：仅保留四格不足以迫使求解器使用 X-Wing，需更精细的挖洞与候选呈现策略

## 四、深入调研结果（第二阶段）

### 4.1 反向模拟更新频率 (explore_reverse_sim_frequency)

| 配置 | 平均耗时 | 反规避通过 | 难度达标 |
|------|----------|------------|----------|
| 每6格 | 1134 ms | 12.5% | 12.5% |
| 每12格(默认) | 940 ms | 25.0% | 25.0% |
| 每20格 | 435 ms | 0% | 0% |
| **每24格** | **604 ms** | **50%** | **50%** |
| 仅一次(removed>=20) | 184 ms | 25% | 25% |
| 禁用 | 132 ms | 0% | 0% |

**结论**：每 24 格更新在耗时与命中率上最优。相比每 12 格（generator 当前取值），耗时降低约 36%，难度达标率翻倍；该节奏可作为 `create_puzzle` 的提速选项。

### 4.2 X-Wing 挖洞模式 (explore_xwing_dig_pattern)

| 策略 | 说明 | X-Wing 命中率 |
|------|------|---------------|
| A | 保留四格 | 0/50 = 0% |
| B | 挖无 d 两格 | 0/50 = 0% |
| C | 挖有 d 两格(对照) | 0/50 = 0% |

**结论**：三种策略均未命中 X-Wing。构造式思路需更精细设计：需挖洞后使「候选数盘面」呈现 X-Wing 形态，且低阶技巧无法先推进。当前简单挖洞策略难以达成。

### 4.3 create_puzzle 成功率 (explore_create_puzzle_retries)

- 15 次单次调用成功率：100%
- 平均耗时：3.5 s/次，波动大（0.8s～8.7s）
- 说明：create_puzzle 内部重试无法直接观测，需修改 generator 注入统计

### 4.4 LogicSolver 性能剖析 (explore_logic_solver_profile)

按累计耗时排序（15 题）：

| 函数 | 调用次数 | 累计耗时 |
|------|----------|----------|
| try_last_value | 812 | 0.117 ms |
| try_hidden_quad | 15 | 0.115 ms |
| try_hidden_triplet | 19 | 0.057 ms |
| try_unique_rectangle | 15 | 0.044 ms |
| try_hidden_single | 133 | 0.041 ms |

**结论**：try_last_value 调用最频繁（812 次），try_hidden_quad 单次最贵。优化可优先考虑 last_value 的 early-exit 或 hidden_quad 的剪枝。

### 4.5 XY-Wing / UR 结构 (explore_xywing_ur_structure)

- **UR**：50 个终盘均含 UR，平均 17.9 个/终盘
- **XY-Wing 几何**：平均 60 个/终盘（仅几何候选）
- **UR 命中率**：保留 UR 挖 vs 随机挖，均为 0/40

**结论**：UR 结构普遍存在，但保留结构挖洞未提高命中率，与 X-Wing 类似需更精细构造。

## 五、按技巧构造算法实现（第三阶段）

在 `construct_by_technique.py` 中实现了三种构造器：

| 构造器 | 成功率 | 平均耗时 | 说明 |
|--------|--------|----------|------|
| **construct_simple_puzzle** | 100% | ~50 ms | 纯随机挖洞，作为基线 |
| **construct_ur_puzzle** | 0% | ~7.5 s | Avoidable Rectangle 思路，验证未过 |
| **construct_xwing_puzzle** | 0% | ~15 s | 挖四格+elimination，验证未过 |

**结论**：Simple 构造器速度显著优于 create_puzzle（~50 ms vs ~5 s），但无法保证目标技巧。UR/X-Wing 需进一步优化「候选呈现」与「低阶封闭」。详见 [CONSTRUCT_REPORT.md](CONSTRUCT_REPORT.md)。

## 六、后续方向

1. **可落地的优化**：把 generator 里反向模拟的更新间隔从 12 调到 24
2. **构造式方向**：需深入理解「候选数盘面呈现技巧形态」的充要条件，设计针对性挖洞算法
3. **LogicSolver 优化**：考虑 last_value 的批量检测、hidden_quad 的 early-exit
4. **终盘库**：预生成终盘减少 generate_solution 耗时
