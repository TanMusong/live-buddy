# syntax=docker/dockerfile:1
# LiveBuddy Docker 镜像（骨架配置，尚未在 CI 中构建验证）
# 构建上下文为仓库根目录：docker compose -f docker/docker-compose.yml up -d --build

# ---------- 构建阶段 ----------
FROM node:22-bookworm-slim AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

# 先复制依赖清单，利用构建缓存
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/desktop/package.json apps/desktop/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/ui/package.json apps/ui/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json tsconfig.json ./
COPY packages ./packages
COPY apps/server ./apps/server
COPY apps/ui ./apps/ui

RUN pnpm build:ts && pnpm --filter @livebuddy/ui build

# ---------- 运行阶段 ----------
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    LB_API_HOST=0.0.0.0 \
    LB_API_PORT=3789 \
    LB_DATA_DIR=/data \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# Linux Chromium 运行时依赖 + 思源黑体（fonts-noto-cjk 即 Source Han Sans 同字形设计，
# 界面首选 web 打包的 Noto Sans SC Variable，此包为系统级回退）
RUN apt-get update && apt-get install -y --no-install-recommends \
    libnss3 libnspr4 libdbus-1-3 libatk1.0-0 libatk-bridge2.0-0 libcups2 \
    libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
    libgbm1 libasound2 libpango-1.0-0 libcairo2 libatspi2.0-0 \
    fonts-liberation fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/desktop/package.json apps/desktop/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/ui/package.json apps/ui/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/shared/package.json packages/shared/package.json

# 仅安装生产依赖（better-sqlite3 自带 N-API 预编译产物，无需编译工具链）
RUN pnpm install --prod --frozen-lockfile

# 复制构建产物与迁移文件
COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/packages/core/dist packages/core/dist
COPY --from=builder /app/packages/core/drizzle packages/core/drizzle
COPY --from=builder /app/apps/server/dist apps/server/dist
COPY --from=builder /app/apps/ui/dist apps/ui/dist

# 下载 Playwright Chromium（后续可改为镜像内预置或运行时挂载缓存）
RUN pnpm --filter @livebuddy/core exec playwright install chromium

EXPOSE 3789
VOLUME ["/data"]

CMD ["node", "apps/server/dist/standalone.js"]
