import {
  createDefaultPlatformConfig,
  createId,
  nowIso,
  type DouyinConfigSeed,
  type InstanceRunStatus,
  type LiveStatus,
  type MonitorInstance,
  type PlatformConfig
} from '@livebuddy/shared'
import { eq } from 'drizzle-orm'
import type { Db } from '../db'
import { instances } from '../db'
import { AppError } from '../errors'
import type { LiveEventBus } from '../events/bus'

export interface CreateInstanceInput {
  name: string
  platform: string
  /** 直播间房间号（调用方先经 parseRoomId 归一化） */
  roomId: string
  /** 直播间自动刷新间隔（秒），默认 30 */
  refreshIntervalSec?: number
  accountLabel?: string
}

const DEFAULT_REFRESH_INTERVAL_SEC = 30

const RUN_STATUS_TRANSITIONS: Record<InstanceRunStatus, InstanceRunStatus[]> = {
  // 初始化中（浏览器启动）：成功后进入未登录；失败进错误
  initializing: ['created', 'error', 'stopped'],
  // 创建完成（未登录）→ 启动登录流程
  created: ['logging_in', 'stopped', 'error'],
  // 登录中：扫码成功进入运行；扫码失败退回未登录；用户可直接停止
  logging_in: ['running', 'created', 'stopped'],
  // 运行中：可暂停；刷新时检测到登录失效；出错；停止；注销登录回未登录
  running: ['paused', 'login_expired', 'error', 'stopped', 'created'],
  // 暂停/停止（用户语义上一致，显示与恢复逻辑相同）：恢复运行；同样可能检测到登录失效；可注销登录
  paused: ['running', 'login_expired', 'error', 'stopped', 'created'],
  // 登录失效：自动刷新已暂停，只能重新登录或停止
  login_expired: ['logging_in', 'stopped'],
  error: ['logging_in', 'running', 'stopped', 'created'],
  // 与暂停同语义：允许恢复到运行；可注销登录
  stopped: ['running', 'login_expired', 'error', 'created']
}

/**
 * 监控实例生命周期管理：创建 / 删除 / 暂停 / 恢复 / 登录状态流转 / 平台配置存取。
 * 只管理实例自身状态，不负责直播间网页处理（由平台脚本包承担）。
 *
 * 暂停语义（由运行时编排执行，此处只做状态记录）：暂停整个实例——
 * 释放页面会话并停止定时刷新（开播中功能随之停止），不按开播状态区分。
 */
export class MonitorInstanceManager {
  constructor(
    private readonly db: Db,
    private readonly events: LiveEventBus
  ) {}

  list(): MonitorInstance[] {
    return this.db.select().from(instances).all().map(toModel)
  }

  get(id: string): MonitorInstance | undefined {
    const row = this.db.select().from(instances).where(eq(instances.id, id)).get()
    return row ? toModel(row) : undefined
  }

  create(input: CreateInstanceInput, seed?: DouyinConfigSeed): MonitorInstance {
    const now = nowIso()
    // 新建实例拷贝设置中的默认消息模板与默认提示词（实例内修改不回写设置）
    const defaultConfig = createDefaultPlatformConfig(input.platform, seed)
    const record = {
      id: createId(),
      name: input.name,
      platform: input.platform,
      roomId: input.roomId,
      roomTitle: '',
      refreshIntervalSec: input.refreshIntervalSec ?? DEFAULT_REFRESH_INTERVAL_SEC,
      accountLabel: input.accountLabel ?? '',
      loginUsername: '',
      platformConfig: defaultConfig ? JSON.stringify(defaultConfig) : null,
      runStatus: 'initializing' as const,
      liveStatus: 'unknown' as const,
      pausedBy: null,
      createdAt: now,
      updatedAt: now
    }
    this.db.insert(instances).values(record).run()
    return toModel(record)
  }

  remove(id: string): void {
    this.db.delete(instances).where(eq(instances.id, id)).run()
  }

  /** 实例运行状态流转（含合法迁移校验），并广播事件；opts.pausedBy 标记主播指令暂停 */
  setRunStatus(
    id: string,
    runStatus: InstanceRunStatus,
    opts?: { pausedBy?: 'host' }
  ): MonitorInstance {
    const current = this.require(id)
    const allowed = RUN_STATUS_TRANSITIONS[current.runStatus]
    if (!allowed.includes(runStatus)) {
      throw new AppError(`非法状态迁移: ${current.runStatus} -> ${runStatus}`, 409)
    }
    const updated = this.applyPatch(id, {
      runStatus,
      pausedBy: runStatus === 'paused' ? (opts?.pausedBy ?? null) : null
    })
    this.events.emit({
      kind: 'instance.status_changed',
      instanceId: id,
      timestamp: Date.now(),
      payload: { runStatus }
    })
    return updated
  }

  /** 直播间开播状态（与实例运行状态无关） */
  setLiveStatus(id: string, liveStatus: LiveStatus): MonitorInstance {
    const updated = this.applyPatch(id, { liveStatus })
    this.events.emit({
      kind: 'live.status_changed',
      instanceId: id,
      timestamp: Date.now(),
      payload: { liveStatus }
    })
    return updated
  }

  /** 登录成功后记录平台用户名 */
  setLoginUsername(id: string, loginUsername: string): MonitorInstance {
    return this.applyPatch(id, { loginUsername })
  }

  /** 更新实例基础设置（名称、刷新间隔等）；持久化一律以实例 id 为准，名称仅作展示 */
  updateBasics(id: string, patch: { name?: string; refreshIntervalSec?: number }): MonitorInstance {
    return this.applyPatch(id, patch)
  }

  /** 记录观测到的直播间名称（不发事件；随下次状态广播/页面刷新对前端可见） */
  setRoomTitle(id: string, roomTitle: string): void {
    this.applyPatch(id, { roomTitle })
  }

  /** 读取实例的平台配置（结构随平台而异；未保存时返回平台默认配置） */
  getPlatformConfig(id: string): PlatformConfig | null {
    const row = this.db.select().from(instances).where(eq(instances.id, id)).get()
    if (!row) {
      throw new AppError(`实例不存在: ${id}`, 404)
    }
    if (row.platformConfig) {
      try {
        return JSON.parse(row.platformConfig) as PlatformConfig
      } catch {
        // 落盘内容损坏时回退默认配置
      }
    }
    return createDefaultPlatformConfig(row.platform)
  }

  /** 保存实例的平台配置（调用方负责用平台 Zod schema 校验）；变更同步广播给执行过程 */
  setPlatformConfig(id: string, config: PlatformConfig): void {
    this.require(id)
    this.db
      .update(instances)
      .set({ platformConfig: JSON.stringify(config), updatedAt: nowIso() })
      .where(eq(instances.id, id))
      .run()
    this.events.emit({
      kind: 'instance.config_changed',
      instanceId: id,
      timestamp: Date.now(),
      payload: {}
    })
  }

  /** 刷新直播间时检测到登录失效：转状态并暂停自动刷新 */
  markLoginExpired(id: string): MonitorInstance {
    const updated = this.setRunStatus(id, 'login_expired')
    this.events.emit({
      kind: 'login.expired',
      instanceId: id,
      timestamp: Date.now(),
      payload: {}
    })
    return updated
  }

  private require(id: string): MonitorInstance {
    const found = this.get(id)
    if (!found) {
      throw new AppError(`实例不存在: ${id}`, 404)
    }
    return found
  }

  private applyPatch(
    id: string,
    patch: Partial<
      Pick<
        MonitorInstance,
        | 'name'
        | 'roomTitle'
        | 'runStatus'
        | 'liveStatus'
        | 'loginUsername'
        | 'refreshIntervalSec'
        | 'pausedBy'
      >
    >
  ): MonitorInstance {
    this.db
      .update(instances)
      .set({ ...patch, updatedAt: nowIso() })
      .where(eq(instances.id, id))
      .run()
    return this.require(id)
  }
}

type InstanceRow = typeof instances.$inferSelect

function toModel(row: InstanceRow): MonitorInstance {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    roomId: row.roomId,
    roomTitle: row.roomTitle,
    refreshIntervalSec: row.refreshIntervalSec,
    accountLabel: row.accountLabel,
    loginUsername: row.loginUsername,
    runStatus: row.runStatus,
    liveStatus: row.liveStatus,
    pausedBy: row.pausedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}
