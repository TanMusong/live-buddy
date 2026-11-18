/**
 * 事件 → AI 用户消息装配（用户规范）：
 * 提示词模板只承载「语气」，等级 / 礼物价值 / 数量等数据在这里随用户消息传入，
 * 由提示词引导模型据数据区分「程度」（价值越高越隆重、等级越高越重视）。
 *
 * 用法：system = 设置中所选语气模板的 prompt；user = 本模块生成的事件描述。
 */

export interface WelcomeMessageInput {
  user: string
  /** 用户等级（徽章解析） */
  level?: number
}

export interface LikeMessageInput {
  user: string
  level?: number
  count?: number
}

export interface GiftMessageInput {
  user: string
  giftName: string
  count: number
  /** 钻石价值（礼物图鉴解析） */
  value?: number
}

export interface ReplyMessageInput {
  user: string
  content: string
  level?: number
}

function withLevel(user: string, level: number | undefined): string {
  return level !== undefined ? `用户「${user}」（等级 ${level}）` : `用户「${user}」`
}

export function buildWelcomeMessage(input: WelcomeMessageInput): string {
  return `${withLevel(input.user, input.level)}进入了直播间`
}

export function buildLikeMessage(input: LikeMessageInput): string {
  const count = input.count !== undefined && input.count > 1 ? `，点赞 ${input.count} 次` : ''
  return `${withLevel(input.user, input.level)}为主播点赞了${count}`
}

export function buildGiftMessage(input: GiftMessageInput): string {
  const value = input.value !== undefined ? `（价值 ${input.value} 钻）` : ''
  return `用户「${input.user}」送出礼物「${input.giftName}」×${input.count}${value}`
}

export function buildReplyMessage(input: ReplyMessageInput): string {
  return `${withLevel(input.user, input.level)}说：${input.content}`
}
