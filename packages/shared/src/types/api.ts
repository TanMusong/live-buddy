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

/** 单个指标采样点（一秒粒度，状态页曲线图数据源） */
export interface MetricSample {
  at: number
  /** Chromium 进程树 CPU 占用（占整机容量的百分比，全部核心合计为 100） */
  cpuPercent: number
  /** Chromium 进程树物理内存占用（字节） */
  memoryBytes: number
}

/** 单页面指标（CDP Performance.getMetrics，页面粒度可归因到所在会话） */
export interface PageMetrics {
  /** 页面地址（识别所在直播间） */
  url: string
  /** 页面标题 */
  title: string
  /** JS 堆已用（字节） */
  jsHeapUsedBytes: number
  /** JS 堆总量（字节） */
  jsHeapTotalBytes: number
  /** DOM 节点数 */
  domNodes: number
  /** 文档数 */
  documents: number
  /** 页面任务累计 CPU 时间（秒，CDP TaskDuration 原始值） */
  taskDurationSec: number
  /** 本页面 CPU 占用（占整机容量百分比，按相邻采样 TaskDuration 差分折算） */
  cpuPercent: number
}

/**
 * BrowserContext 维度指标（状态页列表，不归属实例）。
 * 进程级 CPU/内存是整树共享值（CDP 无 Context→进程 拆分）；
 * 页面粒度的 JS 堆 / DOM / 任务 CPU 可归因到会话，作为「只统计 BrowserContext」的口径。
 */
export interface ContextMetrics {
  /** 会话连续运行时长（毫秒） */
  uptimeMs: number
  /** 会话内的页面列表 */
  pages: PageMetrics[]
  /** 各页面 JS 堆已用之和（字节） */
  jsHeapUsedBytes: number
  /** 各页面 CPU 占用之和（占整机容量百分比） */
  cpuPercent: number
}

/** GET /api/metrics 响应 */
export interface MetricsSnapshot {
  at: number
  totalCpuPercent: number
  totalMemoryBytes: number
  /** Chromium 合计占用的历史曲线（每秒一点） */
  series: MetricSample[]
  /** BrowserContext 列表 */
  contexts: ContextMetrics[]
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
