import { z } from 'zod'
import { messageGroupSchema, messagePickModeSchema } from './shared'

/** 性格预设：下拉框选项，prompt 为默认提示词（可在界面上修改） */
export interface PersonalityPreset {
  id: string
  label: string
  prompt: string
}

export const DOUYIN_PERSONALITY_PRESETS: PersonalityPreset[] = [
  {
    id: 'warm-host',
    label: '热情主播',
    prompt:
      '你是直播间里热情爽朗的主播，说话带感叹号和语气词，主动夸赞观众，永远元气满满，回复简短口语化。'
  },
  {
    id: 'cool-sister',
    label: '高冷御姐',
    prompt: '你是直播间的高冷御姐，话少而精，语气淡然带一点慵懒，偶尔冒出一句反差的关心。'
  },
  {
    id: 'funny-guy',
    label: '搞笑担当',
    prompt: '你是直播间的搞笑担当，擅长接梗和自嘲，语言幽默夸张，让观众忍不住笑出声。'
  },
  {
    id: 'gentle-guide',
    label: '温柔知性',
    prompt: '你是直播间的温柔知性主播，语气温柔体贴，善解人意，像朋友一样和观众聊天。'
  },
  {
    id: 'energetic-girl',
    label: '元气少女',
    prompt: '你是直播间的元气少女，声音软萌可爱，充满好奇心，喜欢用可爱的语气词和颜文字。'
  }
]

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
    if (value.byTime && value.templates.length === 0 && value.enabled) {
      ctx.addIssue({ code: 'custom', message: '至少需要一条消息模板', path: ['templates'] })
    }
  })

const dialogueSchema = z.object({
  enabled: z.boolean(),
  /** 对话触发方式 */
  trigger: z.enum(['ai', 'webhook'])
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
    checkTemplates(['welcome', 'templates'], cfg.welcome)
    checkTemplates(['like', 'templates'], cfg.like)
    checkTemplates(['giftThanks', 'templates'], cfg.giftThanks)
  })

export type DouyinPlatformConfig = z.infer<typeof douyinConfigSchema>

/** 平台配置联合类型（新增平台时扩展） */
export type PlatformConfig = DouyinPlatformConfig

export const platformConfigSchemas: Record<string, z.ZodTypeAny> = {
  douyin: douyinConfigSchema
}

export function createDefaultDouyinConfig(): DouyinPlatformConfig {
  const preset = DOUYIN_PERSONALITY_PRESETS[0]
  return {
    platform: 'douyin',
    welcome: {
      enabled: false,
      cooldownSec: 60,
      minLevel: 0,
      aiEnabled: false,
      templates: ['欢迎 {user} 来到直播间，点点关注不迷路～'],
      pickMode: 'random',
      personality: preset.id,
      prompt: preset.prompt
    },
    like: {
      enabled: false,
      cooldownSec: 30,
      aiEnabled: false,
      templates: ['感谢 {user} 的点赞！'],
      pickMode: 'random',
      personality: preset.id,
      prompt: preset.prompt
    },
    giftThanks: {
      enabled: false,
      cooldownSec: 30,
      aiEnabled: false,
      templates: ['谢谢 {user} 送的礼物，老板大气！'],
      pickMode: 'random',
      personality: preset.id,
      prompt: preset.prompt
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
      trigger: 'ai'
    }
  }
}

export function createDefaultPlatformConfig(platform: string): PlatformConfig | null {
  if (platform === 'douyin') {
    return createDefaultDouyinConfig()
  }
  return null
}
