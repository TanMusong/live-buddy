import type { InstanceRunStatus, LiveStatus } from './instance'

/**
 * 统一事件系统的事件类型。
 * 平台脚本只负责把页面上的动静翻译成这些事件，不直接调用自动化逻辑。
 * 登录类事件（二维码、扫码结果）经 WebSocket 同步给前端展示。
 */
export type LiveEventKind =
  | 'instance.status_changed'
  | 'live.status_changed'
  | 'login.qr_ready'
  | 'login.qr_refreshed'
  | 'login.scanned'
  | 'login.succeeded'
  | 'login.failed'
  | 'login.expired'
  | 'chat.message'
  | 'viewer.joined'
  | 'gift.received'
  | 'automation.executed'
  | 'error'

export interface LiveEventPayloadMap {
  'instance.status_changed': { runStatus: InstanceRunStatus }
  'live.status_changed': { liveStatus: LiveStatus }
  /** 二维码就绪/已刷新：image 为可展示给用户的图片（Data URL 或链接） */
  'login.qr_ready': { image: string }
  'login.qr_refreshed': { image: string }
  /** 已扫码，等待手机上确认 */
  'login.scanned': Record<string, never>
  'login.succeeded': { username: string }
  'login.failed': { reason: string }
  'login.expired': Record<string, never>
  'chat.message': { user: string; content: string }
  'viewer.joined': { user: string }
  'gift.received': { user: string; giftName: string; count: number }
  'automation.executed': { handler: string; action: string }
  error: { message: string }
}

export interface LiveEventBase<K extends LiveEventKind> {
  kind: K
  instanceId: string
  /** Unix 毫秒时间戳 */
  timestamp: number
  payload: LiveEventPayloadMap[K]
}

/** 统一事件（可判别联合：按 kind 收窄可得到对应 payload 类型） */
export type LiveEvent = { [K in LiveEventKind]: LiveEventBase<K> }[LiveEventKind]

export type LiveEventHandler = (event: LiveEvent) => void
