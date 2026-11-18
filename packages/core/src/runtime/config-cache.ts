import type { AppEnvLike, AppSettings, PlatformConfig } from '@livebuddy/shared'
import { isAiConfigured } from '@livebuddy/shared'
import type { MonitorInstanceManager } from '../instances/manager'
import type { LiveEventBus } from '../events/bus'
import type { SettingsManager } from '../settings/manager'

/**
 * 运行时配置同步（「配置修改 → Buddy 执行过程」的同步逻辑）：
 *
 * - 配置保存处广播 `instance.config_changed` / `settings.changed` 事件；
 * - 本缓存订阅事件并读穿到存储，执行过程（登录会话、未来的自动化处理器）
 *   一律通过本缓存读取**最新**配置，避免执行中读到陈旧值；
 * - 事件同时经 WebSocket 推送前端，形成「界面改配置 → 运行时即时生效」的闭环。
 */
export class RuntimeConfigCache {
  private readonly instanceConfigs = new Map<string, PlatformConfig | null>()
  private appSettings: AppSettings

  constructor(
    private readonly instances: MonitorInstanceManager,
    settings: SettingsManager,
    events: LiveEventBus,
    env?: AppEnvLike
  ) {
    this.appSettings = settings.load(env)
    events.on('settings.changed', () => {
      this.appSettings = settings.load(env)
    })
    events.on('instance.config_changed', (event) => {
      this.instanceConfigs.set(event.instanceId, this.instances.getPlatformConfig(event.instanceId))
    })
    events.on('instance.status_changed', (event) => {
      if (event.kind === 'instance.status_changed' && event.payload.runStatus === 'stopped') {
        this.instanceConfigs.delete(event.instanceId)
      }
    })
  }

  getInstanceConfig(instanceId: string): PlatformConfig | null {
    if (!this.instanceConfigs.has(instanceId)) {
      this.instanceConfigs.set(instanceId, this.instances.getPlatformConfig(instanceId))
    }
    return this.instanceConfigs.get(instanceId) ?? null
  }

  getAppSettings(): AppSettings {
    return this.appSettings
  }

  /** AI 是否配置完成（自动化层开启 AI 开关的前置条件） */
  isAiReady(): boolean {
    return isAiConfigured(this.appSettings)
  }

  dropInstance(instanceId: string): void {
    this.instanceConfigs.delete(instanceId)
  }
}
