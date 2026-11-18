import { z } from 'zod'

/** 提示词模板（在程序设置中定义，实例侧只允许选择） */
export interface PromptTemplate {
  id: string
  label: string
  prompt: string
}

/** 提示词分类：欢迎 / 感谢点赞 / 感谢礼物 / 回复 */
export type PromptCategory = 'welcome' | 'like' | 'giftThanks' | 'reply'

export const promptTemplateSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  prompt: z.string()
})

export const promptTemplatesSchema = z.object({
  welcome: z.array(promptTemplateSchema),
  like: z.array(promptTemplateSchema),
  giftThanks: z.array(promptTemplateSchema),
  reply: z.array(promptTemplateSchema)
})

export type PromptTemplates = z.infer<typeof promptTemplatesSchema>

/** AI 请求类型（接口协议） */
export const aiRequestTypeSchema = z.enum(['openai', 'anthropic', 'custom'])
export type AiRequestType = z.infer<typeof aiRequestTypeSchema>

export const aiSettingsSchema = z.object({
  /** AI 总开关 */
  enabled: z.boolean(),
  /** AI request url */
  requestUrl: z.string(),
  /** AI request type（接口协议） */
  requestType: aiRequestTypeSchema,
  /** 访问令牌 */
  token: z.string(),
  /** 上下文长度（maxContext） */
  maxContext: z.number().int().min(0),
  /** 模型 */
  model: z.string()
})

export type AiSettings = z.infer<typeof aiSettingsSchema>

/** 程序设置（与平台无关），单行存储 */
export const appSettingsSchema = z.object({
  ai: aiSettingsSchema,
  prompts: promptTemplatesSchema
})

export type AppSettings = z.infer<typeof appSettingsSchema>

export const PROMPT_CATEGORY_LABELS: Record<PromptCategory, string> = {
  welcome: '欢迎提示词',
  like: '感谢点赞提示词',
  giftThanks: '感谢礼物提示词',
  reply: '回复提示词'
}

export interface AppEnvLike {
  LB_AI_PROVIDER?: string
  LB_AI_BASE_URL?: string
  LB_AI_API_KEY?: string
  LB_AI_MODEL?: string
}

/** AI 配置是否完成（平台 AI 开关的可用条件） */
export function isAiConfigured(settings: AppSettings): boolean {
  const { ai } = settings
  return Boolean(ai.enabled && ai.requestUrl.trim() && ai.token.trim() && ai.model.trim())
}

export function createDefaultAppSettings(env?: AppEnvLike): AppSettings {
  const requestType = aiRequestTypeSchema.safeParse(env?.LB_AI_PROVIDER ?? 'openai')
  return {
    ai: {
      enabled: false,
      requestUrl: env?.LB_AI_BASE_URL ?? '',
      requestType: requestType.success ? requestType.data : 'custom',
      token: env?.LB_AI_API_KEY ?? '',
      maxContext: 4096,
      model: env?.LB_AI_MODEL ?? ''
    },
    prompts: {
      welcome: [
        {
          id: 'welcome-warm',
          label: '热情欢迎',
          prompt:
            '你是直播间里热情爽朗的主播，观众进入直播间时用一两句话热情欢迎，带观众昵称，口语化、有活力。'
        },
        {
          id: 'welcome-gentle',
          label: '温柔欢迎',
          prompt: '你是直播间的温柔知性主播，观众进房时用温暖柔和的语气欢迎，像朋友打招呼一样自然。'
        }
      ],
      like: [
        {
          id: 'like-warm',
          label: '热情感谢',
          prompt: '你是直播间里热情的主播，观众点赞时用简短热情的话表示感谢，带动气氛。'
        }
      ],
      giftThanks: [
        {
          id: 'gift-warm',
          label: '热情致谢',
          prompt:
            '你是直播间里热情的主播，收到观众礼物时真诚感谢，可适度夸张地称赞观众，简短口语化。'
        }
      ],
      reply: [
        {
          id: 'reply-chat',
          label: '亲切闲聊',
          prompt: '你是直播间的主播，正在和弹幕观众聊天，回复自然亲切、简短口语化，像朋友对话。'
        },
        {
          id: 'reply-funny',
          label: '幽默接梗',
          prompt: '你是直播间的主播，擅长接梗和幽默回应观众弹幕，语言轻松有趣，简短口语化。'
        }
      ]
    }
  }
}
