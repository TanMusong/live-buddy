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

/** 运行日志条目（最近运行日志面板） */
export interface LogRecord {
  id: string
  instanceId: string
  instanceName: string
  level: 'debug' | 'info' | 'warn' | 'error'
  /** 日志通道：lifecycle=生命周期日志；event=启用功能捕获到的事件 */
  channel: 'lifecycle' | 'event'
  message: string
  createdAt: string
}
