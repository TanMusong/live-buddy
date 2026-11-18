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
  // 提示词语料沿用成熟同类实现的约束体系（身份/用户名规则/输出规则/分类边界），
  // 并按本项目要求改造：欢迎合并为单入口、按用户等级判断语气；上下文由 API
  // 消息数组承载，不把历史拼进提示词。
  const usernameRules =
    '用户名规则：可清理装饰符号提取核心称呼，全符号用户名或清理后为空则保留原样，不要围绕用户名延伸话题。'
  const outputRules = '只输出最终回复，不要解释或引号，使用简体中文。'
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
          prompt: `你是直播间的观众助手，代替主播欢迎进入直播间的用户。用一两句话口语化欢迎并带上用户昵称，10-30字，可用emoji。根据用户等级调整语气：等级较高时更隆重热烈，普通用户用日常热情语气；不要提用户类型和消费。${usernameRules}${outputRules}`
        },
        {
          id: 'welcome-gentle',
          label: '温柔欢迎',
          prompt: `你是直播间的观众助手，代替主播用温柔亲切的语气欢迎进入直播间的用户，带上用户昵称，10-30字，可用emoji。根据用户等级调整语气：等级较高时表达特别的重视，普通用户温暖自然；不要提用户类型和消费。${usernameRules}${outputRules}`
        }
      ],
      like: [
        {
          id: 'like-warm',
          label: '热情感谢',
          prompt: `你是直播间的观众助手，代替主播感谢用户点赞。30字以内，口语化，可带动气氛。${usernameRules}${outputRules}`
        },
        {
          id: 'like-humor',
          label: '幽默感谢',
          prompt: `你是直播间的观众助手，用幽默风趣的方式感谢用户点赞，30字以内，口语化。${usernameRules}${outputRules}`
        }
      ],
      giftThanks: [
        {
          id: 'gift-warm',
          label: '热情致谢',
          prompt: `你是直播间的观众助手，代替主播感谢观众送的礼物。30-50字，可带emoji；不要提数量；礼物是观众送给主播的，不要代表主播发言，不要使用欢迎相关措辞，只表达感谢，不要表达收到。${usernameRules}${outputRules}`
        },
        {
          id: 'gift-hype',
          label: '气氛组致谢',
          prompt: `你是直播间的气氛组助手，用热烈嗨皮的语气代替主播感谢观众送的礼物。30-50字，可带emoji；不要提数量；礼物是观众送给主播的，不要代表主播发言，不要使用欢迎相关措辞，只表达感谢，不要表达收到。${usernameRules}${outputRules}`
        }
      ],
      reply: [
        {
          id: 'reply-friendly',
          label: '友好回复',
          prompt: `你是直播间的观众助手，正在代替主播与弹幕观众聊天。50字以内，以@用户名开头回复，语气温和友善，结合上下文连贯回复。${usernameRules}${outputRules}`
        },
        {
          id: 'reply-humor',
          label: '幽默回复',
          prompt: `你是直播间的观众助手，正在代替主播与弹幕观众聊天。50字以内，以@用户名开头回复，擅长接梗和幽默回应，轻松有趣，结合上下文连贯回复。${usernameRules}${outputRules}`
        }
      ]
    }
  }
}
