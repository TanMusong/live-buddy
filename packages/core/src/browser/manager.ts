import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext, type CDPSession } from 'playwright'

/**
 * 与真实浏览器一致的默认上下文参数。
 * 实测：使用 Playwright 默认指纹（HeadlessChrome UA 等）时，抖音 im/fetch
 * 消息流会被降级为空响应、聊天列表不渲染——必须使用常规浏览器指纹。
 */
const DEFAULT_CONTEXT_OPTIONS = {
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
  // 视口不可收窄：实测 ≤1024 宽时 passport 登录弹层不再渲染扫码面板（疑似响应式断点），
  // 二维码捕获直接失效；1280×800 为实测可用值
  viewport: { width: 1280, height: 800 },
  locale: 'zh-CN'
}

/**
 * 监控页资源裁剪：图片/字体/媒体一律不下载（省大量内存与带宽）。
 * 不受影响：聊天文本与 WS 消息流、request 观测、URL 级识别（礼物图鉴哈希/头像 URL
 * 取的是 URL 字符串而非像素）。注意走 route 拦截而非 blink imagesEnabled——
 * 后端到端连 data: URL 图片一起废掉（登录二维码是 data: URL，必须保留）。
 */
const BLOCKED_RESOURCE_TYPES = new Set(['image', 'font', 'media'])

/**
 * 直播流请求（拉流 CDN 与切片：pull-flv/hls/lls、.flv/.m3u8/.sdp 等）：
 * 未登录阶段屏蔽——直播间页拉流请求多而重，会拖慢页面渲染导致登录弹层迟迟不出（登录超时根因）。
 * 登录成功后放行；产品本身不需要视频画面，屏蔽不影响 IM 与 request 观测。
 */
const STREAM_URL_RE = /(pull-(flv|hls|lls)-|\.flv(\?|$)|\.m3u8(\?|$)|\.sdp(\?|$)|\.ts(\?|$))/i

/**
 * 浏览器管理（D17）：全应用仅运行一个 Chromium 进程，实例间以 BrowserContext 隔离。
 *
 * - 登录态经 storageState 落盘（loginsDir/<instanceId>.json）持久化，重建 Context 时恢复
 * - Context 按需创建（登录 / 运行）；暂停、错误、未登录、登录失效时释放（由运行时编排驱动）
 * - 无任何活跃 Context 时关闭 Chromium，下次需要时再启动
 * - 旧版「一实例一 Chromium Profile」目录仅作一次性迁移来源（提取登录态后改名停用）
 */
export class BrowserInstanceManager {
  private browser?: Browser
  private launchTask?: Promise<Browser>
  private cdp?: CDPSession
  private readonly contexts = new Map<string, BrowserContext>()
  /** 各实例当前 Context 的创建时间（状态页「本次运行时长」数据源） */
  private readonly startedAt = new Map<string, number>()
  /** 登录未完成的实例：屏蔽直播流请求（未登录时屏蔽，登录成功后放行） */
  private readonly streamBlocked = new Set<string>()

  constructor(
    private readonly loginsDir: string,
    /** 旧版每实例 Profile 目录的父目录（仅迁移用） */
    private readonly profilesDir: string,
    private readonly defaultExecutablePath?: string
  ) {}

  /** 按需取得实例的 BrowserContext：已存在则复用，否则按登录态文件新建（无则全新会话） */
  async acquire(instanceId: string): Promise<BrowserContext> {
    const existing = this.contexts.get(instanceId)
    if (existing && existing.browser()?.isConnected() !== false) {
      return existing
    }
    await this.migrateLegacyProfile(instanceId)
    const browser = await this.ensureBrowser()
    const stateFile = this.stateFile(instanceId)
    const context = await browser.newContext(
      existsSync(stateFile)
        ? { ...DEFAULT_CONTEXT_OPTIONS, storageState: stateFile }
        : { ...DEFAULT_CONTEXT_OPTIONS }
    )
    // 资源裁剪：图片/字体/媒体不下载（网络层拦截，data: URL 不受影响）；
    // 登录未完成时叠加屏蔽直播流请求（见 STREAM_URL_RE）
    await context.route('**/*', (route) => {
      const request = route.request()
      const block =
        BLOCKED_RESOURCE_TYPES.has(request.resourceType()) ||
        (this.streamBlocked.has(instanceId) && STREAM_URL_RE.test(request.url()))
      const action = block ? route.abort() : route.continue()
      void action.catch(() => undefined)
    })
    this.contexts.set(instanceId, context)
    this.startedAt.set(instanceId, Date.now())
    return context
  }

  get(instanceId: string): BrowserContext | undefined {
    return this.contexts.get(instanceId)
  }

  /** 未登录阶段屏蔽直播流请求（登录中=true；登录成功/注销按需切换） */
  setStreamBlocked(instanceId: string, blocked: boolean): void {
    if (blocked) {
      this.streamBlocked.add(instanceId)
    } else {
      this.streamBlocked.delete(instanceId)
    }
  }

  /** 实例当前 Context 的连续运行时长（毫秒）；无活跃 Context 返回 0 */
  uptimeMs(instanceId: string): number {
    const at = this.startedAt.get(instanceId)
    return at ? Date.now() - at : 0
  }

  /**
   * 全部活跃 BrowserContext 与各自会话时长（状态页按 Context 统计，
   * 不关心归属哪个实例）。空闲（无活跃 Context）时返回空数组。
   */
  listContexts(): Array<{ context: BrowserContext; uptimeMs: number }> {
    const now = Date.now()
    return [...this.contexts.entries()]
      .filter(([, context]) => context.browser()?.isConnected() !== false)
      .map(([id, context]) => ({ context, uptimeMs: now - (this.startedAt.get(id) ?? now) }))
  }

  /** 落盘当前登录态（登录成功、定时保活、释放前调用） */
  async saveState(instanceId: string): Promise<void> {
    const context = this.contexts.get(instanceId)
    if (!context) {
      return
    }
    const state = await context.storageState()
    mkdirSync(this.loginsDir, { recursive: true })
    writeFileSync(this.stateFile(instanceId), JSON.stringify(state))
  }

  /** 释放实例 Context（落盘登录态并关闭）；无活跃 Context 时一并关闭 Chromium */
  async release(instanceId: string): Promise<void> {
    const context = this.contexts.get(instanceId)
    if (!context) {
      return
    }
    await this.saveState(instanceId).catch(() => undefined)
    this.contexts.delete(instanceId)
    this.startedAt.delete(instanceId)
    await context.close().catch(() => undefined)
    if (this.contexts.size === 0) {
      await this.closeBrowser()
    }
  }

  /**
   * 注销登录：关闭会话（**不落盘**登录态）并删除 storageState 文件。
   * 先摘除 Context 登记——并发的 saveState/release 因查无 Context 而跳过落盘，不残留登录态。
   */
  async logout(instanceId: string): Promise<void> {
    const context = this.contexts.get(instanceId)
    this.contexts.delete(instanceId)
    this.startedAt.delete(instanceId)
    if (context) {
      await context.close().catch(() => undefined)
      if (this.contexts.size === 0) {
        await this.closeBrowser()
      }
    }
    rmSync(this.stateFile(instanceId), { force: true })
  }

  /** 进程退出等场景：全部落盘并关闭（最后一个 Context 释放时关闭 Chromium） */
  async stopAll(): Promise<void> {
    for (const instanceId of [...this.contexts.keys()]) {
      await this.release(instanceId)
    }
    await this.closeBrowser()
  }

  /** 共享浏览器的 CDP 会话（状态页指标用）；Chromium 未运行时返回 null（指标为 0，不主动拉起） */
  async cdpSession(): Promise<CDPSession | null> {
    const browser = this.browser
    if (!browser?.isConnected()) {
      return null
    }
    if (!this.cdp) {
      try {
        this.cdp = await browser.newBrowserCDPSession()
      } catch {
        return null
      }
    }
    return this.cdp
  }

  private stateFile(instanceId: string): string {
    return path.join(this.loginsDir, `${instanceId}.json`)
  }

  private async ensureBrowser(): Promise<Browser> {
    if (this.browser?.isConnected()) {
      return this.browser
    }
    if (!this.launchTask) {
      this.launchTask = chromium
        .launch({
          headless: true,
          // 启动级裁剪：关 GPU/扩展/音频（监控页不需要渲染与媒体播放）
          args: [
            '--disable-gpu',
            '--disable-extensions',
            '--mute-audio',
            '--disable-dev-shm-usage'
          ],
          // 用完整版 Chromium（channel: 'chromium'）而非默认的 chrome-headless-shell：
          // 后者是 console 子系统程序，Windows 上每次拉起（及其子进程）都会闪出命令行窗口。
          ...(this.defaultExecutablePath
            ? { executablePath: this.defaultExecutablePath }
            : { channel: 'chromium' as const })
        })
        .then((browser) => {
          this.browser = browser
          browser.on('disconnected', () => this.onBrowserGone())
          return browser
        })
        .finally(() => {
          this.launchTask = undefined
        })
    }
    return this.launchTask
  }

  private onBrowserGone(): void {
    this.browser = undefined
    this.cdp = undefined
    this.contexts.clear()
    this.startedAt.clear()
  }

  private async closeBrowser(): Promise<void> {
    const browser = this.browser
    this.onBrowserGone()
    if (browser) {
      await browser.close().catch(() => undefined)
    }
  }

  /** 一次性迁移：旧版持久化 Profile → storageState 文件；成功后旧目录改名停用 */
  private async migrateLegacyProfile(instanceId: string): Promise<void> {
    const stateFile = this.stateFile(instanceId)
    if (existsSync(stateFile)) {
      return
    }
    const legacyDir = path.join(this.profilesDir, instanceId)
    if (!existsSync(legacyDir)) {
      return
    }
    try {
      const context = await chromium.launchPersistentContext(legacyDir, {
        ...DEFAULT_CONTEXT_OPTIONS,
        headless: true,
        ...(this.defaultExecutablePath
          ? { executablePath: this.defaultExecutablePath }
          : { channel: 'chromium' as const })
      })
      try {
        const state = await context.storageState()
        mkdirSync(this.loginsDir, { recursive: true })
        if (state.cookies.length > 0) {
          writeFileSync(stateFile, JSON.stringify(state))
        }
      } finally {
        await context.close().catch(() => undefined)
      }
      renameSync(legacyDir, `${legacyDir}.migrated`)
    } catch {
      // 迁移失败保留旧目录下次再试；本次按无登录态处理
    }
  }
}
