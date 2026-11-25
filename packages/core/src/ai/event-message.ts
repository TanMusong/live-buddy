/**
 * 事件 → AI 消息装配（用户规范）：
 * 提示词完全来自实例配置（系统提示词 + 用户提示词，新建时拷贝自设置，修改不回写），
 * 本模块只负责把事件数据填入用户提示词模板，不再内置任何提示词正文。
 * 用户身份（userId）只用于内部同用户判断（缓存/冷却等），不出现在提示词与消息正文。
 *
 * 用户提示词模板约定：
 * - `{key}` 占位符：用事件数据填充（无值填充为空）
 * - `[...]` 可选段：段内任一占位符无值时整段省略（用于等级 / 价值等可选信息）
 */

export interface WelcomeMessageInput {
  user: string
  /** 用户等级（徽章解析） */
  level?: number
  /** 粉丝团等级（无粉丝团则不传，模板可选段整段省略） */
  fansLevel?: number
}

export interface LikeMessageInput {
  user: string
  level?: number
  fansLevel?: number
  count?: number
}

export interface GiftMessageInput {
  user: string
  giftName: string
  count: number
  /** 钻石价值（礼物图鉴解析） */
  value?: number
  fansLevel?: number
}

export interface SocialMessageInput {
  user: string
  level?: number
  fansLevel?: number
}

export interface ReplyMessageInput {
  user: string
  content: string
  level?: number
  fansLevel?: number
}

type PromptData = Record<string, string | number | undefined>

/** 填充用户提示词模板：{key} 取值，[...] 内占位符无值时整段省略 */
export function fillPromptTemplate(template: string, data: PromptData): string {
  const has = (key: string): boolean => {
    const value = data[key]
    return value !== undefined && value !== null && value !== ''
  }
  const filled = template.replace(/\[([^\]]*)\]/g, (_match, inner: string) => {
    const keys = [...inner.matchAll(/\{(\w+)\}/g)].map((m) => m[1])
    return keys.every(has) ? inner : ''
  })
  return filled.replace(/\{(\w+)\}/g, (_match, key: string) => (has(key) ? String(data[key]) : ''))
}

export function buildWelcomeMessage(input: WelcomeMessageInput, userPrompt: string): string {
  return fillPromptTemplate(userPrompt, {
    user: input.user,
    level: input.level,
    fansLevel: input.fansLevel
  })
}

export function buildLikeMessage(input: LikeMessageInput, userPrompt: string): string {
  return fillPromptTemplate(userPrompt, {
    user: input.user,
    level: input.level,
    fansLevel: input.fansLevel,
    // 与既有语义一致：仅多次点赞时暴露次数（单次不出现在消息里）
    count: input.count !== undefined && input.count > 1 ? input.count : undefined
  })
}

export function buildGiftMessage(input: GiftMessageInput, userPrompt: string): string {
  return fillPromptTemplate(userPrompt, {
    user: input.user,
    fansLevel: input.fansLevel,
    giftName: input.giftName,
    count: input.count,
    value: input.value
  })
}

export function buildFollowMessage(input: SocialMessageInput, userPrompt: string): string {
  return fillPromptTemplate(userPrompt, {
    user: input.user,
    level: input.level,
    fansLevel: input.fansLevel
  })
}

export function buildShareMessage(input: SocialMessageInput, userPrompt: string): string {
  return fillPromptTemplate(userPrompt, {
    user: input.user,
    level: input.level,
    fansLevel: input.fansLevel
  })
}

export function buildReplyMessage(input: ReplyMessageInput, userPrompt: string): string {
  return fillPromptTemplate(userPrompt, {
    user: input.user,
    level: input.level,
    fansLevel: input.fansLevel,
    content: input.content
  })
}
