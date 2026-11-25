import type { DouyinPlatformConfig, LiveEvent, LiveEventKind } from '@livebuddy/shared'
import type { LiveEventBus } from '../events/bus'
import type { LogRecorder } from './recorder'
import type { RuntimeConfigCache } from '../runtime/config-cache'

/** 捕获事件 → 事件标签文案 */
const EVENT_LABELS: Partial<Record<LiveEventKind, string>> = {
  'viewer.joined': '进入事件',
  'like.received': '点赞事件',
  'follow.received': '关注事件',
  'share.received': '分享事件',
  'gift.received': '礼物事件',
  'chat.message': '对话事件'
}

/** 捕获事件 → 实例配置中的功能模块（仅该功能开启时才记录事件日志） */
const FEATURE_OF: Partial<
  Record<
    LiveEventKind,
    'welcome' | 'like' | 'giftThanks' | 'followThanks' | 'shareThanks' | 'dialogue'
  >
> = {
  'viewer.joined': 'welcome',
  'like.received': 'like',
  'follow.received': 'followThanks',
  'share.received': 'shareThanks',
  'gift.received': 'giftThanks',
  'chat.message': 'dialogue'
}

/**
 * 事件日志器：把「已开启功能」捕获到的直播事件（进入/点赞/礼物/对话）落到
 * 实例日志的 event 通道（界面-事件标签）。
 * 只做记录：不发送消息、不做任何页面操作；功能开关读运行时配置（改配置即生效）。
 */
export class EventLogger {
  constructor(
    private readonly logs: LogRecorder,
    private readonly runtimeConfig: RuntimeConfigCache,
    events: LiveEventBus
  ) {
    events.on('*', (event) => {
      this.record(event)
    })
  }

  private record(event: LiveEvent): void {
    const feature = FEATURE_OF[event.kind]
    const label = EVENT_LABELS[event.kind]
    if (!feature || !label) {
      return
    }
    // 普通消息（未触发功能、未匹配对话规则）不进事件：对话事件仅记 @ 本机的对话命中消息
    if (event.kind === 'chat.message' && !event.payload.mentionsSelf) {
      return
    }
    const config = this.runtimeConfig.getInstanceConfig(
      event.instanceId
    ) as DouyinPlatformConfig | null
    if (!config?.[feature]?.enabled) {
      return
    }
    this.logs.append(event.instanceId, formatEvent(event, label), 'info', 'event')
  }
}

/** 等级展示：精确值优先；隐藏等级时用等级段（如 45-49）；都没有则 — */
function levelPart(value: number | undefined, range?: [number, number]): string {
  if (value !== undefined) {
    return String(value)
  }
  if (range) {
    return `${range[0]}-${range[1]}`
  }
  return '—'
}

function formatEvent(event: LiveEvent, label: string): string {
  switch (event.kind) {
    case 'viewer.joined':
      return `【${label}】用户: ${event.payload.user}, 等级: ${levelPart(event.payload.level, event.payload.levelRange)}, 粉丝团等级: ${levelPart(event.payload.fansLevel)}`
    case 'like.received': {
      const count = event.payload.count !== undefined ? `, 点赞次数: ${event.payload.count}` : ''
      return `【${label}】用户: ${event.payload.user}, 等级: ${levelPart(event.payload.level, event.payload.levelRange)}, 粉丝团等级: ${levelPart(event.payload.fansLevel)}${count}`
    }
    case 'follow.received':
      return `【${label}】用户: ${event.payload.user}, 等级: ${levelPart(event.payload.level, event.payload.levelRange)}, 粉丝团等级: ${levelPart(event.payload.fansLevel)}`
    case 'share.received':
      return `【${label}】用户: ${event.payload.user}, 等级: ${levelPart(event.payload.level, event.payload.levelRange)}, 粉丝团等级: ${levelPart(event.payload.fansLevel)}`
    case 'gift.received': {
      const value = event.payload.value !== undefined ? `, 价值: ${event.payload.value}钻` : ''
      return `【${label}】用户: ${event.payload.user}, 等级: ${levelPart(event.payload.level, event.payload.levelRange)}, 粉丝团等级: ${levelPart(event.payload.fansLevel)}, 礼物: ${event.payload.giftName}, 数量: ${event.payload.count}${value}`
    }
    case 'chat.message':
      return `【${label}】用户: ${event.payload.user}, 等级: ${levelPart(event.payload.level, event.payload.levelRange)}, 粉丝团等级: ${levelPart(event.payload.fansLevel)}, 内容: ${event.payload.content}`
    default:
      return ''
  }
}
