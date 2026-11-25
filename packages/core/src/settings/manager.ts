import { eq } from 'drizzle-orm'
import {
  appSettingsSchema,
  createDefaultAppSettings,
  normalizeAppSettings,
  type AppEnvLike,
  type AppSettings
} from '@livebuddy/shared'
import type { Db } from '../db'
import { appSettings } from '../db'
import type { LiveEventBus } from '../events/bus'

const SINGLETON_ID = 'singleton'

/**
 * 程序设置管理（与平台无关）：AI 配置 + 提示词模板库。
 * 单行 JSON 存储；未保存过或内容损坏时回退默认值（默认值可从环境变量带入 AI 字段）。
 * 保存后广播 `settings.changed`，同步到执行过程（RuntimeConfigCache）。
 */
export class SettingsManager {
  constructor(
    private readonly db: Db,
    private readonly events: LiveEventBus
  ) {}

  load(env?: AppEnvLike): AppSettings {
    const row = this.db.select().from(appSettings).where(eq(appSettings.id, SINGLETON_ID)).get()
    if (row) {
      try {
        const parsed = appSettingsSchema.safeParse(normalizeAppSettings(JSON.parse(row.value)))
        if (parsed.success) {
          return parsed.data
        }
      } catch {
        // 落盘内容损坏时回退默认配置
      }
    }
    return createDefaultAppSettings(env)
  }

  save(settings: AppSettings): void {
    const value = JSON.stringify(settings)
    this.db
      .insert(appSettings)
      .values({ id: SINGLETON_ID, value })
      .onConflictDoUpdate({ target: appSettings.id, set: { value } })
      .run()
    this.events.emit({
      kind: 'settings.changed',
      instanceId: '',
      timestamp: Date.now(),
      payload: {}
    })
  }
}
