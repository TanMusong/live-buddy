import type { Page } from 'playwright'
import type { LiveStatus } from '@livebuddy/shared'
import type { PlatformEventEmitter, PlatformHookScript } from '../types'

/**
 * 抖音直播 hook 脚本（直播间网页处理逻辑尚未实现）。
 * 待实现：打开直播间、依据 HTML 判定开播、消息监听。
 */
export const hook: PlatformHookScript = {
  async openRoom(_page: Page, _roomUrl: string): Promise<void> {
    throw new Error('douyin hook 脚本尚未实现: openRoom（直播间网页处理待实现）')
  },

  async detectLiveStatus(_page: Page): Promise<LiveStatus> {
    throw new Error('douyin hook 脚本尚未实现: detectLiveStatus（直播间网页处理待实现）')
  },

  async subscribeMessages(_page: Page, _emit: PlatformEventEmitter): Promise<() => void> {
    throw new Error('douyin hook 脚本尚未实现: subscribeMessages（直播间网页处理待实现）')
  }
}
