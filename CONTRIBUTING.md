# 贡献指南

感谢你愿意花时间改进 Wind数独。这个项目的目标很克制：**一个能离线双击打开的 HTML**，所以「不引入运行时依赖」是硬约束，所有改动都要为它让路。

## 环境准备

| 工具 | 版本 | 用途 |
|------|------|------|
| Node.js | ≥ 22 | 构建、测试、端到端回归（用到内置 `fetch` / `WebSocket` / `node --test`） |
| Python | ≥ 3.6 | 只在跑 `generator/` 出题器时需要，标准库足够 |
| Edge 或 Chrome | 任意较新版本 | 只在跑 `npm run e2e` 与截图时需要 |

仓库**没有运行时依赖，也没有开发依赖**，克隆后不需要 `npm install`。

## 改哪里

| 想改的东西 | 位置 |
|-----------|------|
| 配色、布局、动效、响应式 | `src/shell.html`（`:root` 与 `html[data-theme="dark"]` 两块令牌 + CSS） |
| 难度区间、技巧判定、出题预算、提示规则 | `src/engine.mjs` |
| 交互、撤销重做、存档、弹层、页面内自测 | `src/ui.js` |
| 构建产物、版本号 | `package.json` 的 `version` + `npm run build` |
| Python 出题器 | `generator/` |

`dist/` 是构建产物，**不要手改**：改完 `src/` 后运行 `npm run build`，把 `dist/` 一起提交。

## 提交前自检

```bash
npm test                  # 构建 + 引擎校验 + 冒烟用例，必须通过
npm run e2e               # 动了界面/布局/输入才需要，8 个视口
npm run stress -- 20 8    # 动了引擎/技巧/出题才需要
npm run build:check       # 确认 dist/ 与源码一致（CI 同一项检查）
```

CI 会在 Ubuntu + Node 22/24 上跑 `build:check`、`test:engine`、`test:unit` 与一个小规模 `bench`；`e2e` 需要本机浏览器，不强制进 CI，但请你在本地跑过。

## 代码约定

- 缩进 2 空格、UTF-8、LF（见 `.editorconfig` / `.gitattributes`），不要提交 CRLF 或 BOM。
- `src/engine.mjs` **不能有 DOM 引用，也不能写 `export`**：它会被原样内联进单文件 HTML 的普通 `<script>`，只通过 `globalThis.WindCore` 对外暴露。测试用 `tests/engine-loader.mjs` 以 `Function` 求值的方式加载它。
- `src/ui.js` 只通过 `WindCore` 使用引擎，不直接复制逻辑；能被引擎判定的规则不要写第二遍。
- 不新增运行时依赖，不引入外链字体/图标/CDN。需要图标就画内联 SVG，需要字体就用系统字体栈。
- 面向用户的文案用中文，代码注释也用中文（与现有代码一致）；标识符用英文。
- 保持单文件体积克制：新增资源优先用 CSS/SVG，而不是 base64 大图。

## 提交信息

使用 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)，标题一句话说清改了什么：

```text
feat(engine): 支持 W-Wing 判定并纳入 L4
fix(ui): 暂停时按 N 不再切换笔记模式
docs: 补充存档 schema 变更说明
chore(deps): 无（示例：升级 Node 版本下限）
```

常用类型：`feat` / `fix` / `docs` / `refactor` / `test` / `build` / `chore`。一个 PR 只做一件事，改动大就拆开。

## 加一个新技巧

1. 在 `src/engine.mjs` 的 `LogicSolver.findStep(level)` 里实现，返回 `{ name, level, place, elim, reason }` 同构的结构，不要绕过统一出口。
2. 在 `LEVEL_NAME` / `BASIC_INFO` 里登记名称与说明，提示文案直接取这里。
3. 确认它只在**该等级及以上**被调用；低阶可解的题不能被判成高阶。
4. 跑 `npm run stress -- 40 15`：逐技巧审计会在删掉正确候选时直接报技巧名和坐标。
5. 如果它属于基础层（能被自动标注），检查 `basicMarks` 的颜色映射与图例是否需要增加一种颜色——目前是金/绿/蓝/紫四色，加色要同时改 `shell.html` 的令牌与信息条。

## 改难度或出题策略

- 难度区间集中在 `DIFFICULTY`，改完必须跑 `npm test` 与 `npm run bench -- 30 easy,medium,hard`，确认命中率仍然 30/30。
- 判据是四条同时成立：唯一解、纯逻辑可解、已知数落在区间、最高等级落在区间。放宽任何一条都等于降低难度可信度，PR 里请说明理由。

## 改存档结构

- 存档 key 与 schema 版本在 `src/ui.js`（`wind_sudoku_save`、`v:3`）。**改结构必须同时改版本号**，旧档会被整档丢弃而不是半读半崩。
- 更新 `docs/GAMEPLAY.md` 的「存档与统计」一节，并在 `CHANGELOG.md` 写明影响。

## Pull Request

PR 描述里请包含：

- 改了什么、为什么（关联 issue 更好）。
- 验证方式：贴 `npm test` 的结果，界面改动附截图或录屏。
- 是否影响存档兼容性、难度判据或单文件约束。

维护者可能会要求你补测试：引擎行为进 `tests/smoke.test.mjs`，耗时较长的进 `tests/stress.mjs`，界面行为进 `src/ui.js` 的 `?test=1` 用例。

## 发布流程（维护者）

1. 更新 `package.json` 的 `version` 与 `CHANGELOG.md`。
2. `npm test && npm run e2e -- --shots`，确认截图与产物都是最新的。
3. `npm run build`，提交 `dist/`。
4. 打 tag（`v1.0.0`）并推送：CI 会构建、校验并创建 Release，附带单文件产物。

## 报告问题

- 缺陷：用 issue 模板，写清浏览器/系统/视口尺寸，最好附上 `?test=1` 的自测结果。
- 安全问题：**不要开公开 issue**，见 [SECURITY.md](SECURITY.md)。
- 玩法建议：欢迎，但请先读 [docs/GAMEPLAY.md](docs/GAMEPLAY.md) 里已经写明的取舍（例如「单文件、不滚屏」是刻意设计）。