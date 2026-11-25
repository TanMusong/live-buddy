import type { Page } from 'playwright'
import { SendQueue } from '../../automation/send-queue'
import type { PlatformReplyScript } from '../types'

/**
 * 抖音直播发送弹幕：**驱动真实页面输入**（Playwright 真实键鼠事件经 CDP 注入），
 * 不伪造平台接口——直连发弹幕接口需 a_bogus/msToken 签名（既脆弱又越界，D11 原则）。
 *
 * 锚点（id / 稳定命名空间，不依赖混淆 class；行为参考 temp/live-bot 的 sender）：
 * - 输入区：`#chatInput` 内 `[contenteditable="true"]`
 * - 发送按钮：`svg.webcast-chatroom___send-btn`（`webcast-chatroom___*` 稳定类名空间）
 *
 * 与参考实现的差异：live-bot（页面内油猴脚本）用 textContent + 合成事件，
 * React 受控输入框并不可靠；本实现走 fill / click 的真实输入管道，页面按真实用户输入处理。
 * 排队/节流/超限丢弃在 `SendQueue`（通用编排），本脚本只负责单条发送。
 */

/** 每个页面（实例会话）一条发送队列 */
const queues = new WeakMap<Page, SendQueue>()

/** 队列容量缺省值（实例配置「最大消息队列」未提供时） */
const DEFAULT_MAX_QUEUED = 3

/**
 * 单步操作超时（毫秒）。发送队列串行：一步按 Playwright 默认 30 秒卡住
 * 会把后面所有功能消息拖住（实测出现过 1 分钟级延迟），各步一律收紧到 5 秒快速让位。
 */
const STEP_TIMEOUT_MS = 5000

export const reply: PlatformReplyScript = {
  async sendChat(
    page: Page,
    content: string,
    options?: { maxQueuedMessages?: number }
  ): Promise<void> {
    const text = content.trim()
    if (!text) {
      throw new Error('douyin sendChat: 发送内容为空')
    }
    let queue = queues.get(page)
    if (!queue) {
      queue = new SendQueue()
      queues.set(page, queue)
    }
    return queue.enqueue(text, options?.maxQueuedMessages ?? DEFAULT_MAX_QUEUED, (value) =>
      sendOne(page, value)
    )
  }
}

async function sendOne(page: Page, text: string): Promise<void> {
  const input = page.locator('#chatInput [contenteditable="true"]').first()
  await input.waitFor({ state: 'visible', timeout: STEP_TIMEOUT_MS }).catch(() => {
    throw new Error('douyin sendChat: 未找到聊天输入框（#chatInput 内 contenteditable）')
  })
  await input.click({ timeout: STEP_TIMEOUT_MS })
  await input.fill(text, { timeout: STEP_TIMEOUT_MS })

  const sendButton = page.locator('svg.webcast-chatroom___send-btn').first()
  await sendButton.waitFor({ state: 'visible', timeout: STEP_TIMEOUT_MS }).catch(() => {
    throw new Error('douyin sendChat: 未找到发送按钮（webcast-chatroom___send-btn）')
  })
  const disabled = await sendButton
    .evaluate((el) => el.hasAttribute('disabled') || el.classList.contains('disable'))
    .catch(() => false)
  if (disabled) {
    throw new Error('douyin sendChat: 发送按钮不可用（未登录或输入未生效）')
  }
  await sendButton.click({ timeout: STEP_TIMEOUT_MS })
}
