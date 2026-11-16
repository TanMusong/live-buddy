import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import Database from 'better-sqlite3'
import path from 'node:path'
import type { AppPaths } from '../paths'
import * as schema from './schema'

export type Db = BetterSQLite3Database<typeof schema>

/**
 * 创建 SQLite 连接并执行迁移。
 * better-sqlite3 为 N-API 预编译产物，Node 与 Electron 通用，无需按 Electron ABI 重编译。
 */
export function createDb(paths: AppPaths): Db {
  const sqlite = new Database(paths.dbFile)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: path.join(__dirname, '..', '..', 'drizzle') })
  return db
}

export * from './schema'
