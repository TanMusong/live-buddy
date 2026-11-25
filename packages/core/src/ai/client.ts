import type { AiSettings, AppSettings } from '@livebuddy/shared'
import { AppError } from '../errors'

/** 对话上下文：以消息数组（role/content）经 API 传递，不做文本拼接 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface AiChatOptions {
  /** 生成上限（默认 120） */
  maxTokens?: number
  temperature?: number
  /** 延迟预算（默认 8 秒，超时即失败——12 秒级延迟不可接受） */
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 8000

/** 一次请求体的取舍组合（低延迟目标下的可选参数选择） */
interface RequestRecipe {
  /** 思考压制参数（enable_thinking / chat_template_kwargs / anthropic thinking） */
  suppression: boolean
  /** reasoning_effort 取值；null 表示不发送该字段 */
  effort: string | null
  /** temperature（部分推理模型不接受） */
  temperature: boolean
}

/** 首选组合：最强压制 + temperature */
function fullRecipe(): RequestRecipe {
  return { suppression: true, effort: 'minimal', temperature: true }
}

/** 退而求其次：不带任何可选参数 */
function plainRecipe(withTemperature: boolean): RequestRecipe {
  return { suppression: false, effort: null, temperature: withTemperature }
}

/**
 * AI 请求客户端（OpenAI 兼容 / Anthropic）。
 *
 * 设计要点：
 * - **平台无关、通用**：只负责把收到的消息数组原样发给模型，不做历史裁剪等业务策略；
 *   历史裁剪由实例层按实例配置（最大历史消息数）完成后传入（见 `trimChatHistory`）
 * - **上下文走 API 消息数组**：历史轮次以 {role, content} 数组传递，不做提示词文本拼接
 * - **低延迟优先**：目标是把 AI 回复时间压到最短，「关闭思考」只是手段之一——
 *   压制思考（reasoning_effort / enable_thinking / chat_template_kwargs；anthropic: thinking）、
 *   剥离响应 think 标签、限 max_tokens、8 秒硬超时共同兜底。
 *   可选参数各模型/代理支持差异极大（取值集合不同、未知字段直接报 400）：
 *   被 400/422 拒绝时**先按错误信息给出的可用取值修正 reasoning_effort**（如 none，压制力不减），
 *   仍失败才逐档丢弃可选参数——绝不因参数兼容性打死请求，也不轻易放弃延迟目标
 * - **延迟预算**：默认 8 秒硬超时（AbortSignal，每次尝试独立计时）
 */
/** 各端点已验证可用的请求体组合（按 协议|地址|模型 记忆，跨 AiClient 调用共享，避免重复试探） */
const recipeBySignature = new Map<string, RequestRecipe>()

export class AiClient {
  constructor(private readonly getSettings: () => AppSettings) {}

  async chat(messages: ChatMessage[], options: AiChatOptions = {}): Promise<string> {
    const { ai } = this.getSettings()
    if (!ai.enabled || !ai.requestUrl.trim() || !ai.token.trim()) {
      throw new AppError('AI 配置未完成', 400)
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const signature = `${ai.requestType}|${ai.requestUrl.trim()}|${ai.model.trim()}`
    let recipe = recipeBySignature.get(signature) ?? fullRecipe()
    /** 本次调用是否已按错误信息修正过 effort（防循环） */
    let effortCorrected = false

    let response: Response
    for (;;) {
      response = await sendChatRequest(
        ai,
        buildRequestBody(ai, messages, options, recipe),
        timeoutMs
      )
      if (response.ok || (response.status !== 400 && response.status !== 422)) {
        break
      }
      const detail = await response.text().catch(() => '')
      // 参数不兼容时优先保住压制目标：按错误给出的可用取值修正 reasoning_effort（如 none）
      const corrected = recipe.effort ? pickSupportedEffort(detail) : null
      if (corrected && corrected !== recipe.effort && !effortCorrected) {
        effortCorrected = true
        recipe = { ...recipe, effort: corrected }
        continue
      }
      // 仍失败才逐档丢弃可选参数
      if (recipe.suppression) {
        recipe = plainRecipe(true)
        continue
      }
      if (recipe.temperature) {
        recipe = plainRecipe(false)
        continue
      }
      break
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new AppError(`AI 请求失败: ${response.status} ${detail.slice(0, 200)}`, 502)
    }
    recipeBySignature.set(signature, recipe)
    const data = (await response.json()) as unknown
    const content = extractContent(data, ai.requestType)
    if (!content) {
      throw new AppError('AI 返回内容为空', 502)
    }
    return stripThinkTags(content)
  }
}

/**
 * 从错误信息提取 reasoning_effort 的可用取值（形如 "Supported values are: 'none', 'low', ..."），
 * 并从中选开销最低项（none > minimal > low）；解析不到返回 null
 */
function pickSupportedEffort(detail: string): string | null {
  const matched = /supported values? are:?([^]{0,300})/i.exec(detail)
  if (!matched) {
    return null
  }
  const values = [...matched[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
  for (const preferred of ['none', 'minimal', 'low']) {
    const found = values.find((v) => v.toLowerCase() === preferred)
    if (found) {
      return found
    }
  }
  return null
}

function sendChatRequest(
  ai: AiSettings,
  body: Record<string, unknown>,
  timeoutMs: number
): Promise<Response> {
  return fetch(normalizeUrl(ai), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ai.token}`
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  })
}

function normalizeUrl(ai: AiSettings): string {
  const base = ai.requestUrl.trim().replace(/\/+$/, '')
  if (ai.requestType === 'anthropic') {
    if (base.endsWith('/messages')) {
      return base
    }
    return base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`
  }
  if (base.endsWith('/chat/completions')) {
    return base
  }
  return base.endsWith('/v1') ? `${base}/chat/completions` : `${base}/v1/chat/completions`
}

/**
 * 按请求组合构造请求体：核心字段（model/messages/max_tokens）恒在，
 * 可选字段（思考压制 / reasoning_effort / temperature）按 recipe 取舍。
 */
function buildRequestBody(
  ai: AiSettings,
  messages: ChatMessage[],
  options: AiChatOptions,
  recipe: RequestRecipe
): Record<string, unknown> {
  const maxTokens = options.maxTokens ?? 120
  const temperature = options.temperature ?? 0.9

  if (ai.requestType === 'anthropic') {
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n')
    const rest = messages.filter((m) => m.role !== 'system')
    return {
      model: ai.model,
      max_tokens: maxTokens,
      ...(recipe.temperature ? { temperature } : {}),
      ...(system ? { system } : {}),
      messages: rest.map((m) => ({ role: m.role, content: m.content })),
      ...(recipe.suppression ? { thinking: { type: 'disabled' } } : {})
    }
  }

  // OpenAI 兼容：消息数组 + 尽力压制思考（低延迟）
  return {
    model: ai.model,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    max_tokens: maxTokens,
    ...(recipe.temperature ? { temperature } : {}),
    ...(recipe.suppression
      ? {
          ...(recipe.effort ? { reasoning_effort: recipe.effort } : {}),
          enable_thinking: false,
          chat_template_kwargs: { enable_thinking: false }
        }
      : {})
  }
}

function extractContent(data: unknown, requestType: AiSettings['requestType']): string {
  const anyData = data as Record<string, unknown>
  if (requestType === 'anthropic') {
    const content = anyData?.content
    if (Array.isArray(content)) {
      return content
        .map((block) => (block as { text?: string }).text ?? '')
        .join('')
        .trim()
    }
    return ''
  }
  const choices = anyData?.choices as Array<{ message?: { content?: string } }> | undefined
  return choices?.[0]?.message?.content?.trim() ?? ''
}

function stripThinkTags(content: string): string {
  return content
    .replace(/<think>[\s\S]*?<\/think>\s*/gi, '')
    .replace(/^\s*思考[\s\S]*?(?=回答|回复|$)/, '')
    .trim()
}

/**
 * 实例层裁剪对话历史（实例调用 AiClient 前使用，按实例配置的「最大历史消息数」）：
 * 保留全部系统消息与最近 max 条非系统消息。核心 AiClient 本身不做裁剪。
 */
export function trimChatHistory(messages: ChatMessage[], max: number): ChatMessage[] {
  const system = messages.filter((m) => m.role === 'system')
  const rest = messages.filter((m) => m.role !== 'system')
  return [...system, ...rest.slice(-Math.max(1, max))]
}
