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
