import type { Page } from 'playwright'
import type { LiveEvent } from '@livebuddy/shared'
import type { AvatarService } from '../avatars/service'
import type { BrowserInstanceManager } from '../browser/manager'
import type { LiveEventBus } from '../events/bus'
import type { MonitorInstanceManager } from '../instances/manager'
import type { LogRecorder } from '../logs/recorder'
import type { PlatformRegistry } from '../platforms/registry'

/**
 * 开播状态检测间隔。与实例的「刷新间隔」无关：后者是直播间页面自动刷新的节奏，
 * 状态检测只读页面当前 DOM（直播间页随开播/下播自行变化），固定轻量轮询即可。
 */
const STATUS_POLL_INTERVAL_MS = 30_000

/**
 * 开播状态监测（纯被动：只读页面 DOM，不点击、不发送）。
 *
 * 运行中的实例按间隔经平台 hook.detectLiveStatus 判定开播状态，变化时经
 * MonitorInstanceManager.setLiveStatus 落库并广播 `live.status_changed`
 * （日志与 WebSocket 同步前端），使实例卡片的「待机/执行中」与真实直播状态一致。
 */
export class LiveMonitor {
  private readonly timers = new Map<string, ReturnType<typeof setInterval>>()
  private readonly pages = new Map<string, Page>()
  private readonly unsubscribes = new Map<string, () => void>()

  constructor(
    private readonly instances: MonitorInstanceManager,
    private readonly browsers: BrowserInstanceManager,
    private readonly platforms: PlatformRegistry,
    private readonly events: LiveEventBus,
    private readonly avatars: AvatarService,
    private readonly logs: LogRecorder
  ) {
    events.on('instance.status_changed', (event) => {
      if (event.kind !== 'instance.status_changed') {
        return
      }
      if (event.payload.runStatus === 'running') {
        this.watch(event.instanceId)
      } else {
        this.unwatch(event.instanceId)
      }
    })
  }

  /** 进程启动时为已在运行状态的实例开启监测 */
  startForRunning(): void {
    for (const instance of this.instances.list()) {
      if (instance.runStatus === 'running') {
        this.watch(instance.id)
      }
    }
  }

  /** 开始监测（已在监测则立即校准一次） */
  watch(instanceId: string): void {
    if (this.timers.has(instanceId)) {
      void this.tick(instanceId)
      return
    }
    const timer = setInterval(() => void this.tick(instanceId), STATUS_POLL_INTERVAL_MS)
    timer.unref?.()
    this.timers.set(instanceId, timer)
    void this.tick(instanceId)
  }

  unwatch(instanceId: string): void {
    const timer = this.timers.get(instanceId)
    if (timer) {
      clearInterval(timer)
    }
    this.timers.delete(instanceId)
    this.unsubscribes.get(instanceId)?.()
    this.unsubscribes.delete(instanceId)
    this.pages.delete(instanceId)
  }

  stopAll(): void {
    for (const instanceId of [...this.timers.keys()]) {
      this.unwatch(instanceId)
    }
  }

  private async tick(instanceId: string): Promise<void> {
    const instance = this.instances.get(instanceId)
    if (!instance || instance.runStatus !== 'running') {
      this.unwatch(instanceId)
      return
    }
    try {
      const page = await this.ensureRoomPage(instance.id, instance.platform, instance.roomId)
      const pack = this.platforms.get(instance.platform)
      const status = await pack.hook.detectLiveStatus(page)
      // 页面 request 观测到的事实先落库，随后状态广播刷新时前端一并可见
      const facts = pack.hook.pageFacts(page)
      if (facts.title && facts.title !== instance.roomTitle) {
        this.instances.setRoomTitle(instanceId, facts.title)
      }
      // 未开播实例：每次刷新尝试同步登录用户名与主播头像（获取不到则保持现状）
      if (status !== 'live') {
        if (facts.loginUsername && facts.loginUsername !== instance.loginUsername) {
          this.instances.setLoginUsername(instanceId, facts.loginUsername)
          this.logs.append(instanceId, `同步到登录用户名：${facts.loginUsername}`)
        }
        if (facts.anchorAvatarUrl) {
          await this.avatars.cacheFromUrl(instanceId, facts.anchorAvatarUrl)
        }
      }
      if (status !== instance.liveStatus) {
        this.instances.setLiveStatus(instanceId, status)
      }
    } catch (e) {
      // 页面未就绪/浏览器启动失败：丢弃页面缓存，下一轮重开直播间
      this.pages.delete(instanceId)
      console.warn(
        `[live-monitor] 开播状态检测失败 instance=${instanceId}:`,
        e instanceof Error ? e.message : e
      )
    }
  }

  private async ensureRoomPage(
    instanceId: string,
    platform: string,
    roomId: string
  ): Promise<Page> {
    const cached = this.pages.get(instanceId)
    if (cached && !cached.isClosed()) {
      return cached
    }
    const context = await this.browsers.start({ instanceId, headless: true })
    const pages = context.pages()
    const page = pages[0] ?? (await context.newPage())
    const pack = this.platforms.get(platform)
    // 先订阅再进房：im/fetch 历史批在页面加载期就返回，订阅晚于导航会错过
    this.unsubscribes.get(instanceId)?.()
    this.unsubscribes.set(
      instanceId,
      await pack.hook.subscribeMessages(page, (platformEvent) => {
        this.events.emit({
          kind: platformEvent.kind,
          instanceId,
          timestamp: Date.now(),
          payload: platformEvent.payload
        } as LiveEvent)
      })
    )
    await pack.hook.openRoom(page, pack.roomUrl(roomId))
    this.pages.set(instanceId, page)
    return page
  }
}
