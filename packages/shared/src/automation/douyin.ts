import { z } from 'zod'
import { messageGroupSchema, messagePickModeSchema } from './shared'

const messageGroupWithSwitch = messageGroupSchema.extend({
  enabled: z.boolean()
})

const welcomeSchema = messageGroupSchema.extend({
  enabled: z.boolean(),
  /** 等级门槛：仅欢迎达到该等级及以上的用户 */
  minLevel: z.number().int().min(0)
})

const rotationSchema = z
  .object({
    enabled: z.boolean(),
    /** 触发条件：按时间（作为轮播的最少间隔时间） */
    byTime: z.boolean(),
    /** 触发条件：按用户消息数（至少 n 条用户消息后触发） */
    byMessageCount: z.boolean(),
    /** 最少间隔时间（秒） */
    intervalSec: z.number().int().min(1),
    /** 最少用户消息数（条） */
    messageCount: z.number().int().min(1),
    templates: z.array(z.string()),
    pickMode: messagePickModeSchema
  })
  .superRefine((value, ctx) => {
    if (!value.byTime && !value.byMessageCount) {
      ctx.addIssue({ code: 'custom', message: '间隔选项至少启用一项', path: ['byTime'] })
    }
    if (value.enabled && value.templates.length === 0) {
      ctx.addIssue({ code: 'custom', message: '至少需要一条消息模板', path: ['templates'] })
    }
  })

const dialogueSchema = z.object({
  enabled: z.boolean(),
  /** 对话触发方式 */
  trigger: z.enum(['ai', 'webhook']),
  /** AI 触发时：所选回复提示词模板 id（模板在程序设置中定义） */
  promptTemplateId: z.string()
})

export const douyinConfigSchema = z
  .object({
    platform: z.literal('douyin'),
    welcome: welcomeSchema,
    like: messageGroupWithSwitch,
    giftThanks: messageGroupWithSwitch,
    rotation: rotationSchema,
    dialogue: dialogueSchema
  })
  .superRefine((cfg, ctx) => {
    // AI 关闭时消息模板不能为空（仅在模块启用时要求）
    const checkTemplates = (
      path: [string, string],
      group: { enabled: boolean; aiEnabled: boolean; templates: string[] }
    ): void => {
      if (group.enabled && !group.aiEnabled && group.templates.length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'AI 关闭时至少需要一条消息模板',
          path: [...path, 'templates']
        })
      }
    }
    // AI 开启时必须选择提示词模板（只选不编辑）
    const checkPrompt = (
      path: [string, string],
      group: { enabled: boolean; aiEnabled: boolean; promptTemplateId: string }
    ): void => {
      if (group.enabled && group.aiEnabled && !group.promptTemplateId) {
        ctx.addIssue({
          code: 'custom',
          message: '请选择提示词模板',
          path: [...path, 'promptTemplateId']
        })
      }
    }
    checkTemplates(['welcome', 'templates'], cfg.welcome)
    checkTemplates(['like', 'templates'], cfg.like)
    checkTemplates(['giftThanks', 'templates'], cfg.giftThanks)
    checkPrompt(['welcome', 'promptTemplateId'], cfg.welcome)
    checkPrompt(['like', 'promptTemplateId'], cfg.like)
    checkPrompt(['giftThanks', 'promptTemplateId'], cfg.giftThanks)
    if (cfg.dialogue.enabled && cfg.dialogue.trigger === 'ai' && !cfg.dialogue.promptTemplateId) {
      ctx.addIssue({
        code: 'custom',
        message: '请选择提示词模板',
        path: ['dialogue', 'promptTemplateId']
      })
    }
  })

export type DouyinPlatformConfig = z.infer<typeof douyinConfigSchema>

/** 平台配置联合类型（新增平台时扩展） */
export type PlatformConfig = DouyinPlatformConfig

export const platformConfigSchemas: Record<string, z.ZodTypeAny> = {
  douyin: douyinConfigSchema
}

export function createDefaultDouyinConfig(): DouyinPlatformConfig {
  return {
    platform: 'douyin',
    welcome: {
      enabled: false,
      cooldownSec: 60,
      minLevel: 0,
      aiEnabled: false,
      templates: ['欢迎 {user} 来到直播间，点点关注不迷路～'],
      pickMode: 'random',
      promptTemplateId: ''
    },
    like: {
      enabled: false,
      cooldownSec: 30,
      aiEnabled: false,
      templates: ['感谢 {user} 的点赞！'],
      pickMode: 'random',
      promptTemplateId: ''
    },
    giftThanks: {
      enabled: false,
      cooldownSec: 30,
      aiEnabled: false,
      templates: ['谢谢 {user} 送的礼物，老板大气！'],
      pickMode: 'random',
      promptTemplateId: ''
    },
    rotation: {
      enabled: false,
      byTime: true,
      byMessageCount: false,
      intervalSec: 300,
      messageCount: 10,
      templates: ['欢迎来到直播间，喜欢主播点点关注～'],
      pickMode: 'sequential'
    },
    dialogue: {
      enabled: false,
      trigger: 'ai',
      promptTemplateId: ''
    }
  }
}

export function createDefaultPlatformConfig(platform: string): PlatformConfig | null {
  if (platform === 'douyin') {
    return createDefaultDouyinConfig()
  }
  return null
}
