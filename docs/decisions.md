# 技术决策记录

按时间倒序记录会影响全局的技术选择。变更技术栈前先在此补充记录。

## D11. 抖音登录脚本实现方式（2026-11）

- 决策：douyin 平台 login 脚本**只驱动真实页面、观察页面自身行为**，不伪造平台接口（不直接请求 `get_qrcode`/`check_qrconnect`）。入口为顶部「登录」按钮（Semi Design，需重试点击，passport 弹层异步渲染）；二维码锚定弹层内 `img[src^="data:image"]`（方形 ≥100px），弹层存在性锚定 `#douyin_login_comp_scan_title`；扫码结果监听页面自身的 `check_qrconnect` 响应（new/scanned/confirmed/expired）；登录用户名从页面用户信息接口响应中递归提取常见字段。契约新增 `openLogin()`（登录入口唤起）。
- 原因：页面自带安全签名（a_bogus/msToken），直连接口既脆弱又越界；DOM 选择器只锚定 id 与结构特征，不依赖混淆 class（`img.RhjdbXj8` 之类随时会变）。
- 影响：抖音页面改版需回归本脚本（选择器失效时 captureQrCode 返回 null、openLogin 抛错，可见地失败而非静默）；`isLoginExpired`（直播间 HTML 判登录失效）仍为桩，随直播间 hook 一起实现。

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
