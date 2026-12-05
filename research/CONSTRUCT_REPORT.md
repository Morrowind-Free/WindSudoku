# 按技巧构造算法 - 调研报告

## 一、实现概述

在 `construct_by_technique.py` 中实现了三种构造器：

| 构造器 | 目标技巧 | 核心思路 |
|--------|----------|----------|
| **construct_simple_puzzle** | 无特定 | 纯随机挖洞 + 分布约束，作为基线 |
| **construct_ur_puzzle** | UR (try_unique_rectangle) | Avoidable Rectangle：3 格保留为提示 {a,b}，1 格（roof）挖空且候选含 {a,b,x}；先挖 x 格再挖 roof |
| **construct_xwing_puzzle** | X-Wing (try_x_wing) | 挖四格使候选呈 X-Wing 形态，并挖 elimination 格 |

## 二、基准测试结果

| 构造器 | 成功率 | 平均耗时 | 说明 |
|--------|--------|----------|------|
| Simple(32) | 3/3 (100%) | 48 ms | 基线，稳定快速 |
| UR(35) | 0/3 (0%) | 7519 ms | 构造逻辑正确但验证未通过 |
| X-Wing(28) | 0/3 (0%) | 15283 ms | 同上 |

## 三、问题分析

### 3.1 UR 构造

- **实现**：按 Avoidable Rectangle 定义，保留 3 格、仅挖 roof，并保护 3 格在后续挖洞中不被挖
- **失败原因**：挖至 35 提示后，`evaluate_difficulty` 未检测到 `try_unique_rectangle`
- **可能原因**：1) 挖洞后低阶技巧已能解出，未触发 UR；2) 候选呈现不满足 UR 的精确条件；3) 需更精细的「低阶封闭」设计

### 3.2 X-Wing 构造

- **实现**：挖 elimination 格及相关格，再挖四格
- **失败原因**：逻辑复杂，易破坏唯一解；且与 UR 类似，挖洞后未必呈现 X-Wing 所需候选形态

### 3.3 与「碰运气法」对比

| 指标 | create_puzzle（碰运气） | construct_simple | construct_ur |
|------|-------------------------|------------------|--------------|
| 单题耗时 | ~5 s | ~50 ms | ~7.5 s（仍失败） |
| 命中目标技巧 | 有（反向模拟） | 无 | 无（验证未过） |

**结论**：Simple 构造器在速度上显著优于 create_puzzle，但无法保证目标技巧；UR/X-Wing 构造器需进一步优化「候选呈现」与「低阶封闭」逻辑。

## 四、后续方向

1. **候选态精确控制**：在挖洞过程中维护候选数，确保目标技巧所需形态在某一时刻出现
2. **低阶封闭**：挖洞时主动阻断 Hidden Single、Naked Single 等低阶路径
3. **约束求解**：用 CSP/SAT 建模「满足技巧结构 + 唯一解」，替代试探性挖洞
4. **参考实现**：研究 HoDoKu、Sudoku Explainer 等开源项目的出题逻辑
