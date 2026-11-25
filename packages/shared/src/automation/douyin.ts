import { z } from 'zod'
import type { PromptPair } from '../settings'
import { messageGroupSchema, messagePickModeSchema } from './shared'

const messageGroupWithSwitch = messageGroupSchema.extend({
  enabled: z.boolean()
})

const welcomeSchema = messageGroupSchema.extend({
  enabled: z.boolean(),
  /** 等级门槛：仅欢迎达到该等级及以上的用户 */
  minLevel: z.number().int().min(0),
  /**
   * 粉丝忽略等级门槛：勾选后**粉丝等级 ≥ 1 时不判断等级门槛**（不看 minLevel，
   * 粉丝团用户一律欢迎）；未勾选时始终按 minLevel 判断。
   */
  fansIgnoreLevelThreshold: z.boolean()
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
  /** AI 触发时：系统提示词（角色与规则；新建时拷贝自设置默认提示词，修改不回写） */
  systemPrompt: z.string(),
  /** AI 触发时：用户提示词模板（事件与数据，{占位符} + [可选段]） */
  userPrompt: z.string(),
  /** 调用 AI 前按此裁剪对话历史（保留最近 N 条，更旧丢弃；裁剪在实例层完成） */
  maxHistoryMessages: z.number().int().min(1)
})

export const douyinConfigSchema = z
  .object({
    platform: z.literal('douyin'),
    /** 最大消息队列：待发送消息超过该数量时丢弃最早的一条（1-10） */
    maxQueuedMessages: z.number().int().min(1).max(10).default(3),
    welcome: welcomeSchema,
    like: messageGroupWithSwitch,
    giftThanks: messageGroupWithSwitch,
    followThanks: messageGroupWithSwitch,
    shareThanks: messageGroupWithSwitch,
    rotation: rotationSchema,
    dialogue: dialogueSchema
  })
  .superRefine((cfg, ctx) => {
    // 消息模板允许全部删除：为空时触发不发送消息（事件日志照常记录），
    // 因此不校验非空；AI 开启时提示词不能为空（系统提示词与用户提示词均为实例自有）
    const checkPrompt = (
      path: [string, string],
      group: { systemPrompt: string; userPrompt: string },
      aiActive: boolean
    ): void => {
      if (!aiActive) {
        return
      }
      if (!group.systemPrompt.trim()) {
        ctx.addIssue({
          code: 'custom',
          message: '请填写系统提示词',
          path: [...path, 'systemPrompt']
        })
      }
      if (!group.userPrompt.trim()) {
        ctx.addIssue({
          code: 'custom',
          message: '请填写用户提示词',
          path: [...path, 'userPrompt']
        })
      }
    }
    checkPrompt(
      ['welcome', 'systemPrompt'],
      cfg.welcome,
      cfg.welcome.enabled && cfg.welcome.aiEnabled
    )
    checkPrompt(['like', 'systemPrompt'], cfg.like, cfg.like.enabled && cfg.like.aiEnabled)
    checkPrompt(
      ['giftThanks', 'systemPrompt'],
      cfg.giftThanks,
      cfg.giftThanks.enabled && cfg.giftThanks.aiEnabled
    )
    checkPrompt(
      ['followThanks', 'systemPrompt'],
      cfg.followThanks,
      cfg.followThanks.enabled && cfg.followThanks.aiEnabled
    )
    checkPrompt(
      ['shareThanks', 'systemPrompt'],
      cfg.shareThanks,
      cfg.shareThanks.enabled && cfg.shareThanks.aiEnabled
    )
    checkPrompt(
      ['dialogue', 'systemPrompt'],
      cfg.dialogue,
      cfg.dialogue.enabled && cfg.dialogue.trigger === 'ai'
    )
  })

export type DouyinPlatformConfig = z.infer<typeof douyinConfigSchema>

/** 平台配置联合类型（新增平台时扩展） */
export type PlatformConfig = DouyinPlatformConfig

export const platformConfigSchemas: Record<string, z.ZodTypeAny> = {
  douyin: douyinConfigSchema
}

/**
 * 新建实例的默认配置种子（完全拷贝自程序设置：默认消息模板 + 默认提示词）。
 * 代码不为提示词/消息模板造默认内容；容错：提示词缺失用空串、消息模板缺失用空数组。
 */
export interface DouyinConfigSeed {
  defaultTemplates?: {
    welcome: string[]
    like: string[]
    giftThanks: string[]
    followThanks: string[]
    shareThanks: string[]
  }
  prompts?: {
    welcome: PromptPair
    like: PromptPair
    giftThanks: PromptPair
    followThanks: PromptPair
    shareThanks: PromptPair
    reply: PromptPair
  }
}

export function createDefaultDouyinConfig(seed?: DouyinConfigSeed): DouyinPlatformConfig {
  const templates = seed?.defaultTemplates
  const prompts = seed?.prompts
  return {
    platform: 'douyin',
    maxQueuedMessages: 3,
    welcome: {
      enabled: false,
      cooldownSec: 60,
      minLevel: 0,
      fansIgnoreLevelThreshold: false,
      aiEnabled: false,
      templates: [...(templates?.welcome ?? [])],
      pickMode: 'random',
      systemPrompt: prompts?.welcome.systemPrompt ?? '',
      userPrompt: prompts?.welcome.userPrompt ?? ''
    },
    like: {
      enabled: false,
      cooldownSec: 30,
      aiEnabled: false,
      templates: [...(templates?.like ?? [])],
      pickMode: 'random',
      systemPrompt: prompts?.like.systemPrompt ?? '',
      userPrompt: prompts?.like.userPrompt ?? ''
    },
    giftThanks: {
      enabled: false,
      cooldownSec: 30,
      aiEnabled: false,
      templates: [...(templates?.giftThanks ?? [])],
      pickMode: 'random',
      systemPrompt: prompts?.giftThanks.systemPrompt ?? '',
      userPrompt: prompts?.giftThanks.userPrompt ?? ''
    },
    followThanks: {
      enabled: false,
      cooldownSec: 30,
      aiEnabled: false,
      templates: [...(templates?.followThanks ?? [])],
      pickMode: 'random',
      systemPrompt: prompts?.followThanks.systemPrompt ?? '',
      userPrompt: prompts?.followThanks.userPrompt ?? ''
    },
    shareThanks: {
      enabled: false,
      cooldownSec: 30,
      aiEnabled: false,
      templates: [...(templates?.shareThanks ?? [])],
      pickMode: 'random',
      systemPrompt: prompts?.shareThanks.systemPrompt ?? '',
      userPrompt: prompts?.shareThanks.userPrompt ?? ''
    },
    rotation: {
      enabled: false,
      byTime: true,
      byMessageCount: false,
      intervalSec: 300,
      messageCount: 10,
      templates: [],
      pickMode: 'sequential'
    },
    dialogue: {
      enabled: false,
      trigger: 'ai',
      systemPrompt: prompts?.reply.systemPrompt ?? '',
      userPrompt: prompts?.reply.userPrompt ?? '',
      maxHistoryMessages: 200
    }
  }
}

export function createDefaultPlatformConfig(
  platform: string,
  seed?: DouyinConfigSeed
): PlatformConfig | null {
  if (platform === 'douyin') {
    return createDefaultDouyinConfig(seed)
  }
  return null
}
