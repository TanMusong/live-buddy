# 架构说明

> 本文描述**已建立**的骨架架构。未实现的部分会明确标注。

## 1. 总体形态

LiveBuddy 采用**模块化单体**：一套业务核心、一套 API、一套界面，由两种运行形态共享：

```mermaid
flowchart LR
  subgraph 桌面端["Windows 桌面端（Electron）"]
    W[Electron 窗口 / 托盘]
  end
  subgraph Docker 端["Docker 端"]
    B[浏览器访问]
  end
  W --> S[Fastify API :3789]
  B --> S
  S --> C[packages/core 业务核心]
  C --> P[Playwright / Chromium]
  C --> DB[(SQLite)]
  U[Vue 3 管理界面] -->|HTTP / WS| S
```

- **桌面端**：Electron 主进程启动 Fastify（内嵌），窗口加载界面；关闭窗口隐藏到托盘。业务逻辑不在 Electron 层。
- **Docker 端**：`apps/server/src/standalone.ts` 独立启动 Fastify，并托管 `apps/ui/dist` 静态文件；浏览器直接访问。
- 两端数据目录互相独立（`LB_DATA_DIR`）。

## 2. 分层与依赖方向

```mermaid
flowchart TD
  UI[apps/ui Vue 界面] -->|HTTP/WebSocket| SRV[apps/server Fastify]
  DESK[apps/desktop Electron] --> SRV
  DESK --> CORE[packages/core 业务核心]
  SRV --> CORE
  CORE --> SHARED[packages/shared 公共类型]
  UI --> SHARED
  CORE --> PW[Playwright]
  CORE --> DB[SQLite / Drizzle]
```

规则：

- 依赖只允许向下（ui/server/desktop → core → shared），`shared` 不依赖任何人。
- `apps/desktop` 允许依赖 `apps/server`（复用 `buildApp()`），不允许包含业务规则。

## 3. 业务核心内部结构

```mermaid
flowchart LR
  subgraph core[packages/core]
    IM[instances 实例生命周期]
    BM[browser 浏览器实例管理]
    LF[login 登录流程编排]
    SC[scripts 实例脚本装配]
    PR[platforms 平台脚本包<br/>每平台 login/hook/reply]
    EB[events 事件总线]
    AU[automation 自动化处理器]
    DBM[db SQLite/Drizzle]
  end
  SC -->|装配| PR
  LF --> SC
  PR -->|统一事件| EB
  EB --> AU
  IM --> BM
  IM --> DBM
  LF --> EB
```

- **platforms**：每平台一个目录（`platforms/<id>/{login,hook,reply}.ts`），模板见 `platforms/template/`。契约：`login`（二维码捕获/扫码结果/登录失效识别）、`hook`（开播判定、消息监听）、`reply`（发弹幕）。真实平台实现**尚未提供**。
- **login**：`startLoginFlow()` 跨平台编排登录——打开登录页、轮询捕获二维码（检测自动刷新并同步前端）、等待扫码结果、取用户名。
- **scripts**：`InstanceScriptRuntime` 把脚本包装配到实例（bind/unbind），即「实例注入脚本」。
- **events**：`LiveEventBus`，事件结构 `{ kind, instanceId, timestamp, payload }`。
- **automation**：`AutomationHandler` 契约 + 注册表。欢迎/感谢/轮播/AI 处理器**尚未实现**。
- **browser**：单 Chromium 进程 + 按需 BrowserContext（实例间数据隔离），登录态 storageState 落盘 `data/logins/<instanceId>.json`；无活跃 Context 时关闭 Chromium（D17）。
- **instances**：实例 CRUD 与状态机（含登录态 created/logging_in/login_expired；运行态与开播状态分字段）。
- **db**：`createDb()` 启动时自动执行 `packages/core/drizzle/` 迁移。

## 4. 请求与事件流（目标形态）

1. 用户创建实例（平台、直播间 URL、刷新间隔）→ 实例为「未登录」。
2. 启动登录：无头浏览器进入平台登录主页，登录脚本捕获二维码 → 事件 `login.qr_ready`/`login.qr_refreshed` 经 WebSocket 同步前端；扫码成功取用户名、失败提示前端。
3. 登录成功后按刷新间隔重复刷新直播间，hook 脚本依据 HTML 判定开播状态与登录失效（失效 → `login_expired` 并暂停刷新）。
4. 事件进入 `LiveEventBus`；`AutomationRegistry` 分发给欢迎/感谢/轮播/AI 等处理器，处理器经 `reply` 脚本执行发送。

目前 2–4 步的**网页处理逻辑均未实现**（平台脚本为桩），已就绪的是登录编排、事件通道、状态机与装配框架。

## 5. API 契约（已实现部分）

| 方法 | 路径             | 说明                                                       |
| ---- | ---------------- | ---------------------------------------------------------- |
| GET  | `/api/health`    | 健康检查 `{ status, name, version, uptimeMs }`             |
| GET  | `/api/instances` | 实例列表                                                   |
| POST | `/api/instances` | 创建实例（Zod 校验，可选 `refreshIntervalSec`，201）       |
| GET  | `/ws`            | WebSocket：推送统一事件（登录二维码/扫码结果、状态变化等） |

错误响应统一为 `{ error, message }`；校验失败 400，未捕获错误 500。

## 6. 配置与数据

- 环境变量由 `packages/shared/src/config.ts`（Zod）解析，示例见 `.env.example`。
- 持久化目录（`LB_DATA_DIR`，默认 `./data`）：
  - `livebuddy.db` — SQLite（WAL）
  - `logins/<instanceId>.json` — 实例登录态（storageState）
  - `profiles/<instanceId>.migrated/` — 旧版浏览器 Profile（一次性迁移后的归档）
  - `logs/` — 日志（预留，尚未写入）

## 7. 构建与运行拓扑

- `tsc -b` 按项目引用顺序编译：shared → core → server → desktop（CommonJS 产物）。
- `apps/ui` 由 Vite 单独构建（ESM 产物），通过 workspace 包名引用 `@livebuddy/shared`。
- 开发态：Vite(5173) 代理 `/api`、`/ws` 到 Fastify(3789)；Electron 加载 5173。
- 生产态：Fastify 托管 `apps/ui/dist`（SPA 回退），Electron 加载 `http://127.0.0.1:3789`，Docker 同理。
