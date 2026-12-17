import fastifyCors from '@fastify/cors'
import fastifyStatic from '@fastify/static'
import fastifyWebsocket from '@fastify/websocket'
import Fastify, { type FastifyInstance } from 'fastify'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { z, ZodError } from 'zod'
import { AiClient, AppError, createCore, sniffImageContentType, type Core } from '@livebuddy/core'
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

/** 请求是否携带有效访问令牌（请求头 x-livebuddy-token 或 lb_token Cookie） */
function isTokenAuthorized(token: string, req: { headers: Record<string, unknown> }): boolean {
  const header = req.headers['x-livebuddy-token']
  if (typeof header === 'string' && header === token) {
    return true
  }
  const cookie = req.headers.cookie
  return typeof cookie === 'string' && cookie.split(/;\s*/).includes(`lb_token=${token}`)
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

  // 访问门禁（LB_API_TOKEN 设置时启用，桌面发布版自动生成）：网页/API/WS 均需令牌，
  // 浏览器直接访问该端口被拒；引导入口 ?token= 一次性换取 HttpOnly Cookie 后重定向，
  // 令牌不留在地址栏
  const token = core.env.LB_API_TOKEN
  if (token) {
    app.addHook('onRequest', async (req, reply) => {
      if (isTokenAuthorized(token, req)) {
        return
      }
      const url = new URL(req.url, 'http://localhost')
      const bootstrap = url.searchParams.get('token')
      if (bootstrap && bootstrap === token) {
        reply.header('set-cookie', `lb_token=${token}; HttpOnly; SameSite=Strict; Path=/`)
        url.searchParams.delete('token')
        reply.redirect(`${url.pathname}${url.search}`, 302)
        return
      }
      reply.code(403).send({ error: 'forbidden', message: '禁止访问' })
    })
  }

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
  // 实例浏览器指标采样（状态页 CPU / 内存曲线，每秒一点）
  core.metrics.start()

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
   * 程序设置（与平台无关）：AI 配置 + 默认提示词 + 默认消息模板。
   * 未保存过时返回默认值（AI 字段可从 LB_AI_* 环境变量带入）。
   */
  app.get('/api/settings', async () => app.core.settings.load(app.core.env))

  app.put('/api/settings', async (req) => {
    const settings = appSettingsSchema.parse(req.body)
    app.core.settings.save(settings)
    return settings
  })

  /**
   * AI 配置测试：用提交的（可未保存）配置发一条小 chat 请求验证配置是否正确。
   * 配置不全时返回缺失字段；请求失败返回错误信息。
   */
  app.post('/api/settings/test-ai', async (req) => {
    const settings = appSettingsSchema.parse(req.body)
    const missing: string[] = []
    if (!settings.ai.requestUrl.trim()) missing.push('requestUrl')
    if (!settings.ai.token.trim()) missing.push('token')
    if (!settings.ai.model.trim()) missing.push('model')
    if (!settings.ai.requestType) missing.push('requestType')
    if (missing.length > 0) {
      return { ok: false as const, missing }
    }
    try {
      const tester = new AiClient(() => settings)
      const startedAt = Date.now()
      const replyText = await tester.chat([{ role: 'user', content: '请仅回复两个字：正常' }], {
        maxTokens: 8,
        timeoutMs: 15000
      })
      // 一次成功请求的生成耗时（即实际应用中回复消息的参考生成时间）
      return { ok: true as const, reply: replyText, elapsedMs: Date.now() - startedAt }
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) }
    }
  })

  app.get('/api/platforms', async () =>
    app.core.platforms.list().map((p) => ({ id: p.id, displayName: p.displayName }))
  )

  app.get('/api/instances', async () => app.core.instances.list())

  app.get('/api/logs', async (req) => {
    const { limit } = req.query as { limit?: string }
    const parsed = limit ? Number.parseInt(limit, 10) : 20
    return app.core.logs.recent(Number.isFinite(parsed) ? Math.min(parsed, 500) : 20)
  })

  /** 状态页指标快照：总 CPU / 内存历史曲线 + 每实例占用（采样器每秒更新） */
  app.get('/api/metrics', async () => app.core.metrics.snapshot())

  /** 环境组件（Chromium）状态：缺失时前端显示下载遮罩（D7/D31） */
  app.get('/api/environment', async () => app.core.environment.getStatus())

  /** 启动环境组件下载（幂等；进度经 WebSocket 推送） */
  app.post('/api/environment/download', async () => app.core.environment.startDownload())

  app.post('/api/instances', async (req, reply) => {
    const body = createInstanceSchema.parse(req.body)
    if (!app.core.platforms.has(body.platform)) {
      throw new AppError(`未知平台: ${body.platform}`, 400)
    }
    // 新建实例拷贝设置中的默认消息模板与默认提示词（修改不回写设置）
    const appSettings = app.core.settings.load(app.core.env)
    const created = app.core.instances.create(body, {
      defaultTemplates: appSettings.defaultTemplates,
      prompts: appSettings.prompts
    })
    app.core.logs.append(created.id, '实例已创建，环境初始化中')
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
  const sendChatSchema = z.object({ content: z.string().min(1) })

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

  /** 手动发送弹幕（主动消息/测试通道；仅开播中的运行实例，与功能消息同一条发送队列） */
  app.post('/api/instances/:id/send', async (req) => {
    const { id } = req.params as { id: string }
    const { content } = sendChatSchema.parse(req.body)
    await app.core.automations.sendChat(id, content)
    return { status: 'sent' }
  })

  app.post('/api/instances/:id/pause', async (req) => {
    const { id } = req.params as { id: string }
    return app.core.instances.setRunStatus(id, 'paused')
  })

  app.post('/api/instances/:id/logout', async (req) => {
    const { id } = req.params as { id: string }
    await app.core.login.logout(id)
    app.core.logs.append(id, '已注销登录')
    return app.core.instances.get(id)
  })

  const cancelLoginSchema = z.object({ qrShown: z.boolean() })

  app.post('/api/instances/:id/login/cancel', async (req) => {
    const { id } = req.params as { id: string }
    const body = cancelLoginSchema.parse(req.body)
    return app.core.login.cancelLogin(id, body)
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
  app.get('/ws', { websocket: true }, (socket, req) => {
    // 访问令牌门禁兜底（onRequest 对 WS 升级可能不生效）
    const wsToken = app.core.env.LB_API_TOKEN
    if (wsToken && !isTokenAuthorized(wsToken, req)) {
      socket.close(1008, 'forbidden')
      return
    }
    socket.send(JSON.stringify({ type: 'hello', message: 'LiveBuddy WebSocket 已就绪' }))
    const unsubscribe = app.core.events.on('*', (event) => {
      socket.send(JSON.stringify({ type: 'event', event }))
    })
    const unsubscribeEnv = app.core.environment.subscribe((status) => {
      socket.send(JSON.stringify({ type: 'environment', status }))
    })
    socket.on('close', () => {
      unsubscribe()
      unsubscribeEnv()
    })
  })
}
