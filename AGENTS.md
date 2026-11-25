# AGENTS.md — LiveBuddy 项目 AI Agent 长期指引

> 本文件是 AI Agent 在本项目工作的**首要参考**。修改架构、技术栈或目录结构前，必须先阅读本文件；发生冲突时以本文件为准，变更后须同步更新本文件与 `docs/`。

## 1. 项目定位和目标

- 项目名称：**LiveBuddy（播伴）**
- 类型：多平台直播间自动化助手
- 形态：Windows 桌面端（Electron，ZIP 绿色免安装）+ Docker 端（浏览器访问管理界面）
- 原理：通过无头浏览器（Playwright/Chromium）持续监测多个直播间，每个监控实例对应一个平台账号 + 一个直播间，全应用共享一个 Chromium 进程、实例间以 BrowserContext 隔离（登录态独立持久化，见 D17）
- 主要能力：多直播平台支持（当前已实现抖音）、多直播间独立监控、开播状态检测、直播消息监听、欢迎观众、感谢点赞/礼物/关注/分享、轮播消息、AI 自动回复、主播指令控制、实例生命周期管理、运行状态与执行日志管理

**当前阶段**：抖音平台的登录、消息捕获、发送类自动化（欢迎/点赞/感谢礼物/感谢关注/感谢分享/轮播/对话）与主播 `/stop` 指令**已实现**（真机验证覆盖登录/捕获/礼物感谢/对话；关注/分享/主播指令待验证）；其余平台、生产打包与自动更新等见 §10。

## 2. 已确定的技术栈

| 模块          | 技术                                 | 当前版本 |
| ------------- | ------------------------------------ | -------- |
| 语言          | TypeScript                           | 5.9.x    |
| 包管理器      | pnpm（workspace）                    | 12.x     |
| 桌面框架      | Electron                             | 45.x     |
| 前端框架      | Vue 3                                | 3.5.x    |
| 前端构建      | Vite                                 | 7.x      |
| UI 组件       | Element Plus                         | 2.14.x   |
| 状态管理      | Pinia                                | 3.x      |
| 路由          | Vue Router                           | 4.x      |
| 后端服务      | Fastify                              | 5.x      |
| 浏览器自动化  | Playwright（Chromium）               | 1.65.x   |
| 数据库        | SQLite（better-sqlite3）             | 13.x     |
| ORM           | Drizzle ORM + drizzle-kit            | 0.45.x   |
| 数据校验      | Zod                                  | 4.x      |
| Lint / 格式化 | ESLint 10（flat config）+ Prettier 3 | —        |

版本策略：不盲目追新。升级前必须核对 `peerDependencies` 兼容性，并跑通第 8 节的全部验证命令。注意 pnpm 12 的供应链策略 `minimumReleaseAge` 会拒绝 24 小时内发布的版本，这是预期行为，不要为了图省事关闭它。

## 3. 架构原则（禁止违反）

1. **模块化单体**：不引入微服务、Redis、RabbitMQ、云端同步、多用户账号体系。
2. **桌面端与 Docker 端共享同一套业务核心（`packages/core`）、前端界面（`apps/ui`）和 API（`apps/server`）**。
3. Electron 只负责窗口、系统托盘和应用生命周期，**不写业务逻辑**；桌面端把 Fastify 内嵌在主进程中运行。
4. Fastify 提供统一 REST API 与 WebSocket；前端与后端只通过 HTTP/WS 通信，**不通过 Electron IPC 传业务数据**。
5. 浏览器自动化统一使用 Playwright；全应用仅一个 Chromium 进程，实例间以 BrowserContext 隔离（登录态独立，经 storageState 持久化）；Context 按需创建/释放，无活跃 Context 时关闭 Chromium（D17）。
6. 平台差异全部隔离在**平台脚本包**（`packages/core/src/platforms/<id>/` 的 login/hook/reply）内；脚本只产出统一事件，不直接调用自动化逻辑。
7. 直播间事件统一走**事件总线**（`LiveEventBus`），欢迎/感谢/轮播/AI 回复是独立的自动化处理器（`AutomationHandler`）。
8. **实例运行状态（`InstanceRunStatus`）与直播间开播状态（`LiveStatus`）分开管理**，不得混用字段。
9. 桌面端发布为 ZIP 绿色免安装，不要求用户预装 Node.js；Docker 端数据完全独立持久化。
10. 数据校验用 Zod，集中在 API 边界与环境变量解析处使用。

## 4. 目录职责

```
apps/desktop/     Electron 壳：main.ts（窗口/托盘/内嵌 Fastify 启停）、preload.ts
apps/server/      Fastify REST + WebSocket；app.ts 是 buildApp() 工厂，standalone.ts 是独立进程入口
apps/ui/          Vue 3 管理界面（Vite + Element Plus + Pinia + Vue Router）
packages/core/    共享业务核心（createCore() 组装）：
  ├─ browser/     浏览器实例管理（Playwright 持久化上下文）
  ├─ platforms/   平台脚本包：每平台一个目录（<id>/{login,hook,reply}.ts）；douyin/ 登录已实现，template/ 是模板
  ├─ login/       登录流程编排（二维码捕获轮询/刷新同步/扫码结果）
  ├─ scripts/     实例脚本运行环境（把平台脚本包装配到实例）
  ├─ events/      直播事件总线
  ├─ automation/  自动化处理器契约与注册表
  ├─ instances/   监控实例生命周期（创建/删除/暂停/恢复/登录态，状态机）
  └─ db/          Drizzle + SQLite（schema.ts + 迁移）
packages/shared/  公共类型、Zod 配置 schema、工具函数（前后端共享）
docs/             架构、技术决策、领域模型
docker/           Dockerfile 与 compose
```

新增模块时先判断归属：平台差异 → `platforms/`；事件 → `events/`；自动化能力 → `automation/`；数据表 → `core/src/db/schema.ts` 并生成迁移。避免为追求目录数量新建顶层包。

## 5. 核心业务概念

- **监控实例（MonitorInstance）**：最小运行单元 = 一个平台账号 + 一个直播间 + 一个独立 BrowserContext（登录态独立）；创建时指定平台、直播间 URL、刷新间隔（`refreshIntervalSec`）。
- **运行状态（InstanceRunStatus）**：`initializing（浏览器初始化）→ created（未登录）→ logging_in（扫码中）→ running ⇄ paused/stopped（同语义）`，`running/paused → login_expired（登录失效，停自动刷新并停页）`；**注销登录**：`logging_in/running/paused/stopped/error → created`（清 storageState 登录态与会话，不落盘）；迁移合法性在 `MonitorInstanceManager` 中校验。
- **暂停语义**（InstanceRunner 执行）：暂停整个实例——停止定时刷新并释放 BrowserContext（登录态落盘，页面会话关闭，开播中功能随之停止），不按开播状态区分；恢复则重建会话并重新导航到直播间。暂停/停止/错误/未登录/登录失效均不持有 BrowserContext（登录与运行才按需创建）。
- **开播状态（LiveStatus）**：`unknown / live / offline`，由 hook 脚本检测（request 优先 + DOM 兜底），与运行状态无关。
- **统一事件（LiveEvent）**：`kind + instanceId + timestamp + payload`，是平台脚本与自动化之间的唯一语言；登录二维码/扫码结果经 WebSocket 同步前端。
- **平台脚本包（PlatformScriptPack）**：每平台一个目录，含 `login`（登录/二维码/登录失效识别）、`hook`（开播判定、消息监听）、`reply`（发弹幕）三份脚本；模板 `platforms/template/`。
- **登录流程**：`login/flow.ts` 编排——进登录页 → 轮询捕获二维码（自动刷新即重发事件）→ 扫码成功取用户名 / 失败提示前端。
- **AutomationHandler**：`name + interestedKinds + handle(event)`，按事件类型订阅分发；回复动作经平台 `reply` 脚本执行。
- **平台配置（platformConfig）**：结构随平台而异（Zod schema / 默认值在 `packages/shared/src/automation/`），JSON 存于实例行，API 边界校验；AI 开关依赖**程序设置**的 AI 配置（`isAiConfigured`）。AI 开启时实例只**选择**程序设置中的提示词模板（`promptTemplateId`），不提供实例级提示词编辑（D13）。
- **程序设置（AppSettings）**：与平台无关，单行 JSON 存 `app_settings`——AI 开关/请求 URL/请求类型/Token/maxContext/模型 + 六类提示词模板库（欢迎/感谢点赞/感谢礼物/感谢关注/感谢分享/回复）；设置页 `/settings`。

详细实体关系见 `docs/domain-model.md`。

## 6. 重要技术决策（详见 docs/decisions.md）

1. **better-sqlite3 13（N-API + 内置预编译产物）**：无需 MSVC、无需 `electron-rebuild`，Node 与 Electron 通用。不要换回需要按 ABI 重编译的驱动。
2. **后端 TS 编译为 CommonJS**（`module: commonjs`）：Electron 主进程最稳妥的运行方式；相对导入不写 `.js` 后缀。
3. **桌面端内嵌 Fastify**：发布物只需 Electron 运行时；Docker 端用 `apps/server/src/standalone.ts` 独立启动。
4. **UI 与 API 同源**：开发期 Vite 代理 `/api`、`/ws` 到后端端口（默认 3789）；生产由 Fastify 托管 `apps/ui/dist` 并做 SPA 回退。
5. **pnpm 12 配置位置**：workspace 与构建脚本白名单（`allowBuilds`）写在 `pnpm-workspace.yaml`，不是 package.json 的 `pnpm` 字段。
6. **Drizzle 迁移在 createDb() 启动时自动执行**，迁移 SQL 位于 `packages/core/drizzle/`，发布时必须随包携带。
7. **Chromium 分发**：桌面端首次运行时下载；Docker 端构建期下载进镜像（已写入 Dockerfile，桌面端下载机制待实现）。
8. **浏览器会话（D17，取代旧 Profile 策略）**：单 Chromium + BrowserContext 隔离；登录态经 storageState 落盘（`data/logins/<instanceId>.json`）；Context 按需创建（登录/运行）与释放（暂停/错误/未登录/登录失效），无活跃 Context 时关闭 Chromium。旧 Profile 目录（`data/profiles/<instanceId>`）仅作一次性迁移来源。
9. **打包与更新**：最终采用 electron-builder（Windows ZIP 绿色免安装）；**暂不实现自动更新**，不引入 electron-updater。发布经 tag（`vX.Y.Z`）触发的 GitHub Actions（`.github/workflows/release-windows.yml`）构建并挂到 GitHub Release，说明正文附本次变更记录（D30）。
10. **AI 请求接口平台无关、通用**（用户规范）：`AiClient` 只负责发请求与解析响应，**不做历史裁剪等业务策略**；上下文裁剪等策略由实例层按实例配置（如「最大历史消息数」）处理后再调用（`trimChatHistory`）。
11. **提示词 = 系统提示词 + 用户提示词**（D19）：每类 `{ systemPrompt, userPrompt }`；用户提示词是事件数据模板（`{key}` 占位符 + `[...]` 可选段）；默认值内置在程序设置，新建实例拷贝、**运行时一律读实例配置**，事件装配（`event-message.ts`）不内置提示词正文。
12. **发送队列与模板语义**（D21）：发送经 `SendQueue` 串行/节流（500ms），容量=实例「最大消息队列」（1-10）超出丢最旧；消息模板允许全空（空则触发不发送、事件日志照常）；实例配置的提示词/消息模板只拷贝设置、不造默认内容（缺省 `''`/`[]`）。
13. **API 端口与访问令牌**（D29）：`LB_API_PORT` 支持固定值或区间随机（`resolveApiPort`）；桌面发布版默认 `40000-40999` 随机端口 + 启动生成 `LB_API_TOKEN` 门禁（`x-livebuddy-token` 头或 `lb_token` Cookie，`?token=` 换 HttpOnly Cookie 后 302），浏览器直连被拒；开发模式固定 3789 且无令牌。

## 7. 编码规范

- TypeScript 严格模式；禁止 `any`（ESLint 对 `@typescript-eslint/no-explicit-any` 为 warn，不要新增）。
- 命名：文件/函数 camelCase，类型/类 PascalCase，数据库表 snake_case（Drizzle 映射为 camelCase 字段）。
- 相对导入不加扩展名（CJS 编译目标）；包间引用用包名（`@livebuddy/shared` 等）。
- 注释只写「为什么」；中文注释与文档，标识符用英文。
- 提交前必须通过：`pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm build`。
- 新增依赖前先检查是否与现有库功能重复，并核对 peerDependencies；禁止引入第 3 节列出的禁用基础设施。
- 环境变量统一在 `packages/shared/src/config.ts` 的 Zod schema 中声明，并同步 `.env.example`。
- 界面卡片**不使用 `card-head` 表头**（卡片标题/描述属多余信息，左侧导航已表达位置；功能开关放「启用」设置行；2026-11 用户规范，后续不要再加）。
- **测试直播间只用用户创建的实例**（或其实例中的直播间）：无可用实例/直播间时**中断任务并向用户反馈**，不得继续；**严禁使用随机直播间或从 DOM/页面抓取的直播间进行测试**（2026-11 用户规范）。

## 8. 开发和验证命令

```bash
pnpm install              # 安装依赖（Windows 首次需可用的网络/镜像，见 .npmrc）
pnpm dev                  # 桌面开发：Vite(5173) + Electron（内嵌 Fastify 3789）
pnpm dev:server           # 仅后端（等价 Docker 运行方式，tsx 热重载）
pnpm dev:ui               # 仅前端
pnpm dev:ts               # TS 增量编译监听（改 packages/* 时开着）
pnpm build:ts             # 编译 shared/core/server/desktop（tsc -b）
pnpm build                # 全量构建（含前端产物 apps/ui/dist）
pnpm typecheck            # 类型检查（tsc -b + vue-tsc）
pnpm lint                 # ESLint
pnpm format               # Prettier 格式化
pnpm --filter @livebuddy/core db:generate   # 修改 schema 后生成迁移（必须提交生成的 SQL）
pnpm --filter @livebuddy/desktop package:win   # 打 Windows 免安装 ZIP（产物在 apps/desktop/release/）
```

发布：推送 `vX.Y.Z` 格式 tag 触发 `.github/workflows/release-windows.yml`（构建 ZIP → GitHub Release 附变更记录）。

一次性验证（冒烟）：

1. `pnpm typecheck && pnpm lint && pnpm build`
2. Fastify：`node apps/server/dist/standalone.js` 后 `GET /api/health` 应返回 200
3. Playwright：`node -e "require('playwright').chromium.launch().then(b=>{console.log(b.version());return b.close()})"`（需先 `pnpm --filter @livebuddy/core exec playwright install chromium`）
4. 桌面：`pnpm dev` 应出现 Vite ready、Electron 窗口、以及 `Server listening at http://127.0.0.1:3789`

## 9. 禁止擅自变更的设计约束

- 不得更换第 2 节技术栈（换库须先在 `docs/decisions.md` 记录理由并获得用户确认）。
- 不得把业务逻辑写进 `apps/desktop`。
- 不得绕过平台脚本包直接解析平台页面；新平台 = 复制 `platforms/template/` 实现三份脚本并注册，不得在编排层写平台特判。
- 不得合并运行状态与开播状态。
- 不得让多个实例共用 BrowserContext / 登录态；不得改回「一实例一 Chromium 进程」的旧模型。
- 不得引入自动更新逻辑（用户明确暂不实现）。
- 不得引入用户体系、云同步、消息队列、微服务。
- 不得把登录凭据、Cookie、Profile 写入 Git（见 .gitignore）。
- 不得跳过迁移直接改数据库结构；不得手工改 `packages/core/drizzle/` 里已生成的 SQL（重新生成）。

## 10. 当前未实现 / 已知风险（如实告知，不要假设已完成）

- 平台脚本：**douyin 的 login（扫码登录）、hook 消息/事件捕获解析、reply 发送弹幕均已实现**（D11/D14 捕获解析；D20 发送=真实输入驱动 DOM，真发已验证）；登录失效识别走 request 数据（`isLoginExpired`）；**自动化处理器的执行（欢迎/点赞/礼物/对话）待定稿**；其他全部平台尚未实现。
- douyin 页面改版会使登录选择器失效（fail-fast 抛错/返回 null），需回归 `platforms/douyin/login.ts`。
- **运行时编排已实现**（D16/D17，`runtime/instance-runner.ts`）：BrowserContext 按需创建/释放（登录与运行持有，暂停/错误/未登录/登录失效释放，无活跃 Context 时关闭 Chromium）、按间隔刷新网页、开播功能入口、直播间关闭事件回环、登录失效停刷。
- 扫码登录全流程已真机验证（二维码展示/过期自动刷新/扫码/跳转成功/用户名提取/登录态保活）；`tools/login-lab.cjs` 是人工扫码测试工具。
- 登录态经 storageState（cookies+localStorage）持久化，不含 IndexedDB / Service Worker 存储；若平台会话依赖这些存储可能掉登录（抖音 cookies 保活已覆盖）。旧版 Profile 在首次重建会话时自动一次性迁移。
- 发送类自动化处理器**已实现**：欢迎/点赞/感谢礼物/感谢关注/感谢分享/轮播/AI 对话（D14/D21/D25）；主播指令 `/stop`（uid 判主播 → 置暂停 + 运行日志注明由主播暂停，D25）已实现、待真机验证。**平台配置与程序设置的输入/显示/保存已实现**（D12/D13）。实例创建为**弹窗**、实例配置为设置页（D15）；「关于」在设置页内。
- 实例日志的清理/滚动策略未定。
- 完整管理后台页面（界面只有总览与关于两个骨架页）。
- 打包链路已落地（D9/D30：`pnpm --filter @livebuddy/desktop package:win`，本地冒烟通过——迁移建库/令牌门禁/界面加载）；tag 触发的 GitHub Actions 发布工作流**尚未在 CI 实跑**（首推 tag 时验证）。
- 桌面端「首次运行下载 Chromium」机制未实现（策略见 D7）。
- Docker 镜像（Dockerfile 已含构建期下载 Chromium，但未在 CI 中构建验证）。
- 持久化日志仅覆盖生命周期与登录节点事件（`LogRecorder` → `instance_logs`）；消息流水日志未实现。
- **待办（配合请求）**：礼物 giftId 字段号校准（需在直播间送一个 1 钻礼物后抓包，完成后礼物按 id 精确取价）；皮肤面板侧数据源定位（需打开皮肤选择器观察请求）。数据源与已知坑见 `docs/douyin-data-sources.md`。
