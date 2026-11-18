import { z } from 'zod'

/** 消息模板选取方式：随机 / 顺序 */
export const messagePickModeSchema = z.enum(['random', 'sequential'])
export type MessagePickMode = z.infer<typeof messagePickModeSchema>

/**
 * 通用消息组配置（欢迎 / 点赞 / 感谢礼物共用的子结构）。
 * AI 关闭时使用 templates + pickMode；AI 开启时使用 personality + prompt。
 * 两组字段都保存，切换开关不会丢失已填内容。
 */
export const messageGroupSchema = z.object({
  /** 同用户冷却时间（秒） */
  cooldownSec: z.number().int().min(0),
  /** AI 开关（依赖程序设置中的 AI 配置，未配置时不可开启） */
  aiEnabled: z.boolean(),
  /** AI 关闭时：消息模板数组（按 pickMode 选取） */
  templates: z.array(z.string()),
  /** AI 关闭时：消息选取方式 */
  pickMode: messagePickModeSchema,
  /** AI 开启时：性格预设 id */
  personality: z.string(),
  /** AI 开启时：提示词（可编辑） */
  prompt: z.string()
})

export type MessageGroupConfig = z.infer<typeof messageGroupSchema>
