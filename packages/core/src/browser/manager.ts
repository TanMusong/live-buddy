import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { chromium, type BrowserContext } from 'playwright'

export interface BrowserInstanceOptions {
  instanceId: string
  headless?: boolean
  /** 可选：指定 Chromium 可执行文件（不指定则用 Playwright 自带 Chromium） */
  executablePath?: string
}

/**
 * 与真实浏览器一致的默认上下文参数。
 * 实测：使用 Playwright 默认指纹（HeadlessChrome UA 等）时，抖音 im/fetch
 * 消息流会被降级为空响应、聊天列表不渲染——必须使用常规浏览器指纹。
 */
const DEFAULT_CONTEXT_OPTIONS = {
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
  viewport: { width: 1280, height: 800 },
  locale: 'zh-CN'
}

/**
 * 浏览器实例管理：每个监控实例一个独立 Chromium 持久化会话，
 * Profile 目录互相隔离，登录态保存在各自的 Profile 中。
 */
export class BrowserInstanceManager {
  private contexts = new Map<string, BrowserContext>()

  constructor(
    private readonly profilesDir: string,
    private readonly defaultExecutablePath?: string
  ) {}

  profileDir(instanceId: string): string {
    return path.join(this.profilesDir, instanceId)
  }

  async start(options: BrowserInstanceOptions): Promise<BrowserContext> {
    const existing = this.contexts.get(options.instanceId)
    if (existing) {
      return existing
    }

    const userDataDir = this.profileDir(options.instanceId)
    mkdirSync(userDataDir, { recursive: true })

    const executablePath = options.executablePath ?? this.defaultExecutablePath
    const context = await chromium.launchPersistentContext(userDataDir, {
      ...DEFAULT_CONTEXT_OPTIONS,
      headless: options.headless ?? true,
      // 用完整版 Chromium（channel: 'chromium'）而非默认的 chrome-headless-shell：
      // 后者是 console 子系统程序，Windows 上每次拉起（及其子进程）都会闪出命令行窗口。
      // 指定自定义可执行文件时以用户配置为准。
      ...(executablePath ? { executablePath } : { channel: 'chromium' as const })
    })
    this.contexts.set(options.instanceId, context)
    return context
  }

  get(instanceId: string): BrowserContext | undefined {
    return this.contexts.get(instanceId)
  }

  async stop(instanceId: string): Promise<void> {
    const context = this.contexts.get(instanceId)
    if (!context) {
      return
    }
    this.contexts.delete(instanceId)
    await context.close()
  }

  async stopAll(): Promise<void> {
    const all = [...this.contexts.entries()]
    this.contexts.clear()
    await Promise.all(all.map(([, context]) => context.close().catch(() => undefined)))
  }

  hasProfile(instanceId: string): boolean {
    return existsSync(this.profileDir(instanceId))
  }
}
