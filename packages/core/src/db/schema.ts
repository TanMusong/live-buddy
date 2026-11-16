import { sqliteTable, integer, text } from 'drizzle-orm/sqlite-core'
import type { InstanceRunStatus, LiveStatus, LogLevel } from '@livebuddy/shared'

/**
 * 监控实例表。
 * runStatus 与 liveStatus 分开存储：前者是实例生命周期，后者是直播间开播状态。
 */
export const instances = sqliteTable('instances', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  platform: text('platform').notNull(),
  roomUrl: text('room_url').notNull(),
  /** 直播间自动刷新间隔（秒） */
  refreshIntervalSec: integer('refresh_interval_sec').notNull().default(30),
  accountLabel: text('account_label').notNull().default(''),
  /** 登录成功后从平台获取的用户名 */
  loginUsername: text('login_username').notNull().default(''),
  autoReplyEnabled: integer('auto_reply_enabled', { mode: 'boolean' }).notNull().default(false),
  runStatus: text('run_status').$type<InstanceRunStatus>().notNull().default('created'),
  liveStatus: text('live_status').$type<LiveStatus>().notNull().default('unknown'),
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
  message: text('message').notNull(),
  createdAt: text('created_at').notNull()
})

/** 迁移记录由 drizzle-kit 管理，这里不额外建表 */
export const schema = { instances, instanceLogs }
