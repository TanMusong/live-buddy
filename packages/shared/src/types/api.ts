/** GET /api/health 响应 */
export interface ApiHealth {
  status: 'ok'
  name: string
  version: string
  uptimeMs: number
}

/** 统一错误响应结构 */
export interface ApiError {
  error: string
  message: string
}
