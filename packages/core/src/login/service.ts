import type { Page } from 'playwright'
import type { LiveEventBus } from '../events/bus'
import type { BrowserInstanceManager } from '../browser/manager'
import { AppError } from '../errors'
import type { MonitorInstanceManager } from '../instances/manager'
import type { PlatformRegistry } from '../platforms/registry'
import type { InstanceScriptRuntime } from '../scripts/runtime'
import { startLoginFlow, type LoginFlowSession } from './flow'

export interface LoginServiceDeps {
  instances: MonitorInstanceManager
  platforms: PlatformRegistry
  browsers: BrowserInstanceManager
  scripts: InstanceScriptRuntime
  events: LiveEventBus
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

    const context = await this.deps.browsers.start({ instanceId, headless: true })
    const pages = context.pages()
    const page = pages[0] ?? (await context.newPage())

    if (instance.runStatus !== 'logging_in') {
      this.deps.instances.setRunStatus(instanceId, 'logging_in')
    }

    const flow = startLoginFlow({
      instanceId,
      page,
      script: pack.login,
      events: this.deps.events,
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

  /** 实例级收尾：停止登录、关闭浏览器会话、解绑脚本 */
  async disposeInstance(instanceId: string): Promise<void> {
    this.stopLogin(instanceId)
    await this.deps.browsers.stop(instanceId)
    this.deps.scripts.unbind(instanceId)
  }

  async disposeAll(): Promise<void> {
    for (const instanceId of [...this.sessions.keys()]) {
      this.stopLogin(instanceId)
    }
  }
}
