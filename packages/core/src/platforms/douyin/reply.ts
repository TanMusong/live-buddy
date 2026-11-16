import type { Page } from 'playwright'
import type { PlatformReplyScript } from '../types'

/**
 * 抖音直播回复脚本（直播间网页处理逻辑尚未实现）。
 * 待实现：sendChat 发送弹幕。
 */
export const reply: PlatformReplyScript = {
  async sendChat(_page: Page, _content: string): Promise<void> {
    throw new Error('douyin reply 脚本尚未实现: sendChat（直播间网页处理待实现）')
  }
}
