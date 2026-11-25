# 领域模型

> 描述核心业务概念、实体及其关系。表结构以 `packages/core/src/db/schema.ts` 为准，本文与之一致。

## 1. 概念总览

```mermaid
erDiagram
  MONITOR_INSTANCE ||--o{ INSTANCE_LOG : "产生"
  MONITOR_INSTANCE }o--|| PLATFORM_SCRIPT_PACK : "装配脚本包"
  MONITOR_INSTANCE ||--|| BROWSER_PROFILE : "独占"
  MONITOR_INSTANCE ||--o{ LIVE_EVENT : "产生"
  LIVE_EVENT ||--o{ AUTOMATION_HANDLER : "被…消费"
  PLATFORM_SCRIPT_PACK ||--|| LOGIN_SCRIPT : "login"
  PLATFORM_SCRIPT_PACK ||--|| HOOK_SCRIPT : "hook"
  PLATFORM_SCRIPT_PACK ||--|| REPLY_SCRIPT : "reply"
```

## 2. 核心概念

### 监控实例（MonitorInstance）

最小运行单元：**一个平台账号 + 一个直播间 + 一个独立 BrowserContext（登录态独立）**。

| 字段                  | 说明                                                 |
| --------------------- | ---------------------------------------------------- |
| id                    | UUID                                                 |
| name                  | 展示名                                               |
| platform              | 平台脚本包 id（`platforms/` 下目录名）               |
| roomUrl               | 直播间地址                                           |
| refreshIntervalSec    | 直播间自动刷新间隔（秒，默认 30）                    |
| accountLabel          | 平台账号展示名（可手动填写）                         |
| loginUsername         | 登录成功后从平台获取的用户名                         |
| platformConfig        | 平台配置（JSON，结构随平台而异，见「平台配置」一节） |
| runStatus             | 实例运行状态（见下）                                 |
| liveStatus            | 直播间开播状态（见下）                               |
| createdAt / updatedAt | ISO 时间串                                           |

### 运行状态 vs 开播状态（必须分开）

界面展示为**组合状态**（用户规范）：未登录 / 暂停 / 运行且直播中 / 运行且未开播 / 登录失效 / 错误——存储与事件层面两者仍分开管理。

```mermaid
stateDiagram-v2
  [*] --> created: 创建（平台/房间/刷新间隔）
  created --> logging_in: 启动登录（展示二维码）
  logging_in --> running: 扫码成功（记录用户名）
  logging_in --> created: 扫码失败（提示前端）
  running --> paused: 暂停
  paused --> running: 恢复
  running --> login_expired: 刷新时检测到登录失效
  paused --> login_expired: 刷新时检测到登录失效
  login_expired --> logging_in: 重新登录
  running --> error: 出错
  paused --> error: 出错
  error --> logging_in: 重新登录
  error --> running: 重试
  created --> stopped: 停止
  logging_in --> stopped: 停止
  running --> stopped: 停止
  paused --> stopped: 停止
  login_expired --> stopped: 停止
  error --> stopped: 停止
  stopped --> [*]
```

- **runStatus（实例生命周期）**：`created（未登录）/ logging_in（登录中）/ running / paused / login_expired（登录失效）/ error / stopped`，合法迁移见 `packages/core/src/instances/manager.ts`。
- **liveStatus（直播间客观状态）**：`unknown / live / offline`，由平台 hook 脚本检测写入，**不参与**运行状态机。
- **暂停语义**（由运行时编排执行）：暂停整个实例——释放页面会话并停止定时刷新，不按开播状态区分。
- **登录失效**：自动刷新时由 hook 脚本依据 HTML 判断，实例转 `login_expired` 并暂停自动刷新，需重新登录。

### 登录流程（跨平台编排）

1. 实例启动登录：服务打开无头浏览器进入平台登录主页（`login.loginUrl`）。
2. 登录脚本 `captureQrCode` 捕获网页登录二维码，编排层发 `login.qr_ready` 事件，前端展示。
3. 编排层按周期轮询二维码：网页二维码自动刷新时（fingerprint 变化）发 `login.qr_refreshed`，同步前端更新展示。
4. 用户扫码后，`waitScanResult` 判定结果：
   - 成功（自动跳转）：取登录用户名写入实例（`loginUsername`），发 `login.succeeded`，实例进入 `running`；
   - 失败（页面提示）：发 `login.failed`（含原因），向前端提示，实例退回 `created` 可重试。

编排代码在 `packages/core/src/login/flow.ts`；网页细节全部由平台 login 脚本实现。

### 平台脚本包（PlatformScriptPack）

每个平台一个独立目录（`packages/core/src/platforms/<id>/`），包含三份脚本：

| 脚本       | 职责                                                   |
| ---------- | ------------------------------------------------------ |
| `login.ts` | 登录主页、二维码捕获、扫码结果判定、登录失效识别       |
| `hook.ts`  | 打开直播间、依据 HTML 判定开播、监听消息并产出统一事件 |
| `reply.ts` | 在直播间发送弹幕/回复                                  |

模板目录 `platforms/template/` 是新平台的样板；`platforms/douyin/` 已实现 login（扫码登录），hook/reply 仍为桩（**直播间网页处理逻辑尚未实现**）。

### 统一事件（LiveEvent）

```
{ kind, instanceId, timestamp, payload }
```

| kind                    | payload                              | 来源                               |
| ----------------------- | ------------------------------------ | ---------------------------------- |
| instance.status_changed | runStatus                            | 实例管理器                         |
| live.status_changed     | liveStatus                           | hook 脚本检测                      |
| login.qr_ready          | image                                | 登录编排                           |
| login.qr_refreshed      | image                                | 登录编排（二维码自动刷新）         |
| login.succeeded         | username                             | 登录编排                           |
| login.failed            | reason                               | 登录编排                           |
| login.expired           | —                                    | 刷新检测到登录失效                 |
| chat.message            | user, content, level                 | hook 解析聊天行（已实现）          |
| viewer.joined           | user, level                          | hook 解析进场（普通/高等级合并）   |
| like.received           | user, count                          | hook 解析点赞（已实现）            |
| gift.received           | user, giftName, count, value, giftId | hook 解析礼物 + 图鉴富化（已实现） |
| automation.executed     | handler, action                      | 自动化处理器（未实现）             |
| error                   | message                              | 任意模块                           |

事件经 WebSocket 推送给前端（登录二维码展示依赖此通道）。

### 自动化处理器（AutomationHandler）

契约：`name` + `interestedKinds` + `handle(event)`。规划中的处理器（均未实现）：欢迎观众、感谢礼物、轮播消息、AI 自动回复。回复动作通过平台 `reply` 脚本的 `sendChat` 执行；AI 形态与轮播调度设计待用户安排。

### 实例脚本运行环境（InstanceScriptRuntime）

把实例所属平台的脚本包装配到该实例（bind / get / unbind），即「实例注入脚本」的落点；不包含网页处理逻辑。

### 平台配置（platformConfig）

结构随平台而异，由对应平台的 Zod schema 约束（`packages/shared/src/automation/`）。抖音配置（D12）：

| 模块         | 字段                                                                                  |
| ------------ | ------------------------------------------------------------------------------------- |
| 欢迎消息     | 开关；冷却时间、等级门槛、AI 开关、消息模板数组+选取方式（随机/顺序）、提示词模板选择 |
| 点赞消息     | 开关；冷却时间、AI 开关、消息模板数组+选取方式、提示词模板选择                        |
| 感谢礼物消息 | 同点赞消息                                                                            |
| 轮播消息     | 开关；间隔条件（时间/消息数，至少一项）+ 对应数值、消息模板数组+选取方式              |
| 对话         | 开关；触发方式（AI / Webhook）；AI 触发时选择回复提示词模板                           |

消息组内 AI 关闭时用模板数组（支持 `{user}` 占位符），AI 开启时**只允许选择**程序设置中定义的提示词模板（`promptTemplateId`，不提供实例级编辑，D13）；两组字段都保存。AI 开关依赖程序设置中的 AI 配置（未配置时界面禁用）。当前只实现配置的输入/显示/保存，**自动化执行尚未应用配置**。

### 程序设置（AppSettings）

与平台无关，单行 JSON 存 `app_settings` 表（D13）：

- **AI 配置**：AI 开关、request url、request type（`openai / anthropic / custom`）、token、maxContext、模型。AI 可用条件 = 开关开启且 url/token/model 均非空。
- **提示词模板库**：四类——欢迎 / 感谢点赞 / 感谢礼物 / 回复，每类多条 `{ id, label, prompt }`；实例按模块选择对应类别的模板，对话（AI 触发）选「回复」类。

### 实例日志（InstanceLogEntry）

`id / instanceId / level / message / createdAt`，表 `instance_logs` 已建。`LogRecorder` 订阅事件总线，记录生命周期与登录节点事件（创建、状态变更、开播状态变更、扫码/登录成功/失败/失效），供「最近运行日志」面板展示；实例删除时日志随外键级联清理。

## 3. 数据表

- `instances`：实例主表（含 `refresh_interval_sec`、`login_username`、`auto_reply_enabled`）。
- `instance_logs`：实例日志，外键级联删除。

SQLite 单文件（`data/livebuddy.db`，WAL 模式）；实例登录态（storageState）在 `data/logins/<id>.json`（旧版 Profile 目录 `data/profiles/<id>/` 仅迁移来源，迁移后改名 `.migrated`），与数据库分离。
