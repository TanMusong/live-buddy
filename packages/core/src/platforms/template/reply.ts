import type { Page } from 'playwright'
import type { PlatformReplyScript } from '../types'

/**
 * 回复脚本模板。新平台复制本目录后实现：
 * sendChat —— 在直播间发送弹幕/回复（具体发送方式因平台而异）
 */
export const reply: PlatformReplyScript = {
  async sendChat(
    _page: Page,
    _content: string,
    _options?: { maxQueuedMessages?: number }
  ): Promise<void> {
    throw new Error('template 平台回复脚本未实现: sendChat')
  }
}
