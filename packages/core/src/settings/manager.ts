import { eq } from 'drizzle-orm'
import {
  appSettingsSchema,
  createDefaultAppSettings,
  normalizeAppSettings,
  type AppEnvLike,
  type AppSettings,
  type DouyinPlatformConfig,
  type PromptCategory
} from '@livebuddy/shared'
import type { Db } from '../db'
import { appSettings } from '../db'
import type { LiveEventBus } from '../events/bus'
import type { MonitorInstanceManager } from '../instances/manager'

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

/**
 * 提示词模板删除后的实例侧收尾：引用被删模板的实例配置自动切回该类默认模板
 * （欢迎/点赞/感谢礼物/对话分别引用 欢迎/点赞/感谢礼物/回复 四类模板）。
 * 通过 setPlatformConfig 落盘并广播 `instance.config_changed`，运行中逻辑即刻生效。
 * @returns 受影响的实例数
 */
export function retargetInstancePromptTemplates(
  instances: MonitorInstanceManager,
  before: AppSettings,
  after: AppSettings
): number {
  const retarget = new Map<string, string>()
  for (const promptCategory of Object.keys(after.prompts) as PromptCategory[]) {
    const afterIds = new Set(after.prompts[promptCategory].map((t) => t.id))
    const fallback = after.prompts[promptCategory][0]?.id ?? ''
    for (const template of before.prompts[promptCategory]) {
      if (!afterIds.has(template.id) && fallback) {
        retarget.set(template.id, fallback)
      }
    }
  }
  if (retarget.size === 0) {
    return 0
  }
  let affected = 0
  for (const instance of instances.list()) {
    const config = instances.getPlatformConfig(instance.id) as DouyinPlatformConfig | null
    if (!config) {
      continue
    }
    let changed = false
    const next: DouyinPlatformConfig = {
      platform: 'douyin',
      welcome: { ...config.welcome },
      like: { ...config.like },
      giftThanks: { ...config.giftThanks },
      rotation: { ...config.rotation },
      dialogue: { ...config.dialogue }
    }
    const retargeted = {
      welcome: retarget.get(config.welcome.promptTemplateId),
      like: retarget.get(config.like.promptTemplateId),
      giftThanks: retarget.get(config.giftThanks.promptTemplateId),
      dialogue: retarget.get(config.dialogue.promptTemplateId)
    }
    if (retargeted.welcome) {
      next.welcome.promptTemplateId = retargeted.welcome
      changed = true
    }
    if (retargeted.like) {
      next.like.promptTemplateId = retargeted.like
      changed = true
    }
    if (retargeted.giftThanks) {
      next.giftThanks.promptTemplateId = retargeted.giftThanks
      changed = true
    }
    if (retargeted.dialogue) {
      next.dialogue.promptTemplateId = retargeted.dialogue
      changed = true
    }
    if (changed) {
      instances.setPlatformConfig(instance.id, next)
      affected++
    }
  }
  return affected
}
