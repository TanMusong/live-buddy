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

/**
 * AI 请求客户端（OpenAI 兼容 / Anthropic）。
 *
 * 设计要点：
 * - **上下文走 API 消息数组**：历史轮次以 {role, content} 数组传递，不做提示词文本拼接；
 *   按 maxContext（近似 2 token/字符）裁剪最旧的非系统消息
 * - **关闭思考**：多信号压制思考（reasoning_effort / enable_thinking /
 *   chat_template_kwargs；anthropic 默认不开思考），并剥离响应中的 think 标签，
 *   避免思考型模型把延迟拖到 10 秒级
 * - **延迟预算**：默认 8 秒硬超时（AbortSignal）
 */
export class AiClient {
  constructor(private readonly getSettings: () => AppSettings) {}

  async chat(messages: ChatMessage[], options: AiChatOptions = {}): Promise<string> {
    const { ai } = this.getSettings()
    if (!ai.enabled || !ai.requestUrl.trim() || !ai.token.trim()) {
      throw new AppError('AI 配置未完成', 400)
    }
    const trimmed = trimToContextBudget(messages, ai)
    const body = buildRequestBody(ai, trimmed, options)
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

    const response = await fetch(normalizeUrl(ai), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ai.token}`
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new AppError(`AI 请求失败: ${response.status} ${detail.slice(0, 200)}`, 502)
    }
    const data = (await response.json()) as unknown
    const content = extractContent(data, ai.requestType)
    if (!content) {
      throw new AppError('AI 返回内容为空', 502)
    }
    return stripThinkTags(content)
  }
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

function buildRequestBody(
  ai: AiSettings,
  messages: ChatMessage[],
  options: AiChatOptions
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
      temperature,
      ...(system ? { system } : {}),
      messages: rest.map((m) => ({ role: m.role, content: m.content })),
      thinking: { type: 'disabled' }
    }
  }

  // OpenAI 兼容：消息数组 + 多信号关闭思考（不识别的提供方会忽略未知字段）
  return {
    model: ai.model,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    max_tokens: maxTokens,
    temperature,
    reasoning_effort: 'minimal',
    enable_thinking: false,
    chat_template_kwargs: { enable_thinking: false }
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

/** 按 maxContext（近似 2 token/字符）裁剪最旧的非系统消息 */
function trimToContextBudget(messages: ChatMessage[], ai: AiSettings): ChatMessage[] {
  const budgetChars = Math.max(500, ai.maxContext * 2)
  const system = messages.filter((m) => m.role === 'system')
  const rest = messages.filter((m) => m.role !== 'system')
  let total = system.reduce((sum, m) => sum + m.content.length, 0)
  const kept: ChatMessage[] = []
  for (let i = rest.length - 1; i >= 0; i--) {
    total += rest[i].content.length
    if (total > budgetChars && kept.length > 0) {
      break
    }
    kept.unshift(rest[i])
  }
  return [...system, ...kept]
}
