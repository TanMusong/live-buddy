/** 带 HTTP 状态码的业务错误，API 层直接映射为响应 */
export class AppError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message)
    this.name = 'AppError'
  }
}

/**
 * 用户可见的异常文案（用户规范）：只保留「异常名称」级信息，不暴露代码细节
 * （如 page.goto、选择器、毫秒数等）。业务错误（AppError）与纯中文原因原样透出；
 * 超时类异常 → 「超时」，其余技术性异常 → 「执行异常」。
 */
export function publicErrorText(e: unknown): string {
  if (e instanceof AppError) {
    return e.message
  }
  const raw = (e instanceof Error ? e.message : String(e)).trim()
  if (raw && !/[A-Za-z\\/:._~]|ms\b/.test(raw)) {
    return raw
  }
  return /timeout|timed\s*out/i.test(raw) ? '超时' : '执行异常'
}
