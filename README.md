# LiveBuddy（播伴）

多平台直播间自动化助手。通过无头浏览器持续监测多个直播间，提供欢迎观众、感谢礼物、轮播消息、AI 自动回复等自动化能力。

> **当前状态**：项目骨架阶段。工程体系（构建、API、界面、数据层、桌面壳）已可运行，直播业务功能尚未实现。

## 功能规划

- 多直播平台支持（Platform Adapter 隔离平台差异）
- 多直播间独立监控（每实例独立 Chromium 进程与登录 Profile）
- 直播开播状态检测、直播消息监听
- 欢迎观众 / 感谢礼物 / 轮播消息 / AI 自动回复
- 实例创建、删除、暂停、恢复；运行状态与执行日志管理

## 技术栈

TypeScript · Electron · Vue 3 · Vite · Element Plus · Pinia · Vue Router · Fastify · Playwright · SQLite（better-sqlite3）· Drizzle ORM · Zod · pnpm

## 环境要求

- Node.js ≥ 22.12（开发使用 26.x 验证通过）
- pnpm ≥ 10（`npm i -g pnpm`）
- Windows 10/11 x64（桌面端）或 Docker（服务端）
- 网络可访问 npm 镜像与 Electron/Playwright 二进制镜像（项目 `.npmrc` 已配置）

## 快速开始

```bash
pnpm install                                        # 安装依赖
pnpm --filter @livebuddy/core exec playwright install chromium   # 下载 Chromium
pnpm dev                                            # 桌面开发：Vite + Electron(内嵌 Fastify)
pnpm dev:server                                     # 仅后端（Docker 同款运行方式）
```

开发端口：前端 `http://localhost:5173`，API `http://127.0.0.1:3789`（`/api/health` 可用）。

## 常用命令

| 命令                                        | 说明                           |
| ------------------------------------------- | ------------------------------ |
| `pnpm build`                                | 全量构建（后端 TS + 前端产物） |
| `pnpm typecheck`                            | 类型检查                       |
| `pnpm lint` / `pnpm format`                 | ESLint / Prettier              |
| `pnpm --filter @livebuddy/core db:generate` | 修改数据表结构后生成迁移       |

## Docker 运行（预留）

```bash
docker compose -f docker/docker-compose.yml up -d --build
# 管理界面: http://localhost:3789
```

数据保存在 `livebuddy-data` 卷（容器内 `/data`），与桌面端完全独立。

## 目录结构

```
apps/desktop/    Electron 桌面壳（窗口、托盘、内嵌 Fastify）
apps/server/     Fastify REST + WebSocket
apps/ui/         Vue 3 管理界面
packages/core/   业务核心（浏览器实例、平台适配、事件、自动化、SQLite）
packages/shared/ 公共类型与工具
docs/            架构 / 决策 / 领域模型
docker/          Dockerfile 与 compose
```

## 文档

- [AGENTS.md](AGENTS.md) — 项目约定与 AI Agent 指引
- [docs/architecture.md](docs/architecture.md) — 整体架构
- [docs/decisions.md](docs/decisions.md) — 重要技术决策
- [docs/domain-model.md](docs/domain-model.md) — 核心业务概念与实体关系
