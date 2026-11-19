import type { InstanceRunStatus, LiveStatus } from './instance'

/**
 * 统一事件系统的事件类型。
 * 平台脚本只负责把页面上的动静翻译成这些事件，不直接调用自动化逻辑。
 * 登录类事件（二维码、扫码结果）经 WebSocket 同步给前端展示。
 */
export type LiveEventKind =
  | 'instance.status_changed'
  | 'instance.config_changed'
  | 'settings.changed'
  | 'live.status_changed'
  | 'login.qr_ready'
  | 'login.qr_refreshed'
  | 'login.scanned'
  | 'login.succeeded'
  | 'login.failed'
  | 'login.expired'
  | 'chat.message'
  | 'viewer.joined'
  | 'like.received'
  | 'gift.received'
  | 'automation.executed'
  | 'error'

export interface LiveEventPayloadMap {
  'instance.status_changed': { runStatus: InstanceRunStatus }
  'instance.config_changed': Record<string, never>
  'settings.changed': Record<string, never>
  'live.status_changed': { liveStatus: LiveStatus }
  /** 二维码就绪/已刷新：image 为可展示给用户的图片（Data URL 或链接） */
  'login.qr_ready': { image: string }
  'login.qr_refreshed': { image: string }
  /** 已扫码，等待手机上确认 */
  'login.scanned': Record<string, never>
  'login.succeeded': { username: string }
  'login.failed': { reason: string }
  'login.expired': Record<string, never>
  /** 与弹幕聊天消息 */
  'chat.message': {
    user: string
    content: string
    level?: number
    /** 等级段（精确等级被隐藏时的区间） */
    levelRange?: [number, number]
    fansLevel?: number
  }
  /** 观众进入直播间（普通/高等级进场合并为一条，level 供等级判断） */
  'viewer.joined': {
    user: string
    level?: number
    levelRange?: [number, number]
    fansLevel?: number
  }
  /** 观众点赞（count 为本次点赞次数） */
  'like.received': {
    user: string
    count?: number
    level?: number
    levelRange?: [number, number]
    fansLevel?: number
  }
  'gift.received': {
    user: string
    giftName: string
    count: number
    /** 钻石价值（礼物图鉴解析） */
    value?: number
    giftId?: number
    level?: number
    levelRange?: [number, number]
    fansLevel?: number
  }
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
