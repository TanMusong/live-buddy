# 技术决策记录

按时间倒序记录会影响全局的技术选择。变更技术栈前先在此补充记录。

## D16. 实例运行时编排（2026-11，用户规范）

- **浏览器时机**：实例创建即后台启动 headless 浏览器（新增 `initializing` 状态：初始化完成→`created`，失败→`error`）；**不论实例什么状态浏览器持续运行**，只有删除实例才真正关闭浏览器。
- **登录**：登录时网页访问登录页执行登录；登录成功后网页导航到直播间，**全程最多一个网页**（复用 `pages()[0]`）。
- **未开播循环**：按实例设置的刷新间隔**重新加载直播间网页**；每次刷新同步直播间名称、登录用户名、主播头像（均为 request 观测），并判定开播状态。
- **开播**：判定开播即执行实例功能逻辑（消息捕获经事件总线分发给自动化处理器；发送类执行待接入）。
- **直播间关闭**：收到消息流的结束广播（房间消息结束标记）→ 重新计时，回到按间隔刷新网页。
- **登录失效**：刷新时经 request 数据判定（user-info 返回错误形态，`login.isLoginExpired`）→ 置 `login_expired`、停止自动刷新并停页，直到重新登录。
- **暂停/错误**：未开播暂停＝暂停自动刷新；开播暂停＝暂停功能逻辑；两者与错误一致——停止循环并停页（`about:blank` 降内存）；恢复＝重新导航到直播间并按状态继续。`stopped` 与 `paused` 同语义。
- 实现：`packages/core/src/runtime/instance-runner.ts`（InstanceRunner，替换原 LiveMonitor）。

## D15. 设置页设计语言与实例管理页面化（2026-11，用户规范）

- 决策：设置界面按设置设计稿重构——左设置导航（分组 + 搜索）+ 主区卡片式 `setting-row`（左文案右控件）+ 吸底保存栏；**不设「设置概览」右栏**；**「关于」并入设置页**（导航移除独立入口）。实际设置项以程序为准（AI 配置 + 四类提示词模板）。
- **实例配置不用弹窗**：实例配置为同风格页面（`/instances/:id`），左导航分「基础/欢迎消息/点赞消息/感谢礼物消息/轮播消息/对话」，保存走既有配置 API；**创建实例为弹窗**（`CreateInstanceDialog`，首页按钮唤起，2026-11 用户改判，原为 `/instances/new` 页面）；二维码登录保持弹窗形态（扫码展示的交互本质）。

## D14. 消息捕获、礼物解析与运行时配置同步（2026-11）

- **捕获解析**（douyin hook，双通道）：**主通道为 IM 消息流**（`/webcast/im/fetch/` protobuf，实测解码：聊天/进场/点赞带昵称与等级徽章、点赞计数、消息 msgId；礼物带 giftId 可按图鉴精确取价，字段号待礼物样本校准，校验不过回退 DOM）；**兜底通道为 DOM 注入采集**（结构+文本+徽章解析）。两通道按内容键去重。注意：**浏览器指纹必须是常规 Chrome（UA 等）**——Playwright 默认 HeadlessChrome 指纹会让 im/fetch 降级为空流（已写入 BrowserInstanceManager 默认上下文）。用户等级取徽章 URL（`user_grade_level_v1_N` / `league_icon_level_N`，消息流与 DOM 同源）。**普通进场与高等级进场合并为单条 `viewer.joined`**。注入脚本不得引用模块作用域常量（注入时只序列化函数本体）。
- **礼物名称与价值**：礼物在页面显示为图片+数量，名称/价值不在 DOM——监听页面自身 `/webcast/gift/list/`（1400+ 条，含 `name`/`diamond_count`/`image.uri`）与 `gift/exhibition` 响应构建**礼物图鉴**，按图片 URI 哈希/名称解析（diamond_count 即钻石价值）。图鉴监听须在导航前挂载；事件先到则延迟解析兜底。im/fetch 为 protobuf 消息流，可作未来增强（未采用）。
- **换皮机制实测有两类**：①皮肤=独立礼物条目（如 Thuglife 系：暖阳Thuglife 等，独立 id/图/价，条目名=主题+礼物名）；②皮肤=宿主礼物的动效资产（如 万象烟花：`asset_ids` 多资产，资产名在 `/webcast/assets/effects/`，礼物名/价仅基底一份）。**用户实测确认：换皮零加价**（万象烟花 688 钻、腾飞烟火皮肤 +0 钻），皮肤展示图独立于图鉴（实测皮肤图哈希不在 gift/list 与 assets/effects，来源为皮肤面板侧数据）。因此换皮场景价格解析安全：图不中图鉴时按名称兜底取基底/条目价即实付价；皮肤名播报需另接皮肤面板数据或消息流（待用户提供面板请求）。
- **配置同步执行**（RuntimeConfigCache）：配置保存广播 `instance.config_changed` / `settings.changed`；执行过程统一经缓存读取最新配置（读穿 + 事件失效），WS 同步前端形成「界面改配置 → 运行时即时生效」。
- **AI 请求**（AiClient）：上下文用 **API 消息数组**（role/content 轮次），按 maxContext 裁剪最旧非系统消息——不做历史文本拼进提示词；**关闭思考**多信号压制（`reasoning_effort:'minimal'`/`enable_thinking:false`/`chat_template_kwargs`；anthropic 显式 disabled）+ 剥离 think 标签；**默认 8 秒硬超时**（思考型模型拖到 10s+ 不可接受）。消息发送未实现（明确本期不做）。
- **提示词**：默认模板采信成熟同类实现的约束语料（身份/用户名规则/输出规则/分类边界：欢迎 10-30 字不提消费、点赞 30 字、礼物 30-50 字不提数量只感谢不代主播发言、回复 50 字以 @开头）。**模板只承载「语气」，实例仅选择语气；等级 / 礼物价值 / 数量等数据调用时随用户消息传入（`ai/event-message.ts`），由提示词引导模型据数据区分「程度」**（价值越高越隆重、等级越高越重视）——欢迎仍为单入口合并进场。上下文由 API 消息数组承载，助手定位「代替主播」。

## D13. 程序设置与提示词模板集中管理（2026-11，用户规范）

- 决策：**程序设置**（与平台无关，单行 JSON 存 `app_settings` 表）包含：AI 开关、AI request url、AI request type（`openai | anthropic | custom`）、token、maxContext、模型，以及**四类提示词模板库**（欢迎 / 感谢点赞 / 感谢礼物 / 回复，每类多条 `{id,label,prompt}`）。`GET/PUT /api/settings`，设置页（路由 `/settings`）承载输入与编辑。
- **实例侧取消提示词编辑**：平台配置中 AI 开启时只保留「提示词模板」下拉选择（按模块对应类别；对话 AI 触发选「回复」类），校验要求启用 AI 时必选模板；模板内容一律在程序设置中维护，实例只存模板 id。
- AI 可用条件（`isAiConfigured`）：AI 开关开启且 url/token/model 均非空；不满足时实例配置的 AI 开关禁用。默认 AI 字段可从 `LB_AI_*` 环境变量带入（未保存设置时的初值）。
- 影响：原内置「性格预设」（DOUYIN_PERSONALITY_PRESETS）删除；实例配置 JSON 中 `personality/prompt` 字段由 `promptTemplateId` 取代（加载时归一化，脏数据回退默认）。

## D12. 平台配置存储与 AI 依赖（2026-11，用户规范）

- 决策：**配置结构随平台而异**（用户规范）：每平台一套 Zod schema + 默认值 + 性格预设，放在 `packages/shared/src/automation/`（前后端共享单一真相源）；实例表新增 `platform_config` 列存 JSON，API 边界用对应平台 schema 校验（`platformConfigSchemas` 映射）。抖音配置含五模块：欢迎（含等级门槛）/点赞/感谢礼物（消息组：冷却、AI 开关、模板数组+随机|顺序、性格下拉+提示词）/轮播（时间与消息数双触发条件，至少一项）/对话（AI|Webhook 触发）。**只做输入/显示/保存，不实现实际应用**。
- AI 依赖规划：程序设置（与平台无关）将包含 AI 的 URL/Token/接口类型，**只有 AI 配置完成平台 AI 开关才可用**。程序设置界面暂不实现，先以 `GET /api/settings`（`aiConfigured`，当前取自 `LB_AI_BASE_URL`/`LB_AI_API_KEY` 环境变量）作为平台配置界面的依赖开关。
- 约定：消息模板支持 `{user}` 占位符指代用户昵称（由未来应用层替换）；性格切换会将提示词重置为预设默认值（提示词可再编辑）。
- 影响：新平台 = 在 shared 增加 schema/预设/默认值 + 在配置弹窗增加对应表单；实例 `platform_config` 为空时按平台默认配置回退。旧 `autoReplyEnabled` 字段删除（迁移 0002/0003，分步生成以规避 drizzle-kit 的重命名误判）。

## D11. 抖音登录脚本实现方式（2026-11）

- 决策：douyin 平台 login 脚本**只驱动真实页面、观察页面自身行为**，不伪造平台接口（不直接请求 `get_qrcode`/`check_qrconnect`）。入口为顶部「登录」按钮（Semi Design，需重试点击，passport 弹层异步渲染）；二维码锚定弹层内 `img[src^="data:image"]`（方形 ≥100px），弹层存在性锚定 `#douyin_login_comp_scan_title`；扫码结果监听页面自身的 `check_qrconnect` 响应（new/scanned/confirmed/expired）；登录用户名从 `user/profile/self` 等用户信息接口递归提取（实测 `user.nickname`）。契约新增 `openLogin()`（登录入口唤起）。
- 真机验证补充（2026-11 扫码实测）：二维码 TTL 约 60 秒，过期不是终态——由 `expired` 状态触发页面「点击刷新」并继续等待（新码发 `login.qr_refreshed`）；扫码确认后页面**自动跳转**，`confirmed` 往往来不及返回，以「主框架跳转 / 登录弹层消失」判定成功（`login.scanned` 已出现时）；登录态随持久化 Profile 保活已实测通过。
- 二维码内容实测（jsQR 解码）：编码 `https://v.douyin.com/<token>/?hide_nav_bar=1` 登录短链（与 `get_qrcode` 响应 `qrcode` 字段字节一致），**必须用抖音 APP「扫一扫」触发登录握手**；相机/微信等通用扫码器会当普通链接打开网页，轮换后旧短链同样降级为跳网页。因此**登录二维码一律在管理界面弹窗内实时展示**（WS 事件驱动自动刷新），不经聊天/截图传递，避免过期码误导。
- 用户名提取采用**节点判定**（用户原则：不以时间窗判断，考虑网络波动）：成功节点=扫码确认/页面跳转/弹层消失；昵称节点=任一用户信息响应解析出昵称即返回（实测 `profile/self`、`im/user/info` 带昵称，`query/user`、`get_sec_ts` 不带，且到达顺序不定）；穷尽节点=已解析 3 个不同信息源仍无昵称才返回空串。时间仅作整体安全兜底（流程总超时），不参与结论判断。
- 原因：页面自带安全签名（a_bogus/msToken），直连接口既脆弱又越界；DOM 选择器只锚定 id 与结构特征，不依赖混淆 class（`img.RhjdbXj8` 之类随时会变）。
- 影响：抖音页面改版需回归本脚本（选择器失效时 captureQrCode 返回 null、openLogin 抛错，可见地失败而非静默）；`isLoginExpired`（直播间 HTML 判登录失效）仍为桩，随直播间 hook 一起实现。登录会话可被新会话取代：`LoginFlowSession.stop()` 全面取消（静音事件+结束等待），`LoginService` 以代次守卫旧回调，防止超时回滚写脏状态。

## D10. 平台脚本包与登录流程规范（2026-11，用户规范）

- 决策：平台差异按**脚本包**组织——每平台独立目录 `platforms/<id>/`，内含 `login`（登录/二维码/登录失效识别）、`hook`（直播间开播判定与消息监听）、`reply`（发弹幕）三份脚本；`platforms/template/` 为新平台模板。登录由 `login/flow.ts` 跨平台编排：进登录页 → 轮询捕获二维码（页面自动刷新时发 `login.qr_refreshed` 同步前端）→ 扫码成功取用户名写入实例 / 失败提示前端。刷新时由 hook 判定登录失效 → 实例转 `login_expired` 并暂停自动刷新。暂停语义：未开播暂停自动刷新，开播中暂停自动回复。
- 原因：各平台登录逻辑、直播间 hook、回复方式完全不同，必须按平台隔离成独立目录；登录编排、二维码同步、状态流转是跨平台共性，收敛在 core。
- 影响：**本阶段只落地目录、契约与编排骨架，不实现任何直播间网页处理逻辑**（hook/reply/login 的网页细节保持桩实现，等用户给出各平台细节）；实例状态机扩展了 `created/logging_in/login_expired`；「实例注入脚本」= 实例装配所属平台脚本包（`InstanceScriptRuntime`）。

## D9. 打包与更新（2026-11，用户确认）

- 决策：Windows 发布**最终采用 electron-builder**，产物为 ZIP 绿色免安装；**暂不实现自动更新**逻辑。
- 原因：绿色免安装 + 无强制更新通道，部署与回滚都最简单；自动更新需求等产品稳定后再议。
- 影响：`apps/desktop/electron-builder.yml` 为打包真相源；不要引入 electron-updater 等更新依赖；后续补 workspace 依赖打包与资源文件（迁移 SQL、托盘图标）的校验。

## D8. 浏览器 Profile 策略（2026-11，用户确认）

- 决策：登录态靠**持久化 Profile 保活**（`data/profiles/<instanceId>`）；**一个实例独占一份 Profile，禁止多实例共用**。
- 原因：平台登录会话绑定浏览器指纹/存储，共用会互相踢登录；独立 Profile 也是「一实例一账号一房间」模型的自然结果。
- 影响：`BrowserInstanceManager` 以 instanceId 为 Profile 目录名，不得改为共享 userDataDir；删除实例时清理其 Profile 目录（待实现）；禁止跨实例复用 Cookie 之外的会话文件。

## D7. Chromium 运行时分发（2026-11，用户确认）

- 决策：**桌面端首次运行时下载** Chromium；**Docker 端构建期下载**进镜像（Dockerfile 的 `playwright install chromium` 即此策略）。
- 原因：桌面 ZIP 保持小体积、避免随包冗余；Docker 镜像自包含、启动无外网依赖。
- 影响：桌面端需要「首次运行检测 + 下载进度提示 + 失败重试/换镜像」机制（**尚未实现**）；实现时优先复用 Playwright 的浏览器下载通道并支持 `LB_CHROMIUM_EXECUTABLE` 覆盖；离线部署场景预留手动放置浏览器的说明。

## D6. Drizzle 迁移在启动时自动执行（2026-11）

- 决策：`createDb()` 内调用 `migrate()`，迁移 SQL 提交到 `packages/core/drizzle/`。
- 原因：桌面绿色免安装与 Docker 都要求「开箱即建表」，不能依赖用户手跑迁移命令；drizzle-kit 生成物是唯一 schema 真相源。
- 影响：发布物必须携带 `drizzle/` 目录；禁止手改已生成的 SQL，schema 变更一律重新 `db:generate`。

## D5. pnpm 12 供应链策略保持默认（2026-11）

- 决策：保留 `minimumReleaseAge`（拒绝 24 小时内新发布版本）；构建脚本白名单（`allowBuilds`）只放行 better-sqlite3 / electron / esbuild / playwright，写在 `pnpm-workspace.yaml`。
- 原因：该策略正好匹配「不盲目追新」的版本原则；本次初始化即靠它避开了当天刚发布、未经验证的版本。
- 影响：新发布版本需等待 24h 再升级；pnpm 12 不再读取 package.json 的 `pnpm` 字段，相关配置一律写 `pnpm-workspace.yaml`。

## D4. TypeScript 后端编译为 CommonJS（2026-11）

- 决策：`module: commonjs` + `moduleResolution: node`；UI 独立使用 `moduleResolution: bundler`。
- 原因：Electron 主进程对 CJS 支持最稳；NodeNext 的强制 `.js` 扩展名对人工与 AI 协作都是负担。Node 26 / Electron 45 运行 CJS 无任何问题。
- 影响：`packages/*`、`apps/server`、`apps/desktop` 的相对导入不写扩展名；各包 `main` 指向 `dist/`，开发时如改动跨包源码需重跑 `pnpm build:ts`（或开着 `pnpm dev:ts`）。

## D3. 桌面端内嵌 Fastify，Docker 端独立进程（2026-11）

- 决策：`buildApp()` 工厂共享；Electron 主进程调用并 `listen`，Docker 走 `standalone.ts`。
- 原因：满足「桌面 ZIP 不依赖预装 Node.js」（Electron 自带运行时），同时保证两端业务代码完全一致；避免为桌面额外维护第二套通信协议。
- 影响：`apps/desktop` 只做窗口/托盘/服务启停；业务数据一律走 HTTP/WS（渲染进程不直连 IPC）。

## D2. SQLite 驱动选 better-sqlite3 13（N-API 预编译）（2026-11）

- 决策：使用 better-sqlite3 13.x + drizzle-orm 0.45。已实测：包内自带 win32-x64/linux-x64 等 `prebuilds/*.node`（Node-API），**不需要 MSVC，不需要 electron-rebuild**。
- 背景：开发机（Windows）无 Visual Studio Build Tools；若选需要按 V8 ABI 重编译的驱动，Electron 内将无法加载。
- 验证：Node 26 与 Electron 45.3.2 下均已通过读写测试。
- 影响：未来若换驱动（如 libsql、node:sqlite），必须先验证「Node 与 Electron 双运行时可加载」再记录新决策。

## D1. 版本基线（2026-11）

- 决策：TypeScript 5.9（typescript-eslint 8 不支持 TS 7）、ESLint 10、Vite 7、Vue Router 4、Pinia 3、Electron 45、Fastify 5。
- 原因：全部按 `peerDependencies` 交叉核对后选定，而非直接取 latest；其中 TS7/Vite8/Vue Router5/Pinia4 虽已发布，但与周边生态（typescript-eslint、团队熟悉度）存在兼容不确定性，暂不采用。
- 影响：升级任一主版本时先查生态兼容，再更新本文件。

## D0. Monorepo 布局（2026-11）

- 决策：pnpm workspace，`apps/{desktop,server,ui}` + `packages/{core,shared}`；core 一个包内部按职责分目录，不再拆多包。
- 原因：模块化单体的边界用「包」表达（壳 / API / 界面 / 核心 / 共享类型）已经足够；再拆细只会增加 AI 与人的理解成本。
- 影响：新代码先归属到既有目录；确需新包时同步更新本文件与 AGENTS.md。
