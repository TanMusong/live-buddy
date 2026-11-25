import type { AppSettings, DouyinPlatformConfig } from '@livebuddy/shared'
import type { LiveEventBus } from '../events/bus'
import type { MonitorInstanceManager } from '../instances/manager'
import type { LogRecorder } from '../logs/recorder'

/** 依赖 AI 的消息功能（实例配置模块） */
export type AiMessageFeature =
  'welcome' | 'like' | 'giftThanks' | 'followThanks' | 'shareThanks' | 'dialogue'

const FEATURE_LABELS: Record<AiMessageFeature, string> = {
  welcome: '欢迎消息',
  like: '点赞消息',
  giftThanks: '感谢礼物消息',
  followThanks: '感谢关注消息',
  shareThanks: '感谢分享消息',
  dialogue: '对话'
}

/**
 * 该消息功能是否因全局 AI 关闭而【暂停】。
 * 暂停不修改实例配置（功能开关保持原样），只在请求 AI 前拦截本次发送；
 * 重新开启 AI 后自动恢复，无需改任何配置。
 */
export function isAiMessagePaused(
  app: AppSettings,
  config: DouyinPlatformConfig,
  feature: AiMessageFeature
): boolean {
  if (app.ai.enabled) {
    return false
  }
  if (feature === 'dialogue') {
    return config.dialogue.enabled && config.dialogue.trigger === 'ai'
  }
  return config[feature].enabled && config[feature].aiEnabled
}

/**
 * 请求 AI 前的放行检查（配套「设置关闭 AI → 实例 AI 功能暂停」逻辑）：
 * 命中暂停时输出警告日志并中断本次消息发送；未命中返回放行。
 * @returns true 继续发送；false 本次发送已中断
 */
export function guardAiMessage(params: {
  logs: LogRecorder
  instanceId: string
  app: AppSettings
  config: DouyinPlatformConfig
  feature: AiMessageFeature
}): boolean {
  const { logs, instanceId, app, config, feature } = params
  if (!isAiMessagePaused(app, config, feature)) {
    return true
  }
  logs.append(
    instanceId,
    `AI 已关闭，「${FEATURE_LABELS[feature]}」暂停发送（本次消息已跳过）`,
    'warn'
  )
  return false
}

/**
 * 全局 AI 开关的对话策略（用户规范）：设置里关掉 AI 时，各实例「已开启且为 AI 回复」的
 * 对话设置自动关闭——对话开关依赖全局 AI 配置，不允许悬空开启（不像消息组那样只是暂停）。
 * 订阅 settings.changed 并立即扫一遍（幂等）；改实例配置即生效（D14），界面重新进入该页即见。
 */
export function enforceAiDialoguePolicy(params: {
  events: LiveEventBus
  instances: MonitorInstanceManager
  logs: LogRecorder
  getAppSettings: () => AppSettings
}): void {
  const { events, instances, logs, getAppSettings } = params
  const sweep = (): void => {
    if (getAppSettings().ai.enabled) {
      return
    }
    for (const instance of instances.list()) {
      const config = instances.getPlatformConfig(instance.id)
      if (config?.dialogue.enabled && config.dialogue.trigger === 'ai') {
        instances.setPlatformConfig(instance.id, {
          ...config,
          dialogue: { ...config.dialogue, enabled: false }
        })
        logs.append(instance.id, '全局 AI 已关闭，对话已自动关闭', 'warn')
      }
    }
  }
  sweep()
  events.on('settings.changed', sweep)
}
