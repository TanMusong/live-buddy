import type { Page } from 'playwright'
import type { LiveEvent } from '@livebuddy/shared'
import type { AvatarService } from '../avatars/service'
import type { BrowserInstanceManager } from '../browser/manager'
import { publicErrorText } from '../errors'
import type { LiveEventBus } from '../events/bus'
import type { MonitorInstanceManager } from '../instances/manager'
import type { LogRecorder } from '../logs/recorder'
import type { PlatformScriptPack } from '../platforms/types'
import type { PlatformRegistry } from '../platforms/registry'

/**
 * 实例运行时编排（与用户确认的运行设计一致）：
 *
 * 1. BrowserContext 按需创建：仅登录与运行需要浏览器会话（登录态经 storageState 恢复，见 D17）
 * 2. 登录时浏览器访问登录页执行登录；登录成功后网页导航到直播间，最多只保留一个网页
 * 3. 未开播：按实例设置的间隔刷新网页，每次刷新同步头像/登录用户名/开播状态
 * 4. 判定开播：执行实例功能逻辑（消息捕获经事件总线分发；发送类自动化待接入）
 * 5. 收到直播间关闭事件（消息流结束标记）：重新计时，回到按间隔刷新
 * 6. 刷新时发现登录失效（request 数据）：置登录失效，停止自动刷新并释放会话
 * 7. 暂停/停止/错误/登录失效/未登录：停止循环并释放 BrowserContext；无活跃 Context 时 Chromium 一并关闭
 * 8. 恢复运行/重新登录：按需重建 Context 与网页继续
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

  /** 创建实例后的初始化：无需浏览器（Context 按需创建），状态置为未登录 */
  async initialize(instanceId: string): Promise<void> {
    const current = this.instances.get(instanceId)
    if (current?.runStatus === 'initializing') {
      this.instances.setRunStatus(instanceId, 'created')
    }
  }

  /** 进程启动：运行中的实例进直播间循环；其余状态无活跃会话，待命即可 */
  startAll(): void {
    for (const instance of this.instances.list()) {
      if (instance.runStatus === 'initializing') {
        // 上个进程中断在初始化途中
        this.instances.setRunStatus(instance.id, 'created')
      } else if (instance.runStatus === 'running') {
        void this.enterRoom(instance.id)
      }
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
        // 登录成功/恢复：按需取得会话并导航到直播间，按开播状态继续
        void this.enterRoom(instanceId)
        break
      case 'logging_in':
        // 登录流程接管网页（会话由登录服务按需创建），停掉既有循环
        this.stopLoop(instanceId)
        break
      case 'created':
      case 'paused':
      case 'stopped':
      case 'error':
      case 'login_expired':
        // 未登录/暂停/停止/错误/登录失效：停止循环并释放会话（登录态落盘，Chromium 按需关闭）
        this.stopLoop(instanceId)
        void this.browsers.release(instanceId)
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
    let page: Page | undefined
    try {
      page = await this.ensurePage(instanceId)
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
      // 按间隔查开播状态：每次查询后关闭页面，下次刷新再开（省资源）
      await page.close().catch(() => undefined)
      this.scheduleRefresh(instanceId)
    } catch (e) {
      unsubscribe?.()
      this.logs.append(instanceId, `进入直播间失败：${errText(e)}`, 'warn')
      await page?.close().catch(() => undefined)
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
        this.onStreamEnded(instanceId)
      }
    } catch {
      // 页面/会话已死亡（如 Chromium 崩溃）：回到间隔刷新以重建会话；其余失败下轮再查
      if (loop.page.isClosed() || !this.browsers.get(instanceId)) {
        this.logs.append(instanceId, '环境会话已失效，回到间隔刷新重建', 'warn')
        this.onStreamEnded(instanceId)
      }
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

  /** 唯一网页：按需取得实例会话并复用既有页面，不新建第二个 */
  private async ensurePage(instanceId: string): Promise<Page> {
    const context = await this.browsers.acquire(instanceId)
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
    try {
      loop.unsubscribe?.()
    } catch {
      // 页面已关闭时清理监听可能抛错，忽略
    }
    loop.mode = 'idle'
    loop.timer = undefined
    loop.unsubscribe = undefined
    loop.page = undefined
  }
}

function errText(e: unknown): string {
  return publicErrorText(e)
}
