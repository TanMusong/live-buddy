import { and, desc, eq } from 'drizzle-orm'
import {
  createId,
  nowIso,
  type InstanceRunStatus,
  type LiveEvent,
  type LiveStatus,
  type LogChannel,
  type LogLevel,
  type LogRecord
} from '@livebuddy/shared'
import type { Db } from '../db'
import { instanceLogs, instances } from '../db'
import type { LiveEventBus } from '../events/bus'

const STATUS_LABELS: Record<string, string> = {
  created: '未登录',
  logging_in: '登录中',
  running: '运行',
  paused: '暂停',
  login_expired: '登录失效',
  error: '错误',
  stopped: '已停止'
}

const LIVE_LABELS: Record<string, string> = {
  live: '直播中',
  offline: '未开播',
  unknown: '开播状态未知'
}

/**
 * 状态变更运行日志文案（用户规范）：部分状态改为固定措辞；
 * null = 不落运行日志（「登录中」「未登录」）；未覆盖状态沿用「状态变更为「…」」。
 */
const STATUS_LOG_OVERRIDES: Partial<Record<InstanceRunStatus, string | null>> = {
  running: '开始运行',
  paused: '暂停运行',
  logging_in: null,
  created: null
}

/** 开播状态变更运行日志文案；未覆盖状态沿用「开播状态变更为「…」」 */
const LIVE_LOG_OVERRIDES: Partial<Record<LiveStatus, string>> = {
  live: '开始直播',
  offline: '已下播'
}

/**
 * 运行日志记录器：把关键生命周期与登录事件落库（instance_logs），
 * 供管理界面「最近运行日志」展示。仅记录节点事件，不写高频流水。
 */
export class LogRecorder {
  constructor(private readonly db: Db) {}

  /** 订阅事件总线，自动记录状态与登录事件 */
  attach(bus: LiveEventBus): void {
    bus.on('*', (event) => this.recordEvent(event))
  }

  append(
    instanceId: string,
    message: string,
    level: LogLevel = 'info',
    channel: LogChannel = 'lifecycle'
  ): void {
    // 实例可能已被删除（日志外键级联），此时忽略
    const exists = this.db.select().from(instances).where(eq(instances.id, instanceId)).get()
    if (!exists) {
      return
    }
    this.db
      .insert(instanceLogs)
      .values({ id: createId(), instanceId, level, channel, message, createdAt: nowIso() })
      .run()
  }

  /** 生命周期运行日志（主页「最近运行日志」；事件通道只进实例详情-事件标签，不在此列） */
  recent(limit = 20): LogRecord[] {
    const rows = this.db
      .select()
      .from(instanceLogs)
      .where(eq(instanceLogs.channel, 'lifecycle'))
      .orderBy(desc(instanceLogs.createdAt))
      .limit(limit)
      .all()
    return rows.map((row) => {
      const instance = this.db
        .select()
        .from(instances)
        .where(eq(instances.id, row.instanceId))
        .get()
      return {
        id: row.id,
        instanceId: row.instanceId,
        instanceName: instance?.name ?? '未知实例',
        level: row.level,
        channel: row.channel,
        message: row.message,
        createdAt: row.createdAt
      }
    })
  }

  /** 单个实例的运行日志（实例设置页-日志/事件标签） */
  recentByInstance(instanceId: string, limit = 50, channel?: LogChannel): LogRecord[] {
    const rows = this.db
      .select()
      .from(instanceLogs)
      .where(
        channel
          ? and(eq(instanceLogs.instanceId, instanceId), eq(instanceLogs.channel, channel))
          : eq(instanceLogs.instanceId, instanceId)
      )
      .orderBy(desc(instanceLogs.createdAt))
      .limit(limit)
      .all()
    const instance = this.db.select().from(instances).where(eq(instances.id, instanceId)).get()
    return rows.map((row) => ({
      id: row.id,
      instanceId: row.instanceId,
      instanceName: instance?.name ?? '未知实例',
      level: row.level,
      channel: row.channel,
      message: row.message,
      createdAt: row.createdAt
    }))
  }

  private recordEvent(event: LiveEvent): void {
    const entry = this.eventToLog(event)
    if (entry) {
      this.append(event.instanceId, entry.message, entry.level)
    }
  }

  private eventToLog(event: LiveEvent): { message: string; level: LogLevel } | null {
    switch (event.kind) {
      case 'instance.status_changed': {
        const runStatus = event.payload.runStatus
        const level: LogLevel =
          runStatus === 'login_expired' || runStatus === 'error' ? 'warn' : 'info'
        const override = STATUS_LOG_OVERRIDES[runStatus]
        if (override === null) {
          return null
        }
        const label = STATUS_LABELS[runStatus] ?? runStatus
        return { message: override ?? `状态变更为「${label}」`, level }
      }
      case 'live.status_changed': {
        const liveStatus = event.payload.liveStatus
        return {
          message:
            LIVE_LOG_OVERRIDES[liveStatus] ??
            `开播状态变更为「${LIVE_LABELS[liveStatus] ?? liveStatus}」`,
          level: 'info'
        }
      }
      case 'login.scanned':
        return { message: '已扫码，等待手机确认', level: 'info' }
      case 'login.succeeded':
        return {
          message: `登录成功${event.payload.username ? `：${event.payload.username}` : ''}`,
          level: 'info'
        }
      case 'login.failed':
        return { message: `登录失败：${event.payload.reason}`, level: 'warn' }
      case 'login.expired':
        return { message: '登录失效，需重新登录', level: 'warn' }
      default:
        return null
    }
  }
}
