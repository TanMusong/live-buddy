import type { Page } from 'playwright'
import type { InstanceRunStatus } from '@livebuddy/shared'
import type { AvatarService } from '../avatars/service'
import type { LiveEventBus } from '../events/bus'
import type { BrowserInstanceManager } from '../browser/manager'
import { AppError } from '../errors'
import type { MonitorInstanceManager } from '../instances/manager'
import type { PlatformScriptPack, LoginCheckResult } from '../platforms/types'
import type { PlatformRegistry } from '../platforms/registry'
import type { InstanceScriptRuntime } from '../scripts/runtime'
import { startLoginFlow, type LoginFlowSession } from './flow'

export interface LoginServiceDeps {
  instances: MonitorInstanceManager
  platforms: PlatformRegistry
  browsers: BrowserInstanceManager
  scripts: InstanceScriptRuntime
  events: LiveEventBus
  /** 主播头像缓存（登录入口即直播间页，登录完成前即可同步） */
  avatars: AvatarService
}

interface LoginSession {
  flow: LoginFlowSession
  page: Page
}

/**
 * 登录编排服务：为实例启动无头浏览器登录会话，驱动平台 login 脚本，
 * 事件（二维码/扫码结果）经事件总线同步前端；结果回写实例状态。
 */
export class LoginService {
  private sessions = new Map<string, LoginSession>()
  private epochs = new Map<string, number>()
  /** 主播头像同步任务（导航前启动；取消登录收尾时等它落定再处置页面） */
  private readonly avatarTasks = new Map<string, Promise<void>>()

  constructor(private readonly deps: LoginServiceDeps) {}

  async startLogin(instanceId: string, options: { waitTimeoutMs?: number } = {}): Promise<void> {
    const instance = this.deps.instances.get(instanceId)
    if (!instance) {
      throw new AppError(`实例不存在: ${instanceId}`, 404)
    }
    const pack = this.deps.platforms.get(instance.platform)
    this.deps.scripts.bind(instanceId, pack)

    // 重复发起登录：取消旧会话（静音事件、结束等待），以代次守卫旧回调
    this.sessions.get(instanceId)?.flow.stop()
    const epoch = (this.epochs.get(instanceId) ?? 0) + 1
    this.epochs.set(instanceId, epoch)

    // 未登录阶段屏蔽直播流请求：直播间页拉流多而重，拖慢渲染会导致登录弹层超时
    this.deps.browsers.setStreamBlocked(instanceId, true)
    const context = await this.deps.browsers.acquire(instanceId)
    const pages = context.pages()
    const page = pages[0] ?? (await context.newPage())
    // 先挂观测再导航：进房响应在页面加载期就会到达，晚挂会错过（与 openRoom 同理）；
    // 头像轮询与登录同步执行、互不阻塞
    pack.hook.observeRoomFacts(page)
    const avatarTask = this.syncAnchorAvatar(instanceId, pack, page)
    this.avatarTasks.set(instanceId, avatarTask)
    void avatarTask.finally(() => {
      this.avatarTasks.delete(instanceId)
    })

    if (this.deps.instances.get(instanceId)?.runStatus !== 'logging_in') {
      // 初始化完成即登录：先把「初始化中」落到未登录（合法迁移），再进登录中
      if (this.deps.instances.get(instanceId)?.runStatus === 'initializing') {
        this.deps.instances.setRunStatus(instanceId, 'created')
      }
      this.deps.instances.setRunStatus(instanceId, 'logging_in')
    }

    const flow = startLoginFlow({
      instanceId,
      page,
      script: pack.login,
      events: this.deps.events,
      // 登录入口即直播间页：登录完成前即可观测到主播头像（无需等登录结束）
      entryUrl: pack.roomUrl(instance.roomId),
      waitTimeoutMs: options.waitTimeoutMs
    })
    this.sessions.set(instanceId, { flow, page })

    void flow.result
      .then((result) => {
        // 会话被更新的登录取代时，旧回调不写状态
        if (this.epochs.get(instanceId) !== epoch) {
          return
        }
        const current = this.deps.instances.get(instanceId)
        if (!current) {
          return
        }
        try {
          if (result.ok) {
            // 登录态落盘（storageState），会话按需重建时恢复；登录完成放行直播流
            this.deps.browsers.setStreamBlocked(instanceId, false)
            void this.deps.browsers.saveState(instanceId).catch(() => undefined)
            if (result.username) {
              this.deps.instances.setLoginUsername(instanceId, result.username)
            }
            this.deps.instances.setRunStatus(instanceId, 'running')
          } else if (current.runStatus === 'logging_in') {
            // 扫码失败/超时退回未登录，可重试
            this.deps.instances.setRunStatus(instanceId, 'created')
          }
        } catch {
          // 实例可能已被删除或状态已被外部流转
        }
      })
      .finally(() => {
        if (this.epochs.get(instanceId) === epoch) {
          this.sessions.delete(instanceId)
        }
      })
  }

  /** 停止登录轮询（不关闭浏览器会话） */
  stopLogin(instanceId: string): void {
    const session = this.sessions.get(instanceId)
    if (session) {
      session.flow.stop()
      this.sessions.delete(instanceId)
    }
  }

  /**
   * 主播头像：与登录同步执行、互不阻塞——进房响应稍后到达，长轮询读取并缓存
   * （登录完成前即可用；轮询只读 pageFacts，不干扰登录点击与扫码）。
   * 返回的任务在头像缓存完成或放弃后落定，供取消登录收尾等待。
   */
  private syncAnchorAvatar(
    instanceId: string,
    pack: PlatformScriptPack,
    page: Page
  ): Promise<void> {
    return new Promise((resolve) => {
      let tries = 0
      const timer = setInterval(() => {
        tries += 1
        const url = pack.hook.pageFacts(page).anchorAvatarUrl
        if (url) {
          clearInterval(timer)
          void this.deps.avatars
            .cacheFromUrl(instanceId, url)
            .catch(() => undefined)
            .finally(resolve)
        } else if (tries >= 60 || page.isClosed()) {
          clearInterval(timer)
          resolve()
        }
      }, 1000)
      timer.unref?.()
    })
  }

  /** 等头像同步落定（已缓存/放弃即返回）；超时兜底不阻塞收尾 */
  private async waitForAvatar(instanceId: string, timeoutMs: number): Promise<void> {
    const task = this.avatarTasks.get(instanceId)
    if (!task) {
      return
    }
    await Promise.race([
      task,
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs)
        timer.unref?.()
      })
    ])
  }

  /**
   * 注销登录：清登录态（storageState 文件与 Context 均不保留）并回到未登录。
   * 顺序：先关会话删登录态，再改状态——runner 随后的释放因无 Context 而跳过落盘。
   */
  async logout(instanceId: string): Promise<void> {
    const instance = this.deps.instances.get(instanceId)
    if (!instance) {
      throw new AppError(`实例不存在: ${instanceId}`, 404)
    }
    const LOGOUTABLE: readonly InstanceRunStatus[] = [
      'logging_in',
      'running',
      'paused',
      'stopped',
      'error'
    ]
    if (!LOGOUTABLE.includes(instance.runStatus)) {
      throw new AppError('当前状态不可注销登录', 409)
    }
    this.stopLogin(instanceId)
    await this.deps.browsers.logout(instanceId)
    // 回到未登录：直播流重新屏蔽（下次登录同样在登录前屏蔽）
    this.deps.browsers.setStreamBlocked(instanceId, true)
    this.deps.instances.setLoginUsername(instanceId, '')
    this.deps.instances.setRunStatus(instanceId, 'created')
  }

  /**
   * 取消登录（关闭登录弹窗）：停止二维码流程并落定实例状态，避免卡在登录中。
   * - 未展示过二维码（qrShown=false）：不可能已扫码——直接关闭页面回未登录，不做导航判定；
   * - 已展示二维码：导航站点判定登录状态兜底（扫码可能已在手机完成），落到运行或未登录。
   */
  async cancelLogin(instanceId: string, options: { qrShown: boolean }): Promise<LoginCheckResult> {
    const instance = this.deps.instances.get(instanceId)
    if (!instance) {
      throw new AppError(`实例不存在: ${instanceId}`, 404)
    }
    if (instance.runStatus !== 'logging_in') {
      throw new AppError('当前不在登录中', 409)
    }
    const session = this.sessions.get(instanceId)
    // 代次 +1：作废 startLogin 的结果回调，避免与本次兜底判定竞态改状态
    this.epochs.set(instanceId, (this.epochs.get(instanceId) ?? 0) + 1)
    this.stopLogin(instanceId)
    const page = session?.page
    if (!options.qrShown) {
      // 未展示二维码即关闭：不可能已扫码，回未登录；
      // 但要等头像拿到再关页面（进房响应/头像下载没完成就关会导致头像丢失），超时兜底
      await this.waitForAvatar(instanceId, 15000)
      if (page && !page.isClosed()) {
        await page.close().catch(() => undefined)
      }
      this.deps.instances.setRunStatus(instanceId, 'created')
      return { loggedIn: false }
    }
    // 已展示二维码：头像通常已就绪（任务已落定则零等待），短宽限后立刻导航判定登录状态
    await this.waitForAvatar(instanceId, 5000)
    let target = page
    if (!target || target.isClosed()) {
      const context = await this.deps.browsers.acquire(instanceId)
      target = context.pages()[0] ?? (await context.newPage())
    }
    const pack = this.deps.platforms.get(instance.platform)
    const result = await pack.login.checkLoginStatus(target)
    if (result.loggedIn) {
      // 扫码其实已完成：按登录成功收尾（落盘登录态并进入运行）
      this.deps.browsers.setStreamBlocked(instanceId, false)
      await this.deps.browsers.saveState(instanceId).catch(() => undefined)
      if (result.username) {
        this.deps.instances.setLoginUsername(instanceId, result.username)
      }
      this.deps.instances.setRunStatus(instanceId, 'running')
    } else {
      this.deps.instances.setRunStatus(instanceId, 'created')
    }
    return result
  }

  /** 实例级收尾：停止登录、释放浏览器会话、解绑脚本 */
  async disposeInstance(instanceId: string): Promise<void> {
    this.stopLogin(instanceId)
    await this.deps.browsers.release(instanceId)
    this.deps.scripts.unbind(instanceId)
  }

  async disposeAll(): Promise<void> {
    for (const instanceId of [...this.sessions.keys()]) {
      this.stopLogin(instanceId)
    }
  }
}
