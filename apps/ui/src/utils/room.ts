/** 直播间地址显示为 #房间号（live.douyin.com/ 后接的数字） */
export function roomLabel(roomUrl: string): string {
  const matched = roomUrl.match(/live\.douyin\.com\/(\d+)/)
  return matched ? `#${matched[1]}` : roomUrl
}

/** 打开直播间：桌面端用系统浏览器，Web 端新标签页 */
export function openRoom(roomUrl: string): void {
  if (window.livebuddy?.openExternal) {
    void window.livebuddy.openExternal(roomUrl)
    return
  }
  window.open(roomUrl, '_blank', 'noopener')
}
