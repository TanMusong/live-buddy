/** 生成全局唯一 ID（浏览器 / Node 均可用） */
export function createId(): string {
  return globalThis.crypto.randomUUID()
}

/** 当前时间的 ISO 字符串 */
export function nowIso(): string {
  return new Date().toISOString()
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
