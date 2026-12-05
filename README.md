# Wind数独

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-brightgreen.svg)](package.json)
[![单文件](https://img.shields.io/badge/dist-%E5%8D%95%E6%96%87%E4%BB%B6-2f6bed.svg)](dist)
[![零依赖](https://img.shields.io/badge/dependencies-0-success.svg)](package.json)
[![在线试玩](https://img.shields.io/badge/play-online-2ea44f.svg)](https://morrowind-free.github.io/WindSudoku/)

**在线试玩：<https://morrowind-free.github.io/WindSudoku/>** —— 点开即玩，手机浏览器同样可用。

一个**单文件**网页数独：双击 HTML 即玩，不需要服务器、不联网、无任何外部依赖（字体、图标、脚本全部内联）。出题器按「解题真正需要的最高技巧等级」控制难度，候选数与可推格自动标注，提示分免费/付费两层，默认浅色、一键切深色，进度存在本地。

<p align="center">
  <img src="docs/images/screenshot-light.png" width="280" alt="浅色主题 · 390×844">
  <img src="docs/images/screenshot-dark.png" width="280" alt="深色主题 · 390×844">
</p>

## 特性

- **难度可控出题**：按 L1–L4 技巧等级判定，而非按已知数凑数；每道题都保证唯一解、纯逻辑可解。
- **不用手抄候选**：候选数由系统维护，基础技巧现在就能填的格用四种颜色圈出，点一下直接落子。
- **两层提示**：基础技巧免费；高级技巧（X-Wing / XY-Wing / 三数组 / 唯一矩形 / 剑鱼）按次收费 +1:00，只标格与理由，不代按。
- **单文件、零依赖、离线可玩**：产物是一个 HTML，拷到 U 盘、发微信、丢进静态托管都能跑。
- **移动端优先**：320×568 到 1920×1080 无滚动条，横屏自动切成「棋盘在左、键盘在右」。
- **自带测试**：页面内 84 项断言 + Node 引擎校验 + 压力回归 + 真实指针端到端回归。

## 快速开始

```bash
git clone https://github.com/Morrowind-Free/WindSudoku.git && cd WindSudoku
npm run build            # 生成 dist/，无第三方依赖，不需要 npm install
```

然后直接双击 `dist/Wind数独v1.0.html`（Chrome / Edge / Safari 均可，手机上用浏览器打开）。也可以打开 `dist/test-runner.html` 看页面内自测报告。

仓库已启用 GitHub Pages（`.github/workflows/pages.yml` 构建并发布 `dist/`），在线版：<https://morrowind-free.github.io/WindSudoku/>，根路径即游戏本体；打 tag 时 CI 也会把单文件产物作为 Release 附件上传。

## 目录结构

```text
WindSudoku/
├── src/                     # 源码（改游戏只改这里）
│   ├── shell.html           # <head> + CSS（主题令牌）+ 页面骨架
│   ├── engine.mjs           # 纯逻辑引擎：求解、技巧分级、出题、提示层
│   └── ui.js                # 界面、交互、存档、页面内自测
├── scripts/                 # 构建与开发工具
│   ├── build.mjs            # 拼装单文件产物（--check 校验 dist 是否最新）
│   ├── e2e.mjs              # 拉起无头 Edge/Chrome，跑真实指针回归 + 截图
│   └── serve.mjs            # 本地静态预览
├── tests/                   # 自动化测试
│   ├── engine-loader.mjs    # 统一的 WindCore 加载入口
│   ├── smoke.test.mjs       # node:test 冒烟用例
│   ├── validate.mjs         # 引擎一致性校验
│   ├── stress.mjs           # 出题 / 提示 / 逐技巧审计压力回归
│   ├── bench.mjs            # 三档出题基准
│   ├── pointer.mjs          # 真实鼠标点击回归（CDP）
│   └── cdp.mjs / shot.mjs / act.mjs   # 无头回归与截图小工具
├── dist/                    # 构建产物（提交进仓库，便于直接下载）
├── docs/
│   ├── GAMEPLAY.md          # 玩法、提示分层、难度体系、存档
│   ├── IMPLEMENTATION.md    # 模块划分、构建管线、实现要点、测试矩阵
│   ├── images/              # README 截图（由 npm run e2e -- --shots 生成）
│   └── 数独难度可控出题器：技术规范与实现指南.md
├── generator/               # Python 出题器（独立工具，产出题库）
└── research/                # 出题器调研脚本与报告
```

## 开发

需要 **Node 22+**（构建与测试；用到了内置 `fetch`、`WebSocket` 和 `node --test`）。Python 3.6+ 只有跑 `generator/` 时才需要。

| 命令 | 作用 |
|------|------|
| `npm run build` | 拼装 `dist/`，版本号取自 `package.json` |
| `npm run build:check` | 校验 `dist/` 与源码是否一致（CI 用） |
| `npm test` | 构建 + 引擎校验 + 冒烟用例（提交前至少跑这个） |
| `npm run stress -- 40 15` | 压力回归：每档 40 局出题 + 15 局全提示通关 + 逐技巧审计 |
| `npm run bench -- 30 easy,medium,hard` | 出题基准，输出命中率、平均已知数、耗时 |
| `npm run e2e` | 8 个视口的真实点击回归（需本机有 Edge 或 Chrome） |
| `npm run e2e -- --shots` | 同上，并刷新 `docs/images/` 下的截图 |
| `npm run serve` | 起本地预览服务（默认 <http://localhost:4173>） |

`dist/` 是构建产物，**不要手改**：改 `src/` 后重新构建并一起提交，CI 会用 `build:check` 确认产物没落后于源码。

## 文档

- [玩法与系统说明](docs/GAMEPLAY.md) — 操作、提示分层、难度判定、存档与统计。
- [实现说明](docs/IMPLEMENTATION.md) — 模块边界、构建管线、界面要点、不能踩的约束、测试矩阵。
- [出题器技术规范](docs/数独难度可控出题器：技术规范与实现指南.md) — SE 评分体系与定向生成策略，`generator/` 按它实现。
- [出题器说明](generator/README.md) / [调研报告](research/REPORT.md)。

## 贡献

欢迎 issue 与 PR。提交前请跑 `npm test`（涉及引擎或布局的改动再加 `npm run e2e`），细节见 [CONTRIBUTING.md](CONTRIBUTING.md)。参与本项目即表示同意遵守 [行为准则](CODE_OF_CONDUCT.md)；安全问题的报告方式见 [SECURITY.md](SECURITY.md)。

## 许可证

[MIT](LICENSE) © 2026 Morrowind

游戏本体、构建脚本与测试代码采用同一许可证。`docs/` 下的规范文档与 `research/` 下的调研报告随项目一同发布。