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
  | 'follow.received'
  | 'share.received'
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
    /** 来源用户 ID（内部同用户判断用，不对外展示；DOM 通道无；匿名房占位 uid 时为 User#73 脱敏 id 代理键，保证同用户判定按人区分） */
    userId?: string
    /** 所在房间已开启匿名（room_auth.UserCard=false）：发送消息须用脱敏称呼（首字符+***） */
    anonymized?: boolean
    content: string
    level?: number
    /** 等级段（精确等级被隐藏时的区间） */
    levelRange?: [number, number]
    fansLevel?: number
    /** 消息时间（Unix 毫秒，IM 协议时间戳；DOM 通道无）——用于识别进房历史批 */
    sentAt?: number
    /** 消息 @ 了本机登录用户（平台脚本按 uid ID 级比对；对话触发判据） */
    mentionsSelf?: boolean
    /** 发送者是本直播间主播（平台脚本与进房 data.user 的主播 uid 比对；主播指令/主播消息控制用） */
    fromAnchor?: boolean
  }
  /** 观众进入直播间（普通/高等级进场合并为一条，level 供等级判断） */
  'viewer.joined': {
    user: string
    /** 来源用户 ID（内部同用户判断用，不对外展示；DOM 通道无；匿名房占位 uid 时为 User#73 脱敏 id 代理键，保证同用户判定按人区分） */
    userId?: string
    /** 所在房间已开启匿名（room_auth.UserCard=false）：发送消息须用脱敏称呼（首字符+***） */
    anonymized?: boolean
    level?: number
    levelRange?: [number, number]
    fansLevel?: number
    /** 消息时间（Unix 毫秒，IM 协议时间戳；DOM 通道无）——用于识别进房历史批 */
    sentAt?: number
  }
  /** 观众点赞（count 为本次点赞次数） */
  'like.received': {
    user: string
    /** 来源用户 ID（内部同用户判断用，不对外展示；DOM 通道无；匿名房占位 uid 时为 User#73 脱敏 id 代理键，保证同用户判定按人区分） */
    userId?: string
    /** 所在房间已开启匿名（room_auth.UserCard=false）：发送消息须用脱敏称呼（首字符+***） */
    anonymized?: boolean
    count?: number
    level?: number
    levelRange?: [number, number]
    fansLevel?: number
    /** 消息时间（Unix 毫秒，IM 协议时间戳；DOM 通道无）——用于识别进房历史批 */
    sentAt?: number
  }
  /** 观众关注主播（WebcastSocialMessage 模板 key=room_follow_msg，结构标记） */
  'follow.received': {
    user: string
    /** 来源用户 ID（内部同用户判断用，不对外展示；DOM 通道无；匿名房占位 uid 时为 User#73 脱敏 id 代理键，保证同用户判定按人区分） */
    userId?: string
    /** 所在房间已开启匿名（room_auth.UserCard=false）：发送消息须用脱敏称呼（首字符+***） */
    anonymized?: boolean
    level?: number
    levelRange?: [number, number]
    fansLevel?: number
    /** 消息时间（Unix 毫秒，IM 协议时间戳；DOM 通道无）——用于识别进房历史批 */
    sentAt?: number
  }
  /** 观众分享直播（WebcastSocialMessage 模板 key=room_share_msg，结构标记） */
  'share.received': {
    user: string
    /** 来源用户 ID（内部同用户判断用，不对外展示；DOM 通道无；匿名房占位 uid 时为 User#73 脱敏 id 代理键，保证同用户判定按人区分） */
    userId?: string
    /** 所在房间已开启匿名（room_auth.UserCard=false）：发送消息须用脱敏称呼（首字符+***） */
    anonymized?: boolean
    level?: number
    levelRange?: [number, number]
    fansLevel?: number
    /** 消息时间（Unix 毫秒，IM 协议时间戳；DOM 通道无）——用于识别进房历史批 */
    sentAt?: number
  }
  'gift.received': {
    user: string
    /** 来源用户 ID（内部同用户判断用，不对外展示；DOM 通道无；匿名房占位 uid 时为 User#73 脱敏 id 代理键，保证同用户判定按人区分） */
    userId?: string
    /** 所在房间已开启匿名（room_auth.UserCard=false）：发送消息须用脱敏称呼（首字符+***） */
    anonymized?: boolean
    giftName: string
    count: number
    /** 钻石价值（礼物图鉴解析） */
    value?: number
    giftId?: number
    level?: number
    levelRange?: [number, number]
    fansLevel?: number
    /** 消息时间（Unix 毫秒，IM 协议时间戳；DOM 通道无）——用于识别进房历史批 */
    sentAt?: number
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
