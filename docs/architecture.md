# 架构说明

> 描述当前已落地的系统架构与模块边界。

## 1. 总体形态

采用**模块化单体**：一套业务核心、一套 API、一套界面，由两种运行形态共享：

```mermaid
flowchart LR
  subgraph 桌面端["Windows 桌面端（Electron）"]
    W[Electron 窗口 / 托盘]
  end
  subgraph Docker 端["Docker 端"]
    B[浏览器访问]
  end
  W --> S[Fastify API<br/>发布版 40000-40999 + 令牌门禁<br/>开发/Docker 3789]
  B --> S
  S --> C[packages/core 业务核心]
  C --> P[Playwright / Chromium]
  C --> DB[(SQLite)]
  U[Vue 3 管理界面] -->|HTTP / WS| S
```

- **桌面端**：Electron 主进程启动内嵌 Fastify，窗口加载界面；关闭窗口隐藏到托盘。业务逻辑不在 Electron 层。发布版默认在 `40000-40999` 随机端口监听并启用 `LB_API_TOKEN` 门禁（D29）。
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
    RT[runtime 运行时编排与配置缓存]
    BM[browser 浏览器与环境组件]
    LF[login 登录流程编排]
    SC[scripts 实例脚本装配]
    PR[platforms 平台脚本包<br/>每平台 login/hook/reply]
    EB[events 事件总线]
    AU[automation 自动化处理器与发送队列]
    AI[ai 通用 AI 客户端]
    DBM[db SQLite/Drizzle]
  end
  SC -->|装配| PR
  LF --> SC
  RT --> SC
  RT --> BM
  PR -->|统一事件| EB
  EB --> AU
  AU --> AI
  IM --> BM
  IM --> DBM
  LF --> EB
```

- **platforms**：每平台一个目录（`platforms/<id>/{login,hook,reply}.ts`），模板见 `platforms/template/`。契约：`login`（二维码捕获/扫码结果/登录失效识别）、`hook`（开播判定、消息监听）、`reply`（发弹幕）。`platforms/douyin/` 三份脚本均已实现。
- **login**：`startLoginFlow()` 跨平台编排登录——打开登录页、轮询捕获二维码（检测自动刷新并同步前端）、等待扫码结果、取用户名；支持取消与注销登录。
- **runtime**：`InstanceRunner` 按实例刷新间隔监测开播状态、进入消息监听、处理下播回环与登录失效停刷；`RuntimeConfigCache` 缓存实例与程序设置并在变更时失效。
- **events**：`LiveEventBus`，事件结构 `{ kind, instanceId, timestamp, payload }`。
- **automation**：`AutomationHandler` 契约 + 注册表 + `SendQueue`（串行 500ms 节流）+ `AiClient`。已实现欢迎、点赞、感谢礼物、感谢关注、感谢分享、轮播、对话与主播指令 `/stop` 处理器。
- **browser**：单 Chromium 进程 + 按需 `BrowserContext`（实例间数据隔离），登录态 storageState 落盘 `data/logins/<instanceId>.json`；无活跃 Context 时关闭 Chromium（D17）。`EnvironmentService` 负责检测 Chromium 并在缺失时按需下载（D31）。
- **instances**：实例 CRUD 与状态机（含 `initializing`/`created`/`logging_in`/`login_expired`/`pausedBy`；运行态与开播状态分字段）。
- **db**：`createDb()` 启动时自动执行 `packages/core/drizzle/` 迁移。

## 4. 请求与事件流

1. 用户创建实例（平台、直播间地址、刷新间隔）→ 实例为 `initializing` → `created`（未登录）。
2. 启动登录：按需创建 `BrowserContext` 进入平台登录页，登录脚本捕获二维码 → 事件 `login.qr_ready`/`login.qr_refreshed` 经 WebSocket 同步前端；扫码成功取用户名并进入 `running`，失败退回 `created`。
3. 运行中未开播时按刷新间隔刷新直播间，hook 脚本优先依据 request 数据判定开播状态与登录失效（DOM 兜底）；登录失效转 `login_expired` 并释放会话。
4. 开播后 hook 脚本监听 IM 消息流（WS 实时推送 + `im/fetch` 历史批，DOM 兜底），统一事件进入 `LiveEventBus`；`AutomationRegistry` 分发给各处理器，经 `SendQueue` 串行节流后由 `reply` 脚本发送。

## 5. API 契约

发布版启用 `LB_API_TOKEN` 门禁（请求头 `x-livebuddy-token` 或 `lb_token` Cookie，`?token=` 换取 HttpOnly Cookie 后 302）。

| 方法           | 路径                              | 说明                                                         |
| -------------- | --------------------------------- | ------------------------------------------------------------ |
| GET            | `/api/health`                     | 健康检查 `{ status, name, version, uptimeMs }`               |
| GET / PUT      | `/api/settings`                   | 读取 / 保存程序设置（AI 配置、六类提示词、五类默认消息模板） |
| POST           | `/api/settings/test-ai`           | 测试 AI 接口连通性                                           |
| GET            | `/api/platforms`                  | 已注册平台列表                                               |
| GET / POST     | `/api/instances`                  | 实例列表 / 创建实例（Zod 校验，201）                         |
| PATCH / DELETE | `/api/instances/:id`              | 更新基础信息 / 删除实例（204）                               |
| GET / PUT      | `/api/instances/:id/config`       | 读取 / 保存实例平台配置                                      |
| GET            | `/api/instances/:id/avatar`       | 主播头像（服务端缓存代理）                                   |
| POST           | `/api/instances/:id/login`        | 启动扫码登录（202）                                          |
| POST           | `/api/instances/:id/login/cancel` | 取消登录                                                     |
| POST           | `/api/instances/:id/logout`       | 注销登录                                                     |
| POST           | `/api/instances/:id/pause`        | 暂停实例                                                     |
| POST           | `/api/instances/:id/resume`       | 恢复实例                                                     |
| POST           | `/api/instances/:id/send`         | 手动发送弹幕（仅开播中的运行实例）                           |
| GET            | `/api/instances/:id/logs`         | 单实例日志（支持 `channel=lifecycle\|event`）                |
| GET            | `/api/logs`                       | 全局最近运行日志                                             |
| GET            | `/api/metrics`                    | 状态页 CPU / 内存指标快照                                    |
| GET            | `/api/environment`                | 环境组件（Chromium）状态                                     |
| POST           | `/api/environment/download`       | 启动环境组件下载（进度经 WS 推送）                           |
| GET            | `/ws`                             | WebSocket：推送统一事件与环境下载进度                        |

错误响应统一为 `{ error, message }`；校验失败 400，未捕获错误 500。

## 6. 配置与数据

- 环境变量由 `packages/shared/src/config.ts`（Zod）解析，示例见 `.env.example`。
- 持久化目录（`LB_DATA_DIR`，默认 `./data`）：
  - `livebuddy.db` — SQLite（WAL，含 `app_settings`、`instances`、`instance_logs`）
  - `logins/<instanceId>.json` — 实例登录态（storageState）
  - `avatars/` — 主播头像本地缓存

## 7. 构建与运行拓扑

- `tsc -b` 按项目引用顺序编译：shared → core → server → desktop（CommonJS 产物）。
- `apps/ui` 由 Vite 单独构建（ESM 产物），通过 workspace 包名引用 `@livebuddy/shared`。
- 开发态：Vite(5173) 代理 `/api`、`/ws` 到 Fastify(3789)；Electron 加载 5173。
- 生产态：Fastify 托管 `apps/ui/dist`（SPA 回退）；桌面发布版在 `40000-40999` 随机端口监听并经 `?token=` 引导加载，Docker 端默认监听 `3789`。
