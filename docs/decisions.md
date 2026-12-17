# 技术决策记录

按时间倒序记录会影响全局的技术选择。变更技术栈前先在此补充记录。

## D31. 环境组件（Chromium）按需下载与遮罩交互（2026-11，用户要求）

- **决策**：启动后界面检测 Chromium（`LB_CHROMIUM_EXECUTABLE` 覆盖路径或 Playwright 内置可执行文件）；缺失时全界面**高斯模糊遮罩**提示「需要下载环境组件」，点击后展示下载进度，就绪自动放行。下载走 **Playwright CLI 子进程**（`cli.js install chromium --no-shell`，`ELECTRON_RUN_AS_NODE=1` 拉起 `process.execPath`，桌面/Docker 同一路径，不依赖系统预装 Node），解析其非 TTY 进度输出（`|xx| N% of X MiB`）驱动进度条；默认镜像失败自动换 `PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright` 重试一次。`LB_CHROMIUM_EXECUTABLE` 指向的文件不存在时只提示修正配置、不提供下载（下载无法修复覆盖路径）。实现：core `EnvironmentService`（`browser/environment.ts`）+ `GET/POST /api/environment[/download]` + WS `environment` 消息 + UI `EnvironmentOverlay.vue`。
- **原因**：安装/解压/校验逻辑复用 Playwright 自身实现（其 coreBundle 无进度回调，子进程+输出解析不依赖内部 API）；D7 的「首次运行检测 + 下载进度提示 + 失败重试/换镜像」由此落地。
- **影响**：`--no-shell` 不下载 chrome-headless-shell（运行时 `channel: 'chromium'` 只用完整版，见 BrowserInstanceManager）；Docker 构建期已装 Chromium，遮罩自然不出现；**打包产物内（asar）CLI 拉起链路待发布包实测**。

## D30. Windows 发布流水线：tag 触发 GitHub Actions（2026-11，用户要求）

- **决策**：`.github/workflows/release-windows.yml` 在推送 **`vX.Y.Z` 格式 tag** 时构建 Windows ZIP 绿色免安装包并创建 GitHub Release：附件为 `LiveBuddy-win-<version>.zip`，Release 说明正文输出**本次构建的变更记录**（自上一 tag 以来的提交清单，首个 tag 则为全部提交，并附 compare 链接），同 tag 重跑则覆盖附件与说明。版本号以 **tag 为准**（打包时经 `-c.extraMetadata.version` 写入，产物名随 tag，不依赖 package.json 版本同步）。本地打包入口 `pnpm --filter @livebuddy/desktop package:win`（先 `copy:ui` 拷贝 `apps/ui/dist` → `apps/desktop/ui/dist`，再 electron-builder）。
- **原因**：发布与 tag 绑定可追溯、可重放；变更记录取自 git 历史，不依赖 PR 工作流（本仓库以直推提交为主）；版本单一来源（tag）避免产物名与 tag 不一致。
- **影响**：electron-builder 26 进入 `apps/desktop` devDependencies，`npmRebuild: false`（D1 预编译产物无需重编译）；`better-sqlite3` 经 `asarUnpack` 落盘（原生模块），UI 产物与迁移 SQL 随包分发（D6/D9 落地并本地冒烟验证：空目录建库 10 个迁移全应用、令牌门禁 403、界面 200）；`electron-winstaller`（electron-builder 传递依赖，仅 Squirrel/NSIS 目标需要）在 `pnpm-workspace.yaml` `allowBuilds` 中**显式拒绝**（`false`），白名单仍只放行四包；工作流在 CI 上**尚未实跑**（首推 tag 时验证）。

## D29. API 端口固定/区间与访问令牌门禁（2026-11，用户确认）

- **决策**：`LB_API_PORT` 支持固定端口（`3789`）或区间随机（`40000-40999`，`resolveApiPort()` 统一解析，非法值启动即报错）。桌面**发布版**默认在 `40000-40999` 安全区间随机取端口（避开常用服务端口与 49152+ 系统临时端口区，占用换号重试），开发模式默认固定 3789（Vite 代理目标固定）。`LB_API_TOKEN` 存在时启用访问门禁（`app.ts` onRequest + WS 二次校验）：请求需带 `x-livebuddy-token` 头或 `lb_token` Cookie，`?token=` 引导路径换取 **HttpOnly Cookie** 后 302（令牌不留地址栏），无令牌一律 403（WS 不通过则 close 1008）。发布版启动时自动生成随机令牌，主窗口经 `?token=` 进入，**浏览器直连该端口被拒**；开发模式不设令牌保持浏览器可测。
- **原因**：桌面端后端只允许本机应用窗口访问，避免局域网内他设备直接操作；端口随机降低碰撞与被扫描概率；开发期需要浏览器直连调试。
- **影响**：`.env.example` 同步语义；docker 端维持 `LB_API_HOST=0.0.0.0` + 固定端口现状——**「docker 网页外部访问/子路径反代」一条经用户澄清整体忽略**（docker 是用户直连 server，不引入 web 分层）。

## D28. 桌面 dev 数据目录统一到仓库根 data/（2026-11）

- **决策**：`pnpm dev`（桌面端）在开发模式下、未显式设置 `LB_DATA_DIR` 时，默认指向**仓库根 `data/`**（`apps/desktop/src/main.ts` 启动后端前解析），与 `dev:server`/独立进程共享同一数据。显式 `LB_DATA_DIR` 仍最高优先。
- **原因**：`pnpm --filter @livebuddy/desktop start` 的 cwd 是 `apps/desktop`，`LB_DATA_DIR` 默认值 `./data` 会解析到 `apps/desktop/data`，与根 `data/` 分家——桌面端看不到真实例，且旧库（迁移停在 0005）会在 0006 `ALTER TABLE instances ADD room_id text NOT NULL` 上抛错（SQLite 不允许对**有数据行**的表加无默认值的 NOT NULL 列），后端起不来、UI 连 3789 被拒。
- **已知地雷**：迁移 0006 的 `ADD ... NOT NULL` 无默认值，只在**空表**上可执行（新建库无碍、已迁移库无碍）；仅「0005~0006 之间已写入数据」的旧库会中招。按 AGENTS §9 不手改已生成 SQL，保持原样（如需加固需用户确认打破该规则）。

## D27. 跨房间消息不触发功能（2026-11，用户规范）

- **决策**：连线「对方直播间」来的消息（跨房间消息）**不产出任何事件、不触发任何功能**（欢迎/点赞/感谢/对话/轮播/主播指令/事件日志均不触发），在 hook 入口整体拦截。
- **判据（结构标记，不按图片 URL）**：User 徽章结构 `#8.#4` 名称 = **「对方直播间用户勋章」**（与 `room_follow_msg` 模板 key 同类的结构字段取值判定）；`decodeUser` 递归扫徽章位（#21/#57/#61/#78）置 `ImUser.crossRoom`。辅助观察项（未作判据）：消息顶层 `#17=1`、`User#57`（跨房间用户独有徽章位）。
- **影响**：跨房间消息不进事件总线；本地调试日志留限流取证（前 3 条 + 每 50 条）。

## D26. 匿名房间判定与脱敏称呼（2026-11，用户规范）

- **进房判定匿名**：`room/web/enter` 的 `data.data[0].room_auth.UserCard === false` ⇒ 该房间开启匿名（2026-11 双直播房间对照实测：匿名房间 false、非匿名房间 true；下播房间进房为桩数据无 room_auth，判定以取到 room_auth 为准）。hook 进房时记入进房信号并广播（`chat/enter/like/gift/follow/share` 事件附 `anonymized: true`），`pageFacts.roomAnonymized` 同步暴露。
- **消息策略（用户选定）**：匿名房间**照常发送**，但**称呼一律脱敏**为首字符+`***`（`maskUserName`，与服务端脱敏形态一致、可幂等叠加）；模板填充与 AI 提示词的 `{user}` 同步脱敏。事件载荷保留收到的原名（内部去重键照旧 userId 优先），仅出站文本脱敏。
- **匿名房同用户判定/冷却（用户选定）**：匿名房全员共用占位 uid 111111，直接按 userId 判定会把全体匿名用户串成一人——身份键改走阶梯：**真 uid（非 111111）→ User#73 脱敏 id（实测每人唯一、跨消息稳定）→ secUid → 昵称兜底**（`identityKeyOf`，hook 归一后进事件 `userId`）。冷却/去重语义不变，仅键升级；非匿名房间照旧。已知边界：匿名房下「自己发的弹幕」过滤按 uid 比对登录 uid 可能失配（自我消息会进事件），影响面小（对话仅 @ 本机才回复）。

## D25. 感谢关注/感谢分享与主播指令（2026-11，用户规范）

- **关注/分享事件**：`WebcastSocialMessage` 按消息内**模板 key（结构标记）**判别（Common#8.1：`room_follow_msg`=关注 / `room_share_msg`=分享），产出 `follow.received` / `share.received`；消息组 `followThanks` / `shareThanks` 与点赞/礼物同构（开关/同用户冷却/模板/AI 提示词），程序设置补**默认消息模板与默认提示词**（提示词模板库现为六类：欢迎/感谢点赞/感谢礼物/感谢关注/感谢分享/回复）。事件分类仍一律结构标记，不按消息内容匹配。
- **主播指令 `/stop`**：「是否主播」按 **uid 判定**——平台脚本给 `chat.message` 附 `fromAnchor`（与进房 `room/web/enter` 的 `data.user` 主播 uid 比对，身份字段含 `id_str`）；核心侧 `hostControl` 处理器精确匹配 `/stop`（用户指定命令字：去首尾空白后全等，不做前缀/模糊匹配）→ 实例置暂停，运行日志注明「由主播暂停」。主播消息绕过「自己发的弹幕不产出事件」过滤（自播场景下指令可达）。命令字匹配是用户明示的指令语义，不归入「事件禁止内容匹配」的约束范围。

## D24. 监控页资源裁剪（2026-11，用户规范）

- **决策**：BrowserContext 创建时经 route 拦截 **image / font / media** 资源（一律不下载）；Chromium 启动加 `--disable-gpu / --disable-extensions / --mute-audio / --disable-dev-shm-usage`。**必须走 route 拦截而非 blink `imagesEnabled=false`**——后者会连 `data:` URL 图片一起废掉，登录二维码（data: URL）就废了。**视口保持 1280×800 不可收窄**：实测 ≤1024 宽时 passport 登录弹层不再渲染扫码面板（疑似响应式断点），二维码捕获直接失效（2026-11 回归实测：1024×700 弹层永不出、1280×800 约 11 秒正常出码）。
- **不受影响**：聊天文本与 WS 消息流、request 观测、URL 级识别（礼物图鉴 URI 哈希、头像 URL 取的是字符串而非像素）、扫码登录。
- **实测**（同一直播间 A/B 各 15 秒，安静窗口）：拦截侧 image/media 全部拦截、WS 正常收帧；内存 986MB → 914MB。安静窗口可省的资源本就少（十几个图片、流无流量）；**开播 + 直播流 + 图片密集时收益显著更大**（流缓冲与图片是大头）。

## D23. 消息模板与提示词通配符一致（2026-11，用户规范）

- **决策**：同一功能的**消息模板**（非 AI 文案）与**用户提示词**（AI 事件模板）支持**同一套通配符**（同一数据映射、同一填充语义：`{key}` + `[...]` 可选段）：欢迎 `{user} {level} {fansLevel}`、感谢点赞 `{user} {level} {fansLevel} {count}`、感谢礼物 `{user} {fansLevel} {giftName} {count} {value}`、回复 `{user} {level} {fansLevel} {content}`（清单 `PROMPT_PLACEHOLDERS`）。轮播消息为纯文本广播（无用户事件），不支持通配符。
- **原因**：同一功能的两条文案路径（模板 / AI）语义一致，用户不必记两套占位符。

## D22. 欢迎「粉丝忽略等级门槛」（2026-11，用户规范）

- **决策**：欢迎消息的等级门槛设置右侧新增勾选「粉丝忽略等级门槛」（`fansIgnoreLevelThreshold`，默认关）。**勾选后：粉丝等级 ≥ 1 的用户不判断等级门槛**（不看 `minLevel`，粉丝团用户一律欢迎）；未勾选时始终按 `minLevel` 判断。判定由欢迎处理器在触发时执行（事件已带 `level` / `fansLevel`）。

## D21. 发送队列、消息模板语义与配置种子策略（2026-11，用户规范）

- **发送队列**：发送消息经 `SendQueue`（`core/automation/send-queue.ts`）**串行排队 + 500ms 节流**；容量 = 实例配置「最大消息队列」（`maxQueuedMessages`，1-10，默认 3），待发送消息超出时**丢弃最早的一条**（参考 temp/live-bot 的队列与延迟概念，不照搬实现）。平台 `sendChat(page, content, { maxQueuedMessages })` 只负责单条发送。
- **消息模板允许全部删除**：为空时功能触发**不发送消息**（事件日志照常记录），配置校验不再要求非空。
- **配置种子不造默认内容**：新建实例的提示词/消息模板**完全拷贝程序设置**；容错：提示词缺失→空字符串、消息模板缺失→空数组（轮播模板无设置来源，同样为空起步）。
- **粉丝等级占位符** `{fansLevel}`：四类提示词均可引用粉丝团等级（无粉丝团时可选段整段省略）；默认欢迎提示词改版（语气统一不按等级区别对待、粉丝等级表达「欢迎回家」、不提用户等级/类型/消费）。

## D20. 弹幕发送实现方式：真实输入驱动 DOM（2026-11，用户规范）

- **决策**：`sendChat`（`platforms/douyin/reply.ts`）**驱动真实页面输入**——Playwright `fill`/`click` 经 CDP 注入真实键鼠事件；锚点：输入区 `#chatInput` 内 `[contenteditable="true"]`、发送按钮 `svg.webcast-chatroom___send-btn`（id 与 `webcast-chatroom___*` 稳定命名空间，不依赖混淆 class）。**不采用**：直连发弹幕接口（需 a_bogus/msToken 签名，D11 实测「既脆弱又越界」，且违反不伪造平台接口原则）；调用页面内部 JS 发送函数（绑定混淆实现，改版即断）。同页发送**串行化 + 500ms 间隔**（并发发送会互踩输入框，过密触发平台限流；参考 temp/live-bot 实战）。
- **原因**：DOM 操作是最低标准；在「不伪造接口」约束下，更优形态是真实输入管道——React 受控输入框对合成事件（textContent + dispatchEvent）不可靠，对 CDP 真实输入可靠。
- **影响**：真发验证通过（直播间实测回显「小助理：test」）；调用方（欢迎/点赞/礼物/对话的自动化处理器）待定稿后经 `InstanceScriptRuntime` 的 reply 接入。

## D19. 提示词双段化：系统提示词 + 用户提示词模板（2026-11，用户规范）

- **决策**：每类提示词（welcome / like / giftThanks / reply）= **系统提示词**（角色与输出规则）+ **用户提示词**（事件与数据模板），字段名 `systemPrompt` / `userPrompt` 即界面左侧名称（描述为中文）。用户提示词模板约定：`{key}` 占位符填充事件数据，`[...]` 可选段在占位符无值时整段省略（承载等级 / 价值等可选信息）。**默认值内置在程序设置**（系统段 = 角色语料；用户段 = 原代码内的事件描述文本模板化）；新建实例时拷贝到实例配置（欢迎/点赞/感谢/对话各持有 systemPrompt+userPrompt），实例内修改不回写；**运行时一律读实例配置**（`event-message.ts` 只做占位符填充，不再内置提示词正文）。
- **原因**：提示词的「角色」与「事件数据」关注点分离，用户可分别调；正文从代码移到配置（设置默认值 → 实例副本），平台无关的 AiClient 与事件装配都不再绑死文案。
- **影响**：`PromptTexts` 每类为 `{ systemPrompt, userPrompt }`（旧正文迁移进 systemPrompt）；实例 `messageGroup`/`dialogue` 的 `prompt` 字段由 `systemPrompt`+`userPrompt` 取代（加载时自动迁移）；`build*Message(input, userPrompt)` 增加模板参数；`fillPromptTemplate` 为唯一填充入口。

## D18. AI 接口通用化与历史裁剪归实例层（2026-11，用户规范）

- **决策**：`AiClient`（核心 AI 请求接口）**平台无关、通用**：只负责发请求与解析响应，**不做历史裁剪等业务策略**；「最大历史消息数」从程序设置移除，改为**实例配置**（对话模块），实例层调用 AI 前按自身配置裁剪历史（`trimChatHistory`，保留系统消息 + 最近 N 条）再传入。设置页不再出现全局历史条数（旧字段落盘时静默丢弃）。
- **原因**：裁剪是业务策略、随实例而异（每实例对话密度不同）；AI 接口应当是脱离平台的通用组件，策略注入点在实例层。
- **影响**：`AiSettings` 不再含 `maxHistoryMessages`；`douyinConfig.dialogue` 新增 `maxHistoryMessages`（默认 200）；未来自动化处理器（对话等）在调用 `AiClient.chat` 前必须先按实例配置裁剪历史。

## D17. 单 Chromium + BrowserContext 隔离（2026-11，用户规范；取代 D8 的 Profile 策略与 D16 的浏览器时机）

- **决策**：全应用仅运行**一个 Chromium 进程**，实例间以 **BrowserContext** 做数据隔离（cookies/存储互不可见）；登录态经 **storageState**（`data/logins/<instanceId>.json`，cookies+localStorage）落盘，重建 Context 时恢复。旧「一实例一 Chromium Profile」（`data/profiles/<id>/`）废弃：首次按需建 Context 时一次性迁移（临时持久化上下文提取 storageState，成功后旧目录改名 `<id>.migrated`）。
- **Context 按需生命周期**：仅登录（扫码）与运行（监控直播间）持有 BrowserContext；暂停、停止、错误、未登录、登录失效时**释放**（释放前落盘登录态）；**无任何活跃 Context 时关闭 Chromium**，下次需要再启动。实例创建不再预启动浏览器（`initializing` 仅瞬时过渡）。
- **状态页指标**：CPU 取 CDP `SystemInfo.getProcessInfo` 各进程累计 CPU 时间差分；内存按该接口给出的 PID 集做系统级查询（win=`tasklist` / mac=`ps` / linux=`/proc`，均 windowsHide 无闪窗）——Windows/macOS 桌面端与 Docker（Linux）同一套代码路径。**Chromium 不支持按 BrowserContext 拆分 CPU/内存**（CDP 有 target→context 映射但无 页面→进程 映射，实测 ProcessInfo 仅 type/id/cpuTime），实例侧只显示会话连续运行时长。
- **原因**：一实例一 Chromium 的内存随实例数线性叠加（单实例 900MB+）；而实例长期处于未登录/暂停/未开播状态，无常驻浏览器的必要。单浏览器共享 GPU/网络/存储服务进程，空载大幅下降。
- **影响**：登录会话保真从「完整 Profile」降级为「cookies+localStorage」（storageState 不含 IndexedDB/Service Worker 存储；抖音登录态经 cookies 保活已覆盖，若未来平台依赖这些存储需另议）；暂停→恢复会重建 Context（登录态恢复后重新进房）；`BrowserInstanceManager` API 为 `acquire/release/saveState` + 指标用共享 `cdpSession`；崩溃恢复：Chromium 断连后按需整体重建，开播中复核发现会话死亡自动回间隔刷新重建。

## D16. 实例运行时编排（2026-11，用户规范）

- **浏览器时机**（~~已被 D17 取代~~）：实例创建即后台启动 headless 浏览器（新增 `initializing` 状态：初始化完成→`created`，失败→`error`）；**不论实例什么状态浏览器持续运行**，只有删除实例才真正关闭浏览器。
- **登录**：登录时网页访问登录页执行登录；登录成功后网页导航到直播间，**全程最多一个网页**（复用 `pages()[0]`）。
- **未开播循环**：按实例设置的刷新间隔**重新加载直播间网页**；每次刷新同步直播间名称、登录用户名、主播头像（均为 request 观测），并判定开播状态。
- **开播**：判定开播即执行实例功能逻辑（消息捕获经事件总线分发给自动化处理器；发送类执行待接入）。
- **直播间关闭**：收到消息流的结束广播（房间消息结束标记）→ 重新计时，回到按间隔刷新网页。
- **登录失效**：刷新时经 request 数据判定（user-info 返回错误形态，`login.isLoginExpired`）→ 置 `login_expired`、停止自动刷新并停页，直到重新登录。
- **暂停/错误**：暂停＝暂停整个实例（不按开播状态区分）；与错误一致——停止循环并停页（`about:blank` 降内存）；恢复＝重新导航到直播间并按状态继续。`stopped` 与 `paused` 同语义。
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
- **提示词**：默认模板采信成熟同类实现的约束语料（身份/用户名规则/输出规则/分类边界：欢迎 10-30 字不提消费、点赞 30 字、礼物 30-50 字不提数量只感谢不代主播发言、回复 50 字以 @开头）。**模板只承载「语气」，实例仅选择语气；等级 / 礼物价值 / 数量等数据调用时随用户消息传入（`ai/event-message.ts`），由提示词引导模型据数据区分「程度」**（价值越高越隆重、等级越高越重视）——欢迎仍为单入口合并进场。上下文由 API 消息数组承载，助手定位「代替主播」。（2026-11 用户确认：礼物取价与换皮播报按现状使用，匹配问题出现时按 Bug 处理，不列为待办。）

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

- 决策：平台差异按**脚本包**组织——每平台独立目录 `platforms/<id>/`，内含 `login`（登录/二维码/登录失效识别）、`hook`（直播间开播判定与消息监听）、`reply`（发弹幕）三份脚本；`platforms/template/` 为新平台模板。登录由 `login/flow.ts` 跨平台编排：进登录页 → 轮询捕获二维码（页面自动刷新时发 `login.qr_refreshed` 同步前端）→ 扫码成功取用户名写入实例 / 失败提示前端。刷新时由 hook 判定登录失效 → 实例转 `login_expired` 并暂停自动刷新。暂停语义：暂停整个实例（停止定时刷新并释放会话）。
- 原因：各平台登录逻辑、直播间 hook、回复方式完全不同，必须按平台隔离成独立目录；登录编排、二维码同步、状态流转是跨平台共性，收敛在 core。
- 影响：**本阶段只落地目录、契约与编排骨架，不实现任何直播间网页处理逻辑**（hook/reply/login 的网页细节保持桩实现，等用户给出各平台细节）；实例状态机扩展了 `created/logging_in/login_expired`；「实例注入脚本」= 实例装配所属平台脚本包（`InstanceScriptRuntime`）。

## D9. 打包与更新（2026-11，用户确认）

- 决策：Windows 发布**最终采用 electron-builder**，产物为 ZIP 绿色免安装；**暂不实现自动更新**逻辑。
- 原因：绿色免安装 + 无强制更新通道，部署与回滚都最简单；自动更新需求等产品稳定后再议。
- 影响：`apps/desktop/electron-builder.yml` 为打包真相源；不要引入 electron-updater 等更新依赖；后续补 workspace 依赖打包与资源文件（迁移 SQL、托盘图标）的校验。

## D8. 浏览器 Profile 策略（2026-11，用户确认；~~已被 D17 取代~~，保留作历史记录）

- 决策：登录态靠**持久化 Profile 保活**（`data/profiles/<instanceId>`）；**一个实例独占一份 Profile，禁止多实例共用**。
- 原因：平台登录会话绑定浏览器指纹/存储，共用会互相踢登录；独立 Profile 也是「一实例一账号一房间」模型的自然结果。
- 影响：`BrowserInstanceManager` 以 instanceId 为 Profile 目录名，不得改为共享 userDataDir；删除实例时清理其 Profile 目录（待实现）；禁止跨实例复用 Cookie 之外的会话文件。

## D7. Chromium 运行时分发（2026-11，用户确认）

- 决策：**桌面端首次运行时下载** Chromium；**Docker 端构建期下载**进镜像（Dockerfile 的 `playwright install chromium` 即此策略）。
- 原因：桌面 ZIP 保持小体积、避免随包冗余；Docker 镜像自包含、启动无外网依赖。
- 影响：桌面端需要「首次运行检测 + 下载进度提示 + 失败重试/换镜像」机制（已实现，见 D31）；实现时优先复用 Playwright 的浏览器下载通道并支持 `LB_CHROMIUM_EXECUTABLE` 覆盖；离线部署场景预留手动放置浏览器的说明。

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
