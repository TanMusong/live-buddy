import fastifyCors from '@fastify/cors'
import fastifyStatic from '@fastify/static'
import fastifyWebsocket from '@fastify/websocket'
import Fastify, { type FastifyInstance } from 'fastify'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { z, ZodError } from 'zod'
import {
  AppError,
  createCore,
  retargetInstancePromptTemplates,
  sniffImageContentType,
  type Core
} from '@livebuddy/core'
import {
  appSettingsSchema,
  parseRoomId,
  platformConfigSchemas,
  type ApiHealth,
  type PlatformConfig
} from '@livebuddy/shared'

declare module 'fastify' {
  interface FastifyInstance {
    core: Core
  }
}

export interface BuildAppOptions {
  /** 复用已创建的业务核心（桌面端内嵌时传入）；不传则内部创建 */
  core?: Core
  /** 托管前端静态文件（生产模式：Docker / 桌面版发布） */
  serveStatic?: boolean
  /** 前端构建产物目录，默认 apps/ui/dist */
  staticDir?: string
}

const pkg = JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')) as {
  version: string
}

const createInstanceSchema = z.object({
  name: z.string().min(1),
  platform: z.string().min(1),
  /** 直播间（支持完整链接 / live_web_rid 链接 / 纯房间号，入库前归一化为房间号） */
  roomId: z
    .string()
    .min(1)
    .transform((value, ctx) => {
      const roomId = parseRoomId(value)
      if (!roomId) {
        ctx.addIssue({
          code: 'custom',
          message: '直播间地址无法识别（支持完整链接、live_web_rid 链接或纯房间号）'
        })
        return z.NEVER
      }
      return roomId
    }),
  refreshIntervalSec: z.number().int().positive().optional(),
  accountLabel: z.string().optional()
})

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const core = options.core ?? createCore()
  const app = Fastify({ logger: true })

  app.decorate('core', core)

  await app.register(fastifyCors, { origin: true })
  await app.register(fastifyWebsocket)

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ZodError) {
      reply
        .code(400)
        .send({ error: 'validation_error', message: error.issues.map((i) => i.message).join('; ') })
      return
    }
    if (error instanceof AppError) {
      reply.code(error.statusCode).send({ error: 'app_error', message: error.message })
      return
    }
    app.log.error(error)
    reply.code(500).send({ error: 'internal_error', message: '服务器内部错误' })
  })

  registerRoutes(app)
  // 实例运行时编排：浏览器常开（全部实例），运行中的进入直播间循环
  core.runner.startAll()

  if (options.serveStatic) {
    const staticDir = options.staticDir ?? path.resolve(__dirname, '..', '..', 'ui', 'dist')
    await app.register(fastifyStatic, { root: staticDir, prefix: '/' })
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api') || req.url.startsWith('/ws')) {
        reply.code(404).send({ error: 'not_found', message: `路由不存在: ${req.url}` })
        return
      }
      // SPA 前端路由回退到 index.html
      reply.type('text/html').sendFile('index.html')
    })
  }

  return app
}

function registerRoutes(app: FastifyInstance): void {
  app.get('/api/health', async (): Promise<ApiHealth> => ({
    status: 'ok',
    name: 'LiveBuddy',
    version: pkg.version,
    uptimeMs: Math.round(process.uptime() * 1000)
  }))

  /**
   * 程序设置（与平台无关）：AI 配置 + 提示词模板库。
   * 未保存过时返回默认值（AI 字段可从 LB_AI_* 环境变量带入）。
   */
  app.get('/api/settings', async () => app.core.settings.load(app.core.env))

  app.put('/api/settings', async (req) => {
    const settings = appSettingsSchema.parse(req.body)
    const before = app.core.settings.load(app.core.env)
    app.core.settings.save(settings)
    // 被删除的提示词模板：引用它的实例配置自动切回默认模板（变更即时同步运行时）
    retargetInstancePromptTemplates(app.core.instances, before, settings)
    return settings
  })

  app.get('/api/platforms', async () =>
    app.core.platforms.list().map((p) => ({ id: p.id, displayName: p.displayName }))
  )

  app.get('/api/instances', async () => app.core.instances.list())

  app.get('/api/logs', async (req) => {
    const { limit } = req.query as { limit?: string }
    const parsed = limit ? Number.parseInt(limit, 10) : 20
    return app.core.logs.recent(Number.isFinite(parsed) ? Math.min(parsed, 100) : 20)
  })

  app.post('/api/instances', async (req, reply) => {
    const body = createInstanceSchema.parse(req.body)
    if (!app.core.platforms.has(body.platform)) {
      throw new AppError(`未知平台: ${body.platform}`, 400)
    }
    const created = app.core.instances.create(body)
    app.core.logs.append(created.id, '实例已创建，浏览器初始化中')
    // 后台启动浏览器（初始化状态→未登录），创建接口不等待
    void app.core.runner.initialize(created.id)
    reply.code(201)
    return created
  })

  app.get('/api/instances/:id/config', async (req) => {
    const { id } = req.params as { id: string }
    const instance = app.core.instances.get(id)
    if (!instance) {
      throw new AppError(`实例不存在: ${id}`, 404)
    }
    return { platform: instance.platform, config: app.core.instances.getPlatformConfig(id) }
  })

  const putConfigSchema = z.object({ config: z.unknown() })

  app.put('/api/instances/:id/config', async (req) => {
    const { id } = req.params as { id: string }
    const instance = app.core.instances.get(id)
    if (!instance) {
      throw new AppError(`实例不存在: ${id}`, 404)
    }
    const schema = platformConfigSchemas[instance.platform]
    if (!schema) {
      throw new AppError(`平台 ${instance.platform} 的配置尚未实现`, 400)
    }
    const body = putConfigSchema.parse(req.body)
    const config = schema.parse(body.config) as PlatformConfig
    app.core.instances.setPlatformConfig(id, config)
    return { platform: instance.platform, config }
  })

  app.delete('/api/instances/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    await app.core.login.disposeInstance(id)
    app.core.instances.remove(id)
    app.core.runtimeConfig.dropInstance(id)
    app.core.runner.detach(id)
    reply.code(204)
    return null
  })

  /**
   * 主播头像（实例卡片左侧图标）：服务端下载并缓存平台图片，
   * 前端只请求本接口（不直接请求平台 URL，避免跨域）。
   */
  app.get('/api/instances/:id/avatar', async (req, reply) => {
    const { id } = req.params as { id: string }
    if (!app.core.instances.get(id)) {
      throw new AppError(`实例不存在: ${id}`, 404)
    }
    const bytes = await app.core.avatars.getAvatar(id)
    if (!bytes) {
      throw new AppError('主播头像暂不可用', 404)
    }
    return reply.type(sniffImageContentType(bytes)).send(bytes)
  })

  app.post('/api/instances/:id/login', async (req, reply) => {
    const { id } = req.params as { id: string }
    await app.core.login.startLogin(id)
    reply.code(202)
    return { status: 'logging_in' }
  })

  app.post('/api/instances/:id/pause', async (req) => {
    const { id } = req.params as { id: string }
    return app.core.instances.setRunStatus(id, 'paused')
  })

  const patchInstanceSchema = z.object({
    name: z.string().min(1).optional(),
    refreshIntervalSec: z.number().int().positive().optional()
  })

  app.patch('/api/instances/:id', async (req) => {
    const { id } = req.params as { id: string }
    const body = patchInstanceSchema.parse(req.body)
    return app.core.instances.updateBasics(id, body)
  })

  app.post('/api/instances/:id/resume', async (req) => {
    const { id } = req.params as { id: string }
    return app.core.instances.setRunStatus(id, 'running')
  })

  /** 当前实例的运行日志（实例设置页-日志/事件标签） */
  app.get('/api/instances/:id/logs', async (req) => {
    const { id } = req.params as { id: string }
    const { limit, channel } = req.query as { limit?: string; channel?: string }
    const parsed = limit ? Number.parseInt(limit, 10) : 50
    const logChannel = channel === 'event' || channel === 'lifecycle' ? channel : undefined
    return app.core.logs.recentByInstance(
      id,
      Number.isFinite(parsed) ? Math.min(parsed, 200) : 50,
      logChannel
    )
  })

  // WebSocket：向前端实时推送统一事件（登录二维码/扫码结果、状态变化、直播间事件等）
  app.get('/ws', { websocket: true }, (socket) => {
    socket.send(JSON.stringify({ type: 'hello', message: 'LiveBuddy WebSocket 已就绪' }))
    const unsubscribe = app.core.events.on('*', (event) => {
      socket.send(JSON.stringify({ type: 'event', event }))
    })
    socket.on('close', () => {
      unsubscribe()
    })
  })
}
