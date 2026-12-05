# 更新日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## 1.0.0 - 2026-12-05

### 玩法与界面

- 单文件网页数独：难度按解题真正需要的最高技巧等级（L1–L4）控制，每题唯一解且纯逻辑可解。
- 自动候选数、四色可推格标注、点标记格一步落子。
- 两层提示：基础技巧免费；高级技巧（X-Wing / XY-Wing / 三数组 / 唯一矩形 / 剑鱼）按次 +1:00 罚时，只标格与理由，不代按。
- 撤销 / 重做（200 步）、暂停遮罩、进度条、深浅双主题、移动端震动反馈、本地存档与按难度统计。
- 失败局留档、坏存档整档丢弃、赢局不写回存档。
- 页面内自测（`?test=1`，84 项断言）覆盖输入、提示、存档、主题与布局。

### 工程化

- 无运行时依赖、无开发依赖：克隆后不需要 `npm install`；构建与测试需要 Node 22+。
- 构建为 `scripts/build.mjs`（纯 Node，跨平台），产物输出到 `dist/`，版本号唯一来源为 `package.json`。
- `tests/`：冒烟用例、引擎一致性校验、压力回归、出题基准、真实指针回归与 CDP 工具。
- `scripts/e2e.mjs`：拉起无头 Edge/Chrome 跑 8 个视口回归，并可按需刷新 README 截图。
- GitHub Actions：CI（构建一致性、引擎校验、冒烟、基准、压力回归）与 Pages / Release 发布流水线。
- 协作文档与规范：LICENSE（MIT）、CONTRIBUTING、CODE_OF_CONDUCT、SECURITY、issue / PR 模板、`.editorconfig`、`.gitattributes`、`.gitignore`。

### 附带工具

- `generator/`：基于 SE 评分的难度可控题库生产工具（Python 标准库），独立于游戏内出题器。
- `research/`：出题器调研脚本与报告。