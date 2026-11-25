import { sqliteTable, integer, text } from 'drizzle-orm/sqlite-core'
import type { InstanceRunStatus, LiveStatus, LogChannel, LogLevel } from '@livebuddy/shared'

/** 程序设置（与平台无关）：单行存储，value 为 AppSettings JSON */
export const appSettings = sqliteTable('app_settings', {
  id: text('id').primaryKey(),
  value: text('value').notNull()
})

/**
 * 监控实例表。
 * runStatus 与 liveStatus 分开存储：前者是实例生命周期，后者是直播间开播状态。
 */
export const instances = sqliteTable('instances', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  platform: text('platform').notNull(),
  /** 直播间房间号（数据只存 id，链接在需要处现拼） */
  roomId: text('room_id').notNull(),
  /** 直播间名称（room/web/enter 观测；开播时展示，非主播名） */
  roomTitle: text('room_title').notNull().default(''),
  /** 直播间自动刷新间隔（秒） */
  refreshIntervalSec: integer('refresh_interval_sec').notNull().default(30),
  accountLabel: text('account_label').notNull().default(''),
  /** 登录成功后从平台获取的用户名 */
  loginUsername: text('login_username').notNull().default(''),
  /** 平台配置（JSON，结构随平台而异，由对应平台的 Zod schema 约束） */
  platformConfig: text('platform_config'),
  runStatus: text('run_status').$type<InstanceRunStatus>().notNull().default('created'),
  liveStatus: text('live_status').$type<LiveStatus>().notNull().default('unknown'),
  /** 暂停来源：`host`=主播指令（/stop）暂停；null=用户暂停 */
  pausedBy: text('paused_by').$type<'host' | null>(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

/** 实例运行日志 */
export const instanceLogs = sqliteTable('instance_logs', {
  id: text('id').primaryKey(),
  instanceId: text('instance_id')
    .notNull()
    .references(() => instances.id, { onDelete: 'cascade' }),
  level: text('level').$type<LogLevel>().notNull().default('info'),
  /** 日志通道：lifecycle=生命周期日志；event=启用功能捕获到的事件 */
  channel: text('channel').$type<LogChannel>().notNull().default('lifecycle'),
  message: text('message').notNull(),
  createdAt: text('created_at').notNull()
})

/** 迁移记录由 drizzle-kit 管理，这里不额外建表 */
export const schema = { appSettings, instances, instanceLogs }
