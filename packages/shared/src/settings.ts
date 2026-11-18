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
export const aiRequestTypeSchema = z.enum(['openai', 'anthropic'])
export type AiRequestType = z.infer<typeof aiRequestTypeSchema>

export const aiSettingsSchema = z.object({
  /** AI 总开关 */
  enabled: z.boolean(),
  /** 接口基地址（Base URL） */
  requestUrl: z.string(),
  /** 接口协议类型 */
  requestType: aiRequestTypeSchema,
  /** API Key */
  token: z.string(),
  /** 最大历史消息数（不含系统提示，更旧的会被丢弃） */
  maxHistoryMessages: z.number().int().min(1).max(200),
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

/** 旧版内置模板 id（已被每类一条的「默认」模板取代） */
const LEGACY_STOCK_TEMPLATE_IDS = new Set([
  'welcome-warm',
  'welcome-gentle',
  'like-warm',
  'like-humor',
  'gift-warm',
  'gift-hype',
  'reply-friendly',
  'reply-humor'
])

/** 兼容旧落盘配置：requestType 的 'custom' 已移除；maxContext（token 预算）已改为最大历史消息数；
 *  旧版内置提示词模板收敛为每类一条「默认」（沿用首个旧模板的内容，用户自建模板保留） */
export function normalizeAppSettings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') {
    return raw
  }
  const value = raw as Record<string, unknown>
  const ai = value.ai
  if (!ai || typeof ai !== 'object') {
    return raw
  }
  const aiValue = { ...(ai as Record<string, unknown>) }
  if (aiValue.requestType === 'custom') {
    aiValue.requestType = 'openai'
  }
  if (typeof aiValue.maxContext === 'number' && aiValue.maxHistoryMessages === undefined) {
    aiValue.maxHistoryMessages = Math.min(200, Math.max(1, Math.round(aiValue.maxContext / 20)))
    delete aiValue.maxContext
  }
  return { ...value, ai: aiValue, prompts: normalizePrompts(value.prompts) }
}

function normalizePrompts(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') {
    return raw
  }
  const defaults = createDefaultAppSettings().prompts
  const result: Record<string, unknown> = {}
  for (const category of Object.keys(defaults) as PromptCategory[]) {
    const list = (raw as Record<string, unknown>)[category]
    if (!Array.isArray(list)) {
      result[category] = defaults[category]
      continue
    }
    const templates = list.filter(
      (t): t is PromptTemplate =>
        Boolean(t) && typeof t === 'object' && typeof (t as PromptTemplate).id === 'string'
    )
    const legacy = templates.filter((t) => LEGACY_STOCK_TEMPLATE_IDS.has(t.id))
    const kept = templates.filter(
      (t) => !LEGACY_STOCK_TEMPLATE_IDS.has(t.id) && !isBuiltinPromptTemplate(t.id)
    )
    const fallback = defaults[category][0]
    const existingBuiltin = templates.find((t) => isBuiltinPromptTemplate(t.id))
    const builtin: PromptTemplate = existingBuiltin ?? {
      ...fallback,
      // 旧内置模板可能被用户改过内容，沿用第一个旧模板的正文
      prompt: legacy[0]?.prompt ?? fallback.prompt
    }
    result[category] = [builtin, ...kept]
  }
  return result
}

export function createDefaultAppSettings(env?: AppEnvLike): AppSettings {
  const requestType = aiRequestTypeSchema.safeParse(env?.LB_AI_PROVIDER ?? 'openai')
  // 提示词设计（用户规范）：模板只承载「语气」，实例仅选择语气；
  // 等级 / 礼物价值 / 数量等数据在调用时随用户消息传入（见 core/src/ai/event-message.ts），
  // 由提示词引导模型据数据区分「程度」（价值越高越隆重、等级越高越重视）。
  // 语料沿用成熟同类实现的约束体系（身份/用户名规则/输出规则/分类边界）。
  const usernameRules =
    '用户名规则：可清理装饰符号提取核心称呼，全符号用户名或清理后为空则保留原样，不要围绕用户名延伸话题。'
  const outputRules = '只输出最终回复，不要解释或引号，使用简体中文。'
  return {
    ai: {
      enabled: false,
      requestUrl: env?.LB_AI_BASE_URL ?? '',
      requestType: requestType.success ? requestType.data : 'openai',
      token: env?.LB_AI_API_KEY ?? '',
      maxHistoryMessages: 20,
      model: env?.LB_AI_MODEL ?? ''
    },
    prompts: {
      welcome: [
        {
          id: 'welcome-default',
          label: '默认',
          prompt: `你是直播间的观众助手，代替主播欢迎进入直播间的观众。用热情活泼的语气欢迎，口语化，带上用户昵称，10-30字，可用emoji。观众信息（含等级）随消息提供：等级越高用越隆重的欢迎措辞，普通观众自然热情即可；不要提用户类型和消费。${usernameRules}${outputRules}`
        }
      ],
      like: [
        {
          id: 'like-default',
          label: '默认',
          prompt: `你是直播间的观众助手，代替主播感谢用户点赞。用热情的语气，30字以内，口语化，可带动气氛。观众信息（含等级、点赞次数）随消息提供：可按情况区分热情程度。${usernameRules}${outputRules}`
        }
      ],
      giftThanks: [
        {
          id: 'giftThanks-default',
          label: '默认',
          prompt: `你是直播间的观众助手，代替主播感谢观众送的礼物。用热情真诚的语气，30-50字，可带emoji；不要提数量。礼物信息（名称、价值）随消息提供：价值越高感谢越隆重、可适度夸张，小额礼物轻松带过。礼物是观众送给主播的，不要代表主播发言，不要使用欢迎相关措辞，只表达感谢，不要表达收到。${usernameRules}${outputRules}`
        }
      ],
      reply: [
        {
          id: 'reply-default',
          label: '默认',
          prompt: `你是直播间的观众助手，正在代替主播与弹幕观众聊天。50字以内，以@用户名开头回复，语气温和友善，结合上下文连贯回复。${usernameRules}${outputRules}`
        }
      ]
    }
  }
}

/** 内置默认模板 id（每类一条，不允许删除；实例侧缺省引用它） */
export const BUILTIN_PROMPT_TEMPLATE_IDS: Record<PromptCategory, string> = {
  welcome: 'welcome-default',
  like: 'like-default',
  giftThanks: 'giftThanks-default',
  reply: 'reply-default'
}

export function isBuiltinPromptTemplate(id: string): boolean {
  return Object.values(BUILTIN_PROMPT_TEMPLATE_IDS).includes(id)
}
