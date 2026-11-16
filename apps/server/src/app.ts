import fastifyCors from '@fastify/cors'
import fastifyStatic from '@fastify/static'
import fastifyWebsocket from '@fastify/websocket'
import Fastify, { type FastifyInstance } from 'fastify'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { z, ZodError } from 'zod'
import { AppError, createCore, type Core } from '@livebuddy/core'
import type { ApiHealth } from '@livebuddy/shared'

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
  roomUrl: z.string().min(1),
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

  app.get('/api/platforms', async () =>
    app.core.platforms.list().map((p) => ({ id: p.id, displayName: p.displayName }))
  )

  app.get('/api/instances', async () => app.core.instances.list())

  app.post('/api/instances', async (req, reply) => {
    const body = createInstanceSchema.parse(req.body)
    if (!app.core.platforms.has(body.platform)) {
      throw new AppError(`未知平台: ${body.platform}`, 400)
    }
    const created = app.core.instances.create(body)
    reply.code(201)
    return created
  })

  app.delete('/api/instances/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    await app.core.login.disposeInstance(id)
    app.core.instances.remove(id)
    reply.code(204)
    return null
  })

  app.post('/api/instances/:id/login', async (req, reply) => {
    const { id } = req.params as { id: string }
    await app.core.login.startLogin(id)
    reply.code(202)
    return { status: 'logging_in' }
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
