import type { Page } from 'playwright'
import type { LiveStatus } from '@livebuddy/shared'
import type { PlatformEventEmitter, PlatformHookScript } from '../types'

/**
 * 直播间 hook 脚本模板。新平台复制本目录后实现以下三个能力：
 * 1. openRoom —— 打开直播间页面并等待可交互
 * 2. detectLiveStatus —— 根据直播间 HTML 判断主播是否开播
 * 3. subscribeMessages —— 监听直播间消息（弹幕/礼物/观众），翻译为统一事件
 */
export const hook: PlatformHookScript = {
  async openRoom(_page: Page, _roomUrl: string): Promise<void> {
    throw new Error('template 平台 hook 脚本未实现: openRoom')
  },

  async detectLiveStatus(_page: Page): Promise<LiveStatus> {
    throw new Error('template 平台 hook 脚本未实现: detectLiveStatus')
  },

  pageFacts(_page: Page): {
    title?: string
    anchorAvatarUrl?: string
    loginUsername?: string
    loginExpired?: boolean
  } {
    return {}
  },

  observeRoomFacts(_page: Page): void {
    // 空实现：不观测时 pageFacts 恒为空
  },

  async subscribeMessages(_page: Page, _emit: PlatformEventEmitter): Promise<() => void> {
    throw new Error('template 平台 hook 脚本未实现: subscribeMessages')
  }
}
