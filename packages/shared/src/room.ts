/**
 * 直播间房间号解析（抖音）。
 * 输入支持三种形式（其余查询参数忽略）：
 * - https://live.douyin.com/122357008741
 * - https://live.douyin.com/?live_web_rid=122357008741
 * - 122357008741
 * 数据只保存房间号；需要链接的地方用 douyinRoomUrl 现拼。
 */
export function parseRoomId(input: string): string | null {
  const raw = input.trim()
  if (/^\d+$/.test(raw)) {
    return raw
  }
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return null
  }
  if (!/(^|\.)live\.douyin\.com$/i.test(url.hostname)) {
    return null
  }
  const rid = url.searchParams.get('live_web_rid')
  if (rid && /^\d+$/.test(rid)) {
    return rid
  }
  const lastSegment = url.pathname.split('/').filter(Boolean).pop()
  return lastSegment && /^\d+$/.test(lastSegment) ? lastSegment : null
}

/** 直播间链接：数据只存房间号，需要链接的地方现拼 */
export function douyinRoomUrl(roomId: string): string {
  return `https://live.douyin.com/${roomId}`
}
