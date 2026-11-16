import fs from 'node:fs'
import path from 'node:path'

/** 运行期各类持久化目录的统一解析 */
export interface AppPaths {
  dataDir: string
  profilesDir: string
  dbFile: string
  logsDir: string
}

export function resolveAppPaths(dataDir: string): AppPaths {
  const abs = path.resolve(dataDir)
  return {
    dataDir: abs,
    profilesDir: path.join(abs, 'profiles'),
    dbFile: path.join(abs, 'livebuddy.db'),
    logsDir: path.join(abs, 'logs')
  }
}

export function ensureAppPaths(paths: AppPaths): void {
  fs.mkdirSync(paths.dataDir, { recursive: true })
  fs.mkdirSync(paths.profilesDir, { recursive: true })
  fs.mkdirSync(paths.logsDir, { recursive: true })
}
