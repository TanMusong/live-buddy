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
      headless: options.headless ?? true,
      ...(executablePath ? { executablePath } : {})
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
