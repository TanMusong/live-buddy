import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page, Response } from 'playwright'
import type { BrowserInstanceManager } from '../browser/manager'
import type { LiveEventBus } from '../events/bus'
import type { MonitorInstanceManager } from '../instances/manager'
import type { PlatformRegistry } from '../platforms/registry'

/**
 * 主播头像服务（实例卡片左侧图标）：
 * 登录成功后从直播间页面自身的 `room/web/enter` 响应中取主播头像 URL，
 * **由服务端下载并缓存**——前端只请求本服务的 `/api/instances/:id/avatar`，
 * 不直接请求平台 URL（避免跨域）。
 */
export class AvatarService {
  private readonly inflight = new Map<string, Promise<Buffer | null>>()

  constructor(
    private readonly instances: MonitorInstanceManager,
    private readonly browsers: BrowserInstanceManager,
    private readonly platforms: PlatformRegistry,
    private readonly cacheDir: string,
    events: LiveEventBus
  ) {
    mkdirSync(cacheDir, { recursive: true })
    // 登录成功即预热头像（事件驱动，前端随后刷新时通常已可命中缓存）
    events.on('login.succeeded', (event) => {
      void this.resolve(event.instanceId)
    })
  }

  /** 缓存优先；未缓存时现场解析（打开实例会话读取 room/web/enter） */
  async getAvatar(instanceId: string): Promise<Buffer | null> {
    const file = this.cacheFile(instanceId)
    if (existsSync(file)) {
      return readFileSync(file)
    }
    return this.resolve(instanceId)
  }

  /** 并发去重的解析入口 */
  resolve(instanceId: string): Promise<Buffer | null> {
    const existing = this.inflight.get(instanceId)
    if (existing) {
      return existing
    }
    const task = this.doResolve(instanceId).finally(() => {
      this.inflight.delete(instanceId)
    })
    this.inflight.set(instanceId, task)
    return task
  }

  /** 已有观测到的头像 URL 时直接下载缓存（幂等：已缓存则跳过） */
  async cacheFromUrl(instanceId: string, avatarUrl: string): Promise<void> {
    const file = this.cacheFile(instanceId)
    if (existsSync(file)) {
      return
    }
    const response = await fetch(avatarUrl, { signal: AbortSignal.timeout(15000) })
    if (!response.ok) {
      return
    }
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > 0) {
      writeFileSync(file, bytes)
    }
  }

  private cacheFile(instanceId: string): string {
    return path.join(this.cacheDir, `${instanceId}.img`)
  }

  private async doResolve(instanceId: string): Promise<Buffer | null> {
    const instance = this.instances.get(instanceId)
    if (!instance) {
      return null
    }
    try {
      // 头像解析只在实例已持有（或本就应持有，如登录/运行中）浏览器会话时进行，
      // 不为未登录/暂停等状态单独创建 BrowserContext（按需创建原则，见 D17）
      const context =
        this.browsers.get(instanceId) ??
        (instance.runStatus === 'running' || instance.runStatus === 'logging_in'
          ? await this.browsers.acquire(instanceId)
          : undefined)
      if (!context) {
        return null
      }
      const page = context.pages()[0] ?? (await context.newPage())
      const roomUrl = this.platforms.get(instance.platform).roomUrl(instance.roomId)
      const avatarUrl = await captureAvatarUrl(page, roomUrl)
      if (!avatarUrl) {
        return null
      }
      // 服务端下载平台图片（Node 侧无跨域限制）
      const response = await fetch(avatarUrl, { signal: AbortSignal.timeout(15000) })
      if (!response.ok) {
        return null
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length === 0) {
        return null
      }
      writeFileSync(this.cacheFile(instanceId), bytes)
      return bytes
    } catch {
      return null
    }
  }
}

/** 打开直播间并从 room/web/enter 响应提取主播头像 URL */
async function captureAvatarUrl(page: Page, roomUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (url: string | null): void => {
      if (settled) {
        return
      }
      settled = true
      page.off('response', onResponse)
      clearTimeout(timer)
      resolve(url)
    }
    const onResponse = (response: Response): void => {
      const u = response.url()
      if (!u.includes('room/web/enter') && !u.includes('webcast/room/enter')) {
        return
      }
      void response
        .json()
        .then((body) => finish(pickAvatarUrl(body)))
        .catch(() => undefined)
    }
    const timer = setTimeout(() => finish(null), 30000)
    page.on('response', onResponse)
    void page.goto(roomUrl, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {
      setTimeout(() => finish(null), 2000)
    })
  })
}

/** 从 room/web/enter 提取主播头像 URL（实测：data.user 即主播，头像在 avatar_thumb 等） */
function pickAvatarUrl(body: unknown): string | null {
  const data = (body as { data?: Record<string, unknown> })?.data
  if (!data) {
    return null
  }
  // 优先 room/web/enter 的 data.user（主播）；保留 feed 式 data.data.owner 兜底
  for (const node of [data.user, (data.data as Record<string, unknown> | undefined)?.owner]) {
    const url = pickAvatarFromUser(node)
    if (url) {
      return url
    }
  }
  return null
}

function pickAvatarFromUser(node: unknown): string | null {
  if (!node || typeof node !== 'object') {
    return null
  }
  const record = node as Record<string, unknown>
  for (const key of ['avatar_thumb', 'avatar_medium', 'avatar_large', 'avatar', 'avatar_url']) {
    const value = record[key]
    const url =
      typeof value === 'string'
        ? value
        : ((value as { url_list?: string[] } | null)?.url_list?.[0] ?? null)
    if (typeof url === 'string' && url.startsWith('http')) {
      return url
    }
  }
  for (const [key, value] of Object.entries(record)) {
    if (!/avatar/i.test(key)) {
      continue
    }
    const url =
      typeof value === 'string'
        ? value
        : ((value as { url_list?: string[] } | null)?.url_list?.[0] ?? null)
    if (typeof url === 'string' && url.startsWith('http')) {
      return url
    }
  }
  return null
}

/** 根据文件魔数判断图片类型（CDN 可能返回 png/jpeg/webp） */
export function sniffImageContentType(bytes: Buffer): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return 'image/jpeg'
  }
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF') {
    return 'image/webp'
  }
  return 'application/octet-stream'
}
