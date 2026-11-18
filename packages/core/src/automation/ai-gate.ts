import type { AppSettings, DouyinPlatformConfig } from '@livebuddy/shared'
import type { LogRecorder } from '../logs/recorder'

/** 依赖 AI 的消息功能（实例配置模块） */
export type AiMessageFeature = 'welcome' | 'like' | 'giftThanks' | 'dialogue'

const FEATURE_LABELS: Record<AiMessageFeature, string> = {
  welcome: '欢迎消息',
  like: '点赞消息',
  giftThanks: '感谢礼物消息',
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
