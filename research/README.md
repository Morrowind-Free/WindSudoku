# 数独出题器 - 调研目录

本目录用于探索不同出题方法的性能与可行性，**不修改** `generator` 目录下的代码。

## 脚本说明

### 基础调研

| 脚本 | 用途 |
|------|------|
| `benchmark_core_ops.py` | 核心操作单次耗时（verify/evaluate/anti_avoidance/reverse_simulation） |
| `benchmark_dig_strategies.py` | 三种挖洞策略的速度与命中率对比 |
| `benchmark_full_pipeline.py` | 完整出题流程各环节耗时分解 |
| `explore_xwing_structure.py` | X-Wing 结构检测与构造式思路可行性 |

### 深入调研

| 脚本 | 用途 |
|------|------|
| `explore_reverse_sim_frequency.py` | 反向模拟更新频率对耗时与命中率的影响 |
| `explore_xwing_dig_pattern.py` | X-Wing 挖洞模式对比（挖有d/无d两格） |
| `explore_create_puzzle_retries.py` | create_puzzle 成功率与耗时统计 |
| `explore_logic_solver_profile.py` | LogicSolver 各技巧 cProfile 剖析 |
| `explore_xywing_ur_structure.py` | XY-Wing / UR 结构频率与挖洞命中率 |
| `construct_by_technique.py` | **按技巧构造算法**（UR、X-Wing、Simple） |
| `run_construct_benchmark.py` | 构造器基准测试 |
| `debug_construct.py` | 单次构造调试：逐格挖洞并打印失败原因 |
| `run_all.py` | 依次运行 10 个基准与探索脚本；不含 `construct_by_technique.py`（由 `run_construct_benchmark.py` 调用）与 `debug_construct.py` |

## 运行方式

```bash
cd research
python run_all.py
```

或单独运行：

```bash
python benchmark_core_ops.py
python benchmark_dig_strategies.py
python benchmark_full_pipeline.py
python explore_xwing_structure.py
```

## 调研报告

- [REPORT.md](REPORT.md)：耗时分解、挖洞策略、反向模拟频率、技巧链审计与构造式验证。
- [CONSTRUCT_REPORT.md](CONSTRUCT_REPORT.md)：按技巧构造器的实现与命中率。
