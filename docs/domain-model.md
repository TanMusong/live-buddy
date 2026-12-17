# 领域模型

> 描述核心业务概念、实体及其关系。表结构以 `packages/core/src/db/schema.ts` 为准，本文与之一致。

## 1. 概念总览

```mermaid
erDiagram
  MONITOR_INSTANCE ||--o{ INSTANCE_LOG : "产生"
  MONITOR_INSTANCE }o--|| PLATFORM_SCRIPT_PACK : "装配脚本包"
  MONITOR_INSTANCE ||--o| BROWSER_CONTEXT : "按需持有（storageState 持久化）"
  MONITOR_INSTANCE ||--o{ LIVE_EVENT : "产生"
  LIVE_EVENT ||--o{ AUTOMATION_HANDLER : "被…消费"
  PLATFORM_SCRIPT_PACK ||--|| LOGIN_SCRIPT : "login"
  PLATFORM_SCRIPT_PACK ||--|| HOOK_SCRIPT : "hook"
  PLATFORM_SCRIPT_PACK ||--|| REPLY_SCRIPT : "reply"
```

## 2. 核心概念

### 监控实例（MonitorInstance）

最小运行单元：**一个平台账号 + 一个直播间 + 一个独立 BrowserContext（登录态独立）**。

| 字段                  | 说明                                                      |
| --------------------- | --------------------------------------------------------- |
| id                    | UUID                                                      |
| name                  | 展示名                                                    |
| platform              | 平台脚本包 id（`platforms/` 下目录名）                    |
| roomId                | 直播间房间号（入库前归一化，链接按需现拼）                |
| roomTitle             | 直播间名称（`room/web/enter` 观测，开播时展示）           |
| refreshIntervalSec    | 直播间自动刷新间隔（秒，默认 30）                         |
| accountLabel          | 平台账号展示名（可手动填写）                              |
| loginUsername         | 登录成功后从平台获取的用户名                              |
| platformConfig        | 平台配置（JSON，结构随平台而异，见「平台配置」一节）      |
| runStatus             | 实例运行状态（见下）                                      |
| liveStatus            | 直播间开播状态（见下）                                    |
| pausedBy              | 暂停来源：`host`=主播指令（`/stop`）暂停；`null`=用户暂停 |
| createdAt / updatedAt | ISO 时间串                                                |

### 运行状态 vs 开播状态（必须分开）

界面展示为**组合状态**（用户规范）：未登录 / 暂停 / 主播暂停 / 正在执行 / 待机 / 登录失效 / 错误——存储与事件层面两者仍分开管理。

```mermaid
stateDiagram-v2
  [*] --> initializing: 创建实例
  initializing --> created: 初始化完成
  initializing --> error: 初始化失败
  initializing --> stopped: 停止
  created --> logging_in: 启动登录
  created --> error: 出错
  created --> stopped: 停止
  logging_in --> running: 扫码成功
  logging_in --> created: 扫码失败 / 取消登录 / 注销登录
  logging_in --> stopped: 停止
  running --> paused: 暂停（用户或主播 /stop）
  running --> login_expired: 刷新检测到登录失效
  running --> created: 注销登录
  running --> error: 出错
  running --> stopped: 停止
  paused --> running: 恢复
  paused --> login_expired: 刷新检测到登录失效
  paused --> created: 注销登录
  paused --> error: 出错
  paused --> stopped: 停止
  login_expired --> logging_in: 重新登录
  login_expired --> stopped: 停止
  error --> logging_in: 重新登录
  error --> running: 重试
  error --> created: 注销登录
  error --> stopped: 停止
  stopped --> running: 恢复
  stopped --> login_expired: 检测到登录失效
  stopped --> error: 出错
  stopped --> created: 注销登录
```

- **runStatus（实例生命周期）**：`initializing / created / logging_in / running / paused / login_expired / error / stopped`，合法迁移见 `packages/core/src/instances/manager.ts`。
- **liveStatus（直播间客观状态）**：`unknown / live / offline`，由平台 hook 脚本检测写入，**不参与**运行状态机。
- **暂停语义**（由 `InstanceRunner` 执行）：暂停整个实例——停止定时刷新并释放 `BrowserContext`（登录态落盘），不按开播状态区分；无活跃 Context 时关闭 Chromium。
- **登录失效**：自动刷新时由 hook 脚本依据 request 数据（`isLoginExpired`，user-info 响应）判断，实例转 `login_expired` 并停止刷新与释放会话，需重新登录。

### 登录流程（跨平台编排）

1. 实例启动登录：按需创建 `BrowserContext` 进入平台登录主页（`login.loginUrl`）。
2. 登录脚本 `captureQrCode` 捕获网页登录二维码，编排层发 `login.qr_ready` 事件，前端展示。
3. 编排层按周期轮询二维码：网页二维码自动刷新时（fingerprint 变化）发 `login.qr_refreshed`，同步前端更新展示。
4. 用户扫码后，`waitScanResult` 判定结果：
   - 已扫码待确认：发 `login.scanned`；
   - 成功（自动跳转）：取登录用户名写入实例（`loginUsername`），发 `login.succeeded`，实例进入 `running`；
   - 失败（页面提示）：发 `login.failed`（含原因），向前端提示，实例退回 `created` 可重试。

编排代码在 `packages/core/src/login/flow.ts`；网页细节全部由平台 login 脚本实现。

### 平台脚本包（PlatformScriptPack）

每个平台一个独立目录（`packages/core/src/platforms/<id>/`），包含三份脚本：

| 脚本       | 职责                                             |
| ---------- | ------------------------------------------------ |
| `login.ts` | 登录主页、二维码捕获、扫码结果判定、登录失效识别 |
| `hook.ts`  | 打开直播间、判定开播状态、监听消息并产出统一事件 |
| `reply.ts` | 在直播间发送弹幕/回复                            |

模板目录 `platforms/template/` 是新平台的样板；`platforms/douyin/` 已实现 `login`、`hook`、`reply` 三份脚本。

### 统一事件（LiveEvent）

```
{ kind, instanceId, timestamp, payload }
```

| kind                    | payload                                                                                                     | 来源                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------- |
| instance.status_changed | `runStatus`                                                                                                 | 实例管理器                       |
| instance.config_changed | `{}`                                                                                                        | 实例配置保存                     |
| settings.changed        | `{}`                                                                                                        | 程序设置保存                     |
| live.status_changed     | `liveStatus`                                                                                                | hook 脚本检测                    |
| login.qr_ready          | `image`                                                                                                     | 登录编排                         |
| login.qr_refreshed      | `image`                                                                                                     | 登录编排（二维码自动刷新）       |
| login.scanned           | `{}`                                                                                                        | 登录编排（已扫码待确认）         |
| login.succeeded         | `username`                                                                                                  | 登录编排                         |
| login.failed            | `reason`                                                                                                    | 登录编排                         |
| login.expired           | `{}`                                                                                                        | 刷新检测到登录失效               |
| chat.message            | `user, userId?, anonymized?, content, level?, levelRange?, fansLevel?, sentAt?, mentionsSelf?, fromAnchor?` | hook 解析聊天消息                |
| viewer.joined           | `user, userId?, anonymized?, level?, levelRange?, fansLevel?, sentAt?`                                      | hook 解析进场（普通/高等级合并） |
| like.received           | `user, userId?, anonymized?, count?, level?, levelRange?, fansLevel?, sentAt?`                              | hook 解析点赞                    |
| follow.received         | `user, userId?, anonymized?, level?, levelRange?, fansLevel?, sentAt?`                                      | hook 解析关注                    |
| share.received          | `user, userId?, anonymized?, level?, levelRange?, fansLevel?, sentAt?`                                      | hook 解析分享                    |
| gift.received           | `user, userId?, anonymized?, giftName, count, value?, giftId?, level?, levelRange?, fansLevel?, sentAt?`    | hook 解析礼物 + 图鉴富化         |
| automation.executed     | `handler, action`                                                                                           | 自动化处理器                     |
| error                   | `message`                                                                                                   | 任意模块                         |

事件经 WebSocket 推送给前端（登录二维码、状态变更、环境下载进度等依赖此通道）。

### 自动化处理器（AutomationHandler）

契约：`name` + `interestedKinds` + `handle(event)`。已实现的处理器（`packages/core/src/automation/handlers.ts`）：

- **消息组处理器**：欢迎（`welcome`，含等级门槛与粉丝忽略等级门槛）、点赞（`like`）、感谢礼物（`giftThanks`）、感谢关注（`followThanks`）、感谢分享（`shareThanks`）——共用开关、同用户冷却、模板/AI 生成与发送队列流程。
- **轮播消息（`rotation`）**：按时间间隔或用户消息数触发，顺序/随机轮播。
- **对话（`dialogue`）**：消息 `@` 本机登录用户时触发 AI 回复（按实例 `maxHistoryMessages` 裁剪上下文）。
- **主播指令（`hostControl`）**：主播发送 `/stop` 时暂停实例并记录 `pausedBy: 'host'`。

所有发送动作经 `SendQueue` 串行节流（500ms，容量 `maxQueuedMessages` 1–10，超出丢最旧）后调用平台 `reply.sendChat`；配置变更经 `RuntimeConfigCache` 即时生效。

### 实例脚本运行环境（InstanceScriptRuntime）

把实例所属平台的脚本包装配到该实例（bind / get / unbind），即「实例注入脚本」的落点；不包含网页处理逻辑。

### 平台配置（platformConfig）

结构随平台而异，由对应平台的 Zod schema 约束（`packages/shared/src/automation/`）。抖音配置（D12/D19/D21/D22/D23/D25）：

| 模块         | 字段                                                                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------- |
| 全局队列     | `maxQueuedMessages`（1–10，默认 3）                                                                               |
| 欢迎消息     | 开关；冷却时间、等级门槛、`fansIgnoreLevelThreshold`、AI 开关、消息模板数组+选取方式、`systemPrompt`/`userPrompt` |
| 点赞消息     | 开关；冷却时间、AI 开关、消息模板数组+选取方式、`systemPrompt`/`userPrompt`                                       |
| 感谢礼物消息 | 同点赞消息                                                                                                        |
| 感谢关注消息 | 同点赞消息                                                                                                        |
| 感谢分享消息 | 同点赞消息                                                                                                        |
| 轮播消息     | 开关；间隔条件（时间/消息数，至少一项）+ 对应数值、消息模板数组+选取方式                                          |
| 对话         | 开关；触发方式（AI / Webhook）；AI 触发时持有 `systemPrompt`/`userPrompt` 与 `maxHistoryMessages`                 |

消息模板与用户提示词共用同一套 `{key}` 占位符与 `[...]` 可选段（D23）；新建实例时拷贝程序设置中的默认模板与提示词，实例内修改不回写设置（D19/D21）。AI 开关依赖程序设置中的 AI 配置（`isAiConfigured`）。

### 程序设置（AppSettings）

与平台无关，单行 JSON 存 `app_settings` 表（D13/D19/D25）：

- **AI 配置**：AI 开关、request url、request type（`openai / anthropic / custom`）、token、maxContext、模型。AI 可用条件 = 开关开启且 url/token/model 均非空。
- **提示词模板库**：六类——欢迎 / 感谢点赞 / 感谢礼物 / 感谢关注 / 感谢分享 / 回复，每类含 `{ systemPrompt, userPrompt }`；新建实例时拷贝到实例配置。
- **默认消息模板**：五类——欢迎 / 感谢点赞 / 感谢礼物 / 感谢关注 / 感谢分享，每类为字符串数组；新建实例时拷贝到实例配置。

### 实例日志（InstanceLogEntry）

`id / instanceId / level / channel / message / createdAt`，表 `instance_logs`。`LogRecorder` 订阅事件总线记录生命周期与登录节点事件（`channel: 'lifecycle'`，供主页与全局日志展示）；自动化处理器记录启用功能的捕获与发送结果（`channel: 'event'`，供实例详情「事件」标签展示）。实例删除时日志随外键级联清理。

## 3. 数据表

- `app_settings`：程序设置单行表（`id`、`value` JSON）。
- `instances`：实例主表（含 `room_id`、`room_title`、`refresh_interval_sec`、`login_username`、`platform_config`、`paused_by`）。
- `instance_logs`：实例日志（含 `channel`），外键级联删除。

SQLite 单文件（`data/livebuddy.db`，WAL 模式）；实例登录态（storageState）在 `data/logins/<id>.json`，主播头像缓存在 `data/avatars/`，与数据库分离。
