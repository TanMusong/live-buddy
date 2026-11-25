import type { AiClient } from '../ai/client'
import type { BrowserInstanceManager } from '../browser/manager'
import { AppError, publicErrorText } from '../errors'
import type { LiveEventBus } from '../events/bus'
import type { MonitorInstanceManager } from '../instances/manager'
import type { LogRecorder } from '../logs/recorder'
import type { PlatformRegistry } from '../platforms/registry'
import type { RuntimeConfigCache } from '../runtime/config-cache'
import { createStandardHandlers } from './handlers'
import { AutomationRegistry } from './registry'

export interface AutomationServiceDeps {
  events: LiveEventBus
  instances: MonitorInstanceManager
  browsers: BrowserInstanceManager
  /** 平台脚本注册表（发送脚本按实例平台取，与 runner 同源） */
  platforms: PlatformRegistry
  runtimeConfig: RuntimeConfigCache
  ai: AiClient
  logs: LogRecorder
}

/**
 * 自动化服务：事件总线 → 处理器注册表分发；处理器产出的消息经实例会话发送。
 * 另提供手动发送入口（主动消息/测试通道），与功能消息走同一条发送队列。
 */
export class AutomationService {
  private readonly registry = new AutomationRegistry()

  constructor(private readonly deps: AutomationServiceDeps) {
    for (const handler of createStandardHandlers({
      ...deps,
      send: (id, content) => this.sendChat(id, content)
    })) {
      this.registry.register(handler)
    }
    deps.events.on('*', (event) => {
      void this.registry.dispatch(event).catch((e: unknown) => {
        deps.logs.append(event.instanceId, `自动化处理失败：${publicErrorText(e)}`, 'warn')
      })
    })
  }

  /**
   * 手动发送弹幕（主动消息 / 测试通道）：仅开播中的运行实例。
   * 与功能消息同一条发送队列（串行、节流、超限丢最旧）。
   */
  async sendChat(instanceId: string, content: string): Promise<void> {
    const text = content.trim()
    if (!text) {
      throw new AppError('发送内容为空', 400)
    }
    const instance = this.deps.instances.get(instanceId)
    if (!instance) {
      throw new AppError(`实例不存在: ${instanceId}`, 404)
    }
    if (instance.runStatus !== 'running' || instance.liveStatus !== 'live') {
      throw new AppError('仅开播中的运行实例可发送弹幕', 409)
    }
    const pack = this.deps.platforms.get(instance.platform)
    const page = this.deps.browsers.get(instanceId)?.pages()[0]
    if (!pack || !page) {
      throw new AppError('实例直播间会话未就绪', 409)
    }
    const maxQueuedMessages =
      this.deps.runtimeConfig.getInstanceConfig(instanceId)?.maxQueuedMessages
    await pack.reply.sendChat(page, text, { maxQueuedMessages })
  }
}
