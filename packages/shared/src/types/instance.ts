/**
 * 监控实例的运行状态（实例自身生命周期）。
 * 与直播间的开播状态（LiveStatus）相互独立，分开管理。
 *
 * - created: 创建完成、未登录
 * - logging_in: 登录中（二维码已展示，等待扫码）
 * - running: 正在运行（按刷新间隔自动刷新直播间）
 * - paused: 暂停（语义依开播状态：未开播→暂停自动刷新；开播→暂停自动回复）
 * - login_expired: 登录失效（自动刷新已暂停，需重新登录）
 */
export type InstanceRunStatus =
  'created' | 'logging_in' | 'running' | 'paused' | 'login_expired' | 'error' | 'stopped'

/** 直播间开播状态 */
export type LiveStatus = 'unknown' | 'live' | 'offline'

/** 一个监控实例 = 一个平台账号 + 一个直播间 */
export interface MonitorInstance {
  id: string
  name: string
  /** 平台脚本包标识（platforms/ 下的目录名） */
  platform: string
  /** 直播间房间号（数据只存 id，链接在需要处现拼） */
  roomId: string
  /** 直播间名称（页面 request 数据观测，开播时展示；非主播名） */
  roomTitle: string
  /** 直播间自动刷新间隔（秒） */
  refreshIntervalSec: number
  /** 平台账号展示名（可手动填写） */
  accountLabel: string
  /** 登录成功后从平台获取的用户名 */
  loginUsername: string
  runStatus: InstanceRunStatus
  liveStatus: LiveStatus
  createdAt: string
  updatedAt: string
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** 日志通道：lifecycle=生命周期日志；event=启用功能捕获到的事件 */
export type LogChannel = 'lifecycle' | 'event'

export interface InstanceLogEntry {
  id: string
  instanceId: string
  level: LogLevel
  channel: LogChannel
  message: string
  createdAt: string
}
