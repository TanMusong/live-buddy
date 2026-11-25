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

/**
 * 匿名房间脱敏称呼：首字符 + `***`（与服务端脱敏形态一致，如「李闪避」→「李***」）。
 * 已脱敏值再套用保持不变（「李***」→「李***」），可安全叠加。
 */
export function maskUserName(name: string): string {
  const first = [...name.trim()][0] ?? ''
  return first ? `${first}***` : ''
}
