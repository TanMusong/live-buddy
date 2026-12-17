import { douyinRoomUrl } from '@livebuddy/shared'

/** 直播间地址显示为 #房间号 */
export function roomLabel(roomId: string): string {
  return `#${roomId}`
}

/** 打开外部链接：桌面端用系统浏览器，Web 端新标签页 */
export function openExternal(url: string): void {
  if (window.livebuddy?.openExternal) {
    void window.livebuddy.openExternal(url)
    return
  }
  window.open(url, '_blank', 'noopener')
}

/** 打开直播间（链接现拼） */
export function openRoom(roomId: string): void {
  openExternal(douyinRoomUrl(roomId))
}
