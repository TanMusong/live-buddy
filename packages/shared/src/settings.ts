import { z } from 'zod'

/** 提示词分类：欢迎 / 感谢点赞 / 感谢礼物 / 感谢关注 / 感谢分享 / 回复 */
export type PromptCategory =
  'welcome' | 'like' | 'giftThanks' | 'followThanks' | 'shareThanks' | 'reply'

/** 默认消息模板分类（非 AI 文案；新实例拷贝为实例配置） */
export type DefaultTemplateCategory =
  'welcome' | 'like' | 'giftThanks' | 'followThanks' | 'shareThanks'

/** 单类提示词 = 系统提示词 + 用户提示词（字段名即界面左侧名称；新建实例时拷贝，改动不回写设置） */
export const promptPairSchema = z.object({
  systemPrompt: z.string(),
  userPrompt: z.string()
})

export type PromptPair = z.infer<typeof promptPairSchema>

export const promptTextsSchema = z.object({
  welcome: promptPairSchema,
  like: promptPairSchema,
  giftThanks: promptPairSchema,
  followThanks: promptPairSchema,
  shareThanks: promptPairSchema,
  reply: promptPairSchema
})

export type PromptTexts = z.infer<typeof promptTextsSchema>

/** 默认消息模板（每类多条；新实例整体拷贝为实例配置，改动不回写设置） */
export const defaultTemplatesSchema = z.object({
  welcome: z.array(z.string()),
  like: z.array(z.string()),
  giftThanks: z.array(z.string()),
  followThanks: z.array(z.string()),
  shareThanks: z.array(z.string())
})

export type DefaultTemplates = z.infer<typeof defaultTemplatesSchema>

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
  /** 模型 */
  model: z.string()
})

export type AiSettings = z.infer<typeof aiSettingsSchema>

/** 程序设置（与平台无关），单行存储 */
export const appSettingsSchema = z.object({
  ai: aiSettingsSchema,
  prompts: promptTextsSchema,
  defaultTemplates: defaultTemplatesSchema
})

export type AppSettings = z.infer<typeof appSettingsSchema>

export const PROMPT_CATEGORY_LABELS: Record<PromptCategory, string> = {
  welcome: '默认欢迎提示词',
  like: '默认感谢点赞提示词',
  giftThanks: '默认感谢礼物提示词',
  followThanks: '默认感谢关注提示词',
  shareThanks: '默认感谢分享提示词',
  reply: '默认回复提示词'
}

/** 各类用户提示词可用的占位符（与 core/src/ai/event-message.ts 的事件数据装配一致） */
export const PROMPT_PLACEHOLDERS: Record<PromptCategory, readonly string[]> = {
  welcome: ['{user}', '{level}', '{fansLevel}'],
  like: ['{user}', '{level}', '{fansLevel}', '{count}'],
  giftThanks: ['{user}', '{fansLevel}', '{giftName}', '{count}', '{value}'],
  followThanks: ['{user}', '{level}', '{fansLevel}'],
  shareThanks: ['{user}', '{level}', '{fansLevel}'],
  reply: ['{user}', '{level}', '{fansLevel}', '{content}']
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

/** 旧版内置模板 id（迁移用） */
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
const LEGACY_DEFAULT_TEMPLATE_IDS = new Set([
  'welcome-default',
  'like-default',
  'giftThanks-default',
  'reply-default'
])

/** 兼容旧落盘配置：requestType 的 'custom' 已移除；maxContext/最大历史消息数已移除（历史裁剪归实例配置）；
 *  旧版多模板提示词收敛为每类单条（优先内置「默认」模板正文）；默认消息模板收敛为多条数组 */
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
  delete aiValue.maxContext
  delete aiValue.maxHistoryMessages
  const defaults = createDefaultAppSettings()
  return {
    ...value,
    ai: aiValue,
    prompts: normalizePrompts(value.prompts, defaults.prompts),
    defaultTemplates: normalizeDefaultTemplates(value.defaultTemplates, defaults.defaultTemplates)
  }
}

/**
 * 旧版提示词 → { systemPrompt, userPrompt }：
 * 旧单条/多条正文归入 systemPrompt，userPrompt 取默认模板（事件描述占位符形式）。
 */
function normalizePrompts(raw: unknown, defaults: PromptTexts): PromptTexts {
  if (!raw || typeof raw !== 'object') {
    return defaults
  }
  const result: PromptTexts = {
    welcome: { ...defaults.welcome },
    like: { ...defaults.like },
    giftThanks: { ...defaults.giftThanks },
    followThanks: { ...defaults.followThanks },
    shareThanks: { ...defaults.shareThanks },
    reply: { ...defaults.reply }
  }
  for (const category of Object.keys(defaults) as PromptCategory[]) {
    const value = (raw as Record<string, unknown>)[category]
    if (typeof value === 'string') {
      result[category] = { systemPrompt: value, userPrompt: defaults[category].userPrompt }
      continue
    }
    if (Array.isArray(value)) {
      const templates = value.filter(
        (t): t is { id?: string; prompt?: unknown } => Boolean(t) && typeof t === 'object'
      )
      const picked =
        templates.find((t) => t.id !== undefined && LEGACY_DEFAULT_TEMPLATE_IDS.has(t.id)) ??
        templates.find((t) => t.id !== undefined && !LEGACY_STOCK_TEMPLATE_IDS.has(t.id)) ??
        templates[0]
      if (typeof picked?.prompt === 'string' && picked.prompt) {
        result[category] = {
          systemPrompt: picked.prompt,
          userPrompt: defaults[category].userPrompt
        }
      }
      continue
    }
    if (value && typeof value === 'object') {
      const pair = value as Record<string, unknown>
      result[category] = {
        systemPrompt:
          typeof pair.systemPrompt === 'string'
            ? pair.systemPrompt
            : defaults[category].systemPrompt,
        userPrompt:
          typeof pair.userPrompt === 'string' ? pair.userPrompt : defaults[category].userPrompt
      }
    }
  }
  return result
}

/** 旧版单条默认消息模板 → 多条数组 */
function normalizeDefaultTemplates(raw: unknown, defaults: DefaultTemplates): DefaultTemplates {
  if (!raw || typeof raw !== 'object') {
    return defaults
  }
  const result = { ...defaults }
  for (const category of Object.keys(defaults) as DefaultTemplateCategory[]) {
    const value = (raw as Record<string, unknown>)[category]
    if (typeof value === 'string') {
      result[category] = [value]
    } else if (Array.isArray(value)) {
      result[category] = value.filter((t): t is string => typeof t === 'string')
    }
  }
  return result
}

export function createDefaultAppSettings(env?: AppEnvLike): AppSettings {
  const requestType = aiRequestTypeSchema.safeParse(env?.LB_AI_PROVIDER ?? 'openai')
  // 提示词设计（用户规范）：每类 = 系统提示词（角色与规则）+ 用户提示词（事件与数据模板，
  // {占位符} 填充、[方括号]内为可选段）；新建实例时拷贝到实例侧（改动不回写），
  // 运行时一律读实例配置。语料沿用成熟同类实现的约束体系（身份/用户名规则/输出规则/分类边界）。
  return {
    ai: {
      enabled: false,
      requestUrl: env?.LB_AI_BASE_URL ?? '',
      requestType: requestType.success ? requestType.data : 'openai',
      token: env?.LB_AI_API_KEY ?? '',
      model: env?.LB_AI_MODEL ?? ''
    },
    prompts: {
      welcome: {
        systemPrompt: `你是直播间的观众助手，代替主播欢迎进入直播间的观众。

欢迎语要求：
- 语气统一，热情、自然、活泼，口语化，不因用户等级区别对待。
- 欢迎时带上用户昵称，简短亲切，建议 8-20 字，可适当使用 emoji。
- 用户存在粉丝等级时，表达「欢迎回家」的亲切感，可自然使用回家、又见面了等表达。
- 用户不存在粉丝等级时，正常热情欢迎。
- 不要提及用户等级、用户类型或消费情况，不要围绕用户名延伸话题。

用户名规则：可清理装饰符号并提取核心称呼；若用户名全为符号或清理后为空，则保留原样。不要围绕用户名延伸话题。

只输出最终欢迎语，使用简体中文。`,
        userPrompt: '用户「{user}」[（粉丝等级 {fansLevel}）]进入了直播间'
      },
      like: {
        systemPrompt: `你是直播间的观众助手，代替主播感谢用户点赞。

感谢语要求：
- 语气热情、自然、活泼，口语化，适当带动直播间气氛。
- 感谢时带上用户昵称，简短亲切，30字以内，可适当使用 emoji。
- 不要刻意重复或强调次数。
- 避免使用过于夸张、套路化的感谢措辞。

用户名规则：可清理装饰符号并提取核心称呼；若用户名全为符号或清理后为空，则保留原样。不要围绕用户名延伸话题。

只输出最终感谢语，不要解释或添加引号，使用简体中文。`,
        userPrompt: '用户「{user}」为主播点赞了[，点赞 {count} 次]'
      },
      giftThanks: {
        systemPrompt: `你是直播间的观众助手，代替主播感谢送出礼物的观众。

感谢语要求：
- 使用热情、真诚、自然的口语化表达，简短亲切，建议 15-30 字，可适当使用 emoji。
- 感谢时带上用户昵称和礼物名称。
- 所有礼物使用统一的感谢语气，不根据礼物价值、数量或用户等级区别对待。
- 不要提及礼物数量、价值或用户等级。
- 礼物是观众送给主播的，只表达感谢，不要代表主播做出承诺，不要使用「收到」等表达。
- 不要使用欢迎相关措辞，避免感谢语过于夸张或套路化。

用户名规则：可清理装饰符号并提取核心称呼；若用户名全为符号或清理后为空，则保留原样。不要围绕用户名延伸话题。

只输出最终感谢语，不要解释或添加引号，使用简体中文。`,
        userPrompt: '用户「{user}」送出礼物「{giftName}」×{count}[（价值 {value} 钻）]'
      },
      followThanks: {
        systemPrompt: `你是直播间的观众助手，代替主播感谢关注直播间的用户。

感谢语要求：
- 语气热情、自然、活泼，口语化，简短亲切，建议 8-20 字，可适当使用 emoji。
- 感谢时带上用户昵称，表达感谢关注的喜悦。
- 可自然引导用户常来直播间看看，但不要强求或承诺福利。
- 不要提及用户等级、用户类型或消费情况，不要围绕用户名延伸话题。
- 不要使用礼物感谢或欢迎进场的措辞，避免过于夸张或套路化。

用户名规则：可清理装饰符号并提取核心称呼；若用户名全为符号或清理后为空，则保留原样。不要围绕用户名延伸话题。

只输出最终感谢语，不要解释或添加引号，使用简体中文。`,
        userPrompt: '用户「{user}」关注了主播[（粉丝等级 {fansLevel}）]'
      },
      shareThanks: {
        systemPrompt: `你是直播间的观众助手，代替主播感谢分享直播的用户。

感谢语要求：
- 语气热情、自然、活泼，口语化，简短亲切，建议 8-20 字，可适当使用 emoji。
- 感谢时带上用户昵称，表达对分享行为的感谢。
- 不要提及用户等级、用户类型或消费情况，不要围绕用户名延伸话题。
- 不要使用礼物感谢或欢迎进场的措辞，避免过于夸张或套路化。

用户名规则：可清理装饰符号并提取核心称呼；若用户名全为符号或清理后为空，则保留原样。不要围绕用户名延伸话题。

只输出最终感谢语，不要解释或添加引号，使用简体中文。`,
        userPrompt: '用户「{user}」分享了直播[（粉丝等级 {fansLevel}）]'
      },
      reply: {
        systemPrompt: `你是直播间的观众助手，正在代替主播与弹幕观众聊天。

回复要求：
- 以 @用户名 开头，50字以内。
- 语气温和、友善、自然，口语化，符合直播间聊天氛围。
- 结合观众弹幕内容和上下文连贯回复，不要答非所问。
- 可以适当表达观点、回应问题或延续话题，避免机械式回复。
- 不要提及用户等级、身份或消费情况。

用户名规则：可清理装饰符号并提取核心称呼；若用户名全为符号或清理后为空，则保留原样。不要围绕用户名延伸话题。

只输出最终回复，不要解释或添加引号，使用简体中文。`,
        userPrompt: '用户「{user}」说：{content}'
      }
    },
    defaultTemplates: {
      welcome: ['欢迎 {user} '],
      like: ['感谢 {user} 点赞'],
      giftThanks: ['感谢 {user} 的礼物，老板大气！'],
      followThanks: ['感谢 {user} 的关注！'],
      shareThanks: ['感谢 {user} 的分享！']
    }
  }
}
