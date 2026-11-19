import type { Page } from 'playwright'
import type { LiveEvent } from '@livebuddy/shared'
import type { AvatarService } from '../avatars/service'
import type { BrowserInstanceManager } from '../browser/manager'
import type { LiveEventBus } from '../events/bus'
import type { MonitorInstanceManager } from '../instances/manager'
import type { LogRecorder } from '../logs/recorder'
import type { PlatformScriptPack } from '../platforms/types'
import type { PlatformRegistry } from '../platforms/registry'

/**
 * 实例运行时编排（与用户确认的运行设计一致）：
 *
 * 1. 实例创建即启动 headless 浏览器；不论实例什么状态浏览器持续运行
 * 2. 登录时浏览器访问登录页执行登录；登录成功后网页导航到直播间，最多只保留一个网页
 * 3. 未开播：按实例设置的间隔刷新网页，每次刷新同步头像/登录用户名/开播状态
 * 4. 判定开播：执行实例功能逻辑（消息捕获经事件总线分发；发送类自动化待接入）
 * 5. 收到直播间关闭事件（消息流结束标记）：重新计时，回到按间隔刷新
 * 6. 刷新时发现登录失效（request 数据）：置登录失效，停止自动刷新并停页
 * 7. 暂停（无论开播与否）/错误：停止循环并停页（about:blank 降内存）；恢复则导航回直播间继续
 * 8. 删除实例才真正关闭浏览器
 */
export class InstanceRunner {
  private readonly loops = new Map<
    string,
    {
      mode: 'idle' | 'refresh' | 'live'
      timer?: ReturnType<typeof setTimeout>
      unsubscribe?: () => void
      page?: Page
    }
  >()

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
      this.onStatusChanged(event.instanceId, event.payload.runStatus)
    })
    // 错误事件：状态置为错误（处理同暂停——状态流转触发停循环与停页）
    events.on('error', (event) => {
      if (event.kind !== 'error') {
        return
      }
      try {
        this.instances.setRunStatus(event.instanceId, 'error')
      } catch {
        // 实例已删除等情况忽略
      }
    })
  }

  /** 创建实例后的初始化：启动浏览器（成功→未登录；失败→错误） */
  async initialize(instanceId: string): Promise<void> {
    try {
      await this.browsers.start({ instanceId, headless: true })
      this.instances.setRunStatus(instanceId, 'created')
    } catch (e) {
      this.logs.append(instanceId, `初始化失败：${errText(e)}`, 'error')
      try {
        this.instances.setRunStatus(instanceId, 'error')
      } catch {
        // 状态不允许时忽略
      }
    }
  }

  /** 进程启动：为全部实例常开浏览器；运行中的进入直播间循环，其余停页待命 */
  startAll(): void {
    for (const instance of this.instances.list()) {
      void (async () => {
        try {
          await this.browsers.start({ instanceId: instance.id, headless: true })
          const current = this.instances.get(instance.id)
          if (!current) {
            return
          }
          if (current.runStatus === 'initializing') {
            // 上个进程中断在初始化途中
            this.instances.setRunStatus(instance.id, 'created')
          } else if (current.runStatus === 'running') {
            await this.enterRoom(instance.id)
          } else {
            await this.park(instance.id)
          }
        } catch (e) {
          this.logs.append(instance.id, `浏览器启动失败：${errText(e)}`, 'error')
        }
      })()
    }
  }

  /** 删除实例时清理（浏览器由调用方关闭） */
  detach(instanceId: string): void {
    this.stopLoop(instanceId)
    this.loops.delete(instanceId)
  }

  /** 进程退出：清掉所有循环（浏览器由调用方关闭） */
  stopAll(): void {
    for (const instanceId of [...this.loops.keys()]) {
      this.detach(instanceId)
    }
  }

  private onStatusChanged(instanceId: string, runStatus: string): void {
    switch (runStatus) {
      case 'running':
        // 登录成功/恢复：导航到直播间，按开播状态继续
        void this.enterRoom(instanceId)
        break
      case 'logging_in':
        // 登录流程接管网页，停掉既有循环
        this.stopLoop(instanceId)
        break
      case 'paused':
      case 'stopped':
      case 'error':
      case 'login_expired':
        // 暂停/停止/错误/登录失效：停止循环并停页（浏览器保持运行）
        this.stopLoop(instanceId)
        void this.park(instanceId)
        break
      default:
        break
    }
  }

  /** 导航到直播间（刷新网页）→ 同步事实 → 按状态进入 开播功能 或 间隔刷新 */
  private async enterRoom(instanceId: string): Promise<void> {
    const instance = this.instances.get(instanceId)
    if (!instance || instance.runStatus !== 'running') {
      return
    }
    this.stopLoop(instanceId)
    let unsubscribe: (() => void) | undefined
    try {
      const page = await this.ensurePage(instanceId)
      const pack = this.platforms.get(instance.platform)
      // 先订阅再进房：im/fetch 历史批与 WS 消息流都在页面加载期建立，
      // 订阅晚于导航会错过（实测事件量 15 vs 128 / 15 秒）
      unsubscribe = await pack.hook.subscribeMessages(page, (platformEvent) => {
        if (platformEvent.kind === 'live.status_changed') {
          // 直播间关闭事件（消息流结束标记）
          this.onStreamEnded(instanceId)
          return
        }
        this.events.emit({
          kind: platformEvent.kind,
          instanceId,
          timestamp: Date.now(),
          payload: platformEvent.payload
        } as LiveEvent)
      })
      await pack.hook.openRoom(page, pack.roomUrl(instance.roomId))
      await this.syncFacts(instanceId, pack, page)
      if (await pack.login.isLoginExpired(page)) {
        unsubscribe()
        unsubscribe = undefined
        this.logs.append(instanceId, '登录已失效，自动刷新暂停，请重新登录', 'warn')
        this.instances.setRunStatus(instanceId, 'login_expired')
        return
      }
      const status = await pack.hook.detectLiveStatus(page)
      if (status !== this.instances.get(instanceId)?.liveStatus) {
        this.instances.setLiveStatus(instanceId, status)
      }
      if (status === 'live') {
        this.startLive(instanceId, page, unsubscribe)
        return
      }
      unsubscribe()
      unsubscribe = undefined
      this.scheduleRefresh(instanceId)
    } catch (e) {
      unsubscribe?.()
      this.logs.append(instanceId, `进入直播间失败：${errText(e)}`, 'warn')
      this.scheduleRefresh(instanceId)
    }
  }

  /** 开播：执行功能逻辑（消息捕获分发到事件总线）；等待直播间关闭事件 */
  private startLive(instanceId: string, page: Page, unsubscribe: () => void): void {
    const loop = this.loopFor(instanceId)
    loop.mode = 'live'
    loop.page = page
    loop.unsubscribe = unsubscribe
    // 安全网：下播判定以消息流事件为主，每分钟复核一次防漏（事件丢失时不会卡在开播态）
    loop.timer = setInterval(() => {
      void this.recheckLive(instanceId)
    }, 60_000)
    loop.timer.unref?.()
    this.logs.append(instanceId, '开播中：功能逻辑执行（消息捕获已接入）')
  }

  /** 开播中的定期复核：状态已不是直播则按「直播间关闭」处理 */
  private async recheckLive(instanceId: string): Promise<void> {
    const loop = this.loops.get(instanceId)
    if (!loop || loop.mode !== 'live' || !loop.page) {
      return
    }
    const instance = this.instances.get(instanceId)
    if (!instance || instance.runStatus !== 'running') {
      return
    }
    try {
      const pack = this.platforms.get(instance.platform)
      const status = await pack.hook.detectLiveStatus(loop.page)
      if (status !== 'live') {
        this.logs.append(instanceId, '复核判定下播（下播事件可能丢失），回到间隔刷新')
        this.onStreamEnded(instanceId)
      }
    } catch {
      // 复核失败不打断功能逻辑，下轮再查
    }
  }

  /** 直播间关闭：重新计时，回到按间隔刷新网页 */
  private onStreamEnded(instanceId: string): void {
    this.stopLoop(instanceId)
    const instance = this.instances.get(instanceId)
    if (!instance || instance.runStatus !== 'running') {
      return
    }
    if (instance.liveStatus !== 'offline') {
      this.instances.setLiveStatus(instanceId, 'offline')
    }
    this.scheduleRefresh(instanceId)
  }

  /** 未开播：按实例设置的间隔刷新网页（下次刷新即重新进入直播间） */
  private scheduleRefresh(instanceId: string): void {
    const instance = this.instances.get(instanceId)
    if (!instance || instance.runStatus !== 'running') {
      return
    }
    const loop = this.loopFor(instanceId)
    loop.mode = 'refresh'
    const delayMs = Math.max(5, instance.refreshIntervalSec) * 1000
    loop.timer = setTimeout(() => {
      loop.timer = undefined
      void this.enterRoom(instanceId)
    }, delayMs)
    loop.timer.unref?.()
  }

  /** 每次刷新同步：直播间名称 / 登录用户名 / 主播头像（request 观测，获取不到则保持现状） */
  private async syncFacts(instanceId: string, pack: PlatformScriptPack, page: Page): Promise<void> {
    const facts = pack.hook.pageFacts(page)
    const instance = this.instances.get(instanceId)
    if (!instance) {
      return
    }
    if (facts.title && facts.title !== instance.roomTitle) {
      this.instances.setRoomTitle(instanceId, facts.title)
    }
    if (facts.loginUsername && facts.loginUsername !== instance.loginUsername) {
      this.instances.setLoginUsername(instanceId, facts.loginUsername)
      this.logs.append(instanceId, `同步到登录用户名：${facts.loginUsername}`)
    }
    if (facts.anchorAvatarUrl) {
      await this.avatars.cacheFromUrl(instanceId, facts.anchorAvatarUrl)
    }
  }

  /** 停页待命：导航到空页面（保留唯一网页与浏览器会话，降内存） */
  private async park(instanceId: string): Promise<void> {
    try {
      const context = this.browsers.get(instanceId)
      const page = context?.pages()[0]
      if (page && !page.isClosed()) {
        await page.goto('about:blank').catch(() => undefined)
      }
    } catch {
      // 停页失败不影响状态
    }
  }

  /** 唯一网页：复用既有页面，不新建第二个 */
  private async ensurePage(instanceId: string): Promise<Page> {
    const context = await this.browsers.start({ instanceId, headless: true })
    const pages = context.pages()
    return pages[0] ?? (await context.newPage())
  }

  private loopFor(instanceId: string) {
    let loop = this.loops.get(instanceId)
    if (!loop) {
      loop = { mode: 'idle' }
      this.loops.set(instanceId, loop)
    }
    return loop
  }

  private stopLoop(instanceId: string): void {
    const loop = this.loops.get(instanceId)
    if (!loop) {
      return
    }
    if (loop.timer) {
      clearTimeout(loop.timer)
    }
    loop.unsubscribe?.()
    loop.mode = 'idle'
    loop.timer = undefined
    loop.unsubscribe = undefined
    loop.page = undefined
  }
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
