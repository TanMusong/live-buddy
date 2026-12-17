import type {
  ApiError,
  ApiHealth,
  AppSettings,
  EnvironmentStatus,
  LogRecord,
  MetricsSnapshot,
  MonitorInstance,
  PlatformConfig
} from '@livebuddy/shared'

export interface PlatformInfo {
  id: string
  displayName: string
}

export interface CreateInstanceInput {
  name: string
  platform: string
  /** 直播间（完整链接 / live_web_rid 链接 / 纯房间号均可） */
  roomId: string
  refreshIntervalSec?: number
  accountLabel?: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    let message = `请求失败: ${res.status}`
    try {
      const body = (await res.json()) as Partial<ApiError>
      if (body.message) {
        message = body.message
      }
    } catch {
      // 响应不是 JSON，保留默认信息
    }
    throw new Error(message)
  }
  if (res.status === 204) {
    return undefined as T
  }
  return (await res.json()) as T
}

export const api = {
  health: () => request<ApiHealth>('/api/health'),
  listPlatforms: () => request<PlatformInfo[]>('/api/platforms'),
  listInstances: () => request<MonitorInstance[]>('/api/instances'),
  createInstance: (input: CreateInstanceInput) =>
    request<MonitorInstance>('/api/instances', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input)
    }),
  deleteInstance: (id: string) => request<void>(`/api/instances/${id}`, { method: 'DELETE' }),
  startLogin: (id: string) =>
    request<{ status: string }>(`/api/instances/${id}/login`, {
      method: 'POST'
    }),
  cancelLogin: (id: string, qrShown: boolean) =>
    request<{ loggedIn: boolean; username?: string }>(`/api/instances/${id}/login/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qrShown })
    }),
  pauseInstance: (id: string) =>
    request<MonitorInstance>(`/api/instances/${id}/pause`, { method: 'POST' }),
  logoutInstance: (id: string) =>
    request<MonitorInstance>(`/api/instances/${id}/logout`, { method: 'POST' }),
  resumeInstance: (id: string) =>
    request<MonitorInstance>(`/api/instances/${id}/resume`, { method: 'POST' }),
  updateInstanceBasics: (id: string, patch: { name?: string; refreshIntervalSec?: number }) =>
    request<MonitorInstance>(`/api/instances/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    }),
  listInstanceLogs: (id: string, limit = 50, channel?: 'lifecycle' | 'event') =>
    request<LogRecord[]>(
      `/api/instances/${id}/logs?limit=${limit}${channel ? `&channel=${channel}` : ''}`
    ),
  getInstanceConfig: (id: string) =>
    request<{ platform: string; config: PlatformConfig | null }>(`/api/instances/${id}/config`),
  updateInstanceConfig: (id: string, config: PlatformConfig) =>
    request<{ platform: string; config: PlatformConfig }>(`/api/instances/${id}/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config })
    }),
  getSettings: () => request<AppSettings>('/api/settings'),
  updateSettings: (settings: AppSettings) =>
    request<AppSettings>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings)
    }),
  /** AI 配置测试：用提交的（可未保存）配置发一条小 chat 请求；成功时返回生成耗时 */
  testAi: (settings: AppSettings) =>
    request<
      | { ok: true; reply: string; elapsedMs: number }
      | { ok: false; missing: string[] }
      | { ok: false; error: string }
    >('/api/settings/test-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings)
    }),
  listLogs: (limit = 20) => request<LogRecord[]>(`/api/logs?limit=${limit}`),
  /** 状态页指标快照：总 CPU / 内存曲线 + 每实例占用 */
  getMetrics: () => request<MetricsSnapshot>('/api/metrics'),
  /** 环境组件（Chromium）状态 */
  getEnvironment: () => request<EnvironmentStatus>('/api/environment'),
  /** 启动环境组件下载（进度经 WebSocket 推送） */
  downloadEnvironment: () =>
    request<EnvironmentStatus>('/api/environment/download', { method: 'POST' })
}
