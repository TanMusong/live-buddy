import type {
  ApiError,
  ApiHealth,
  AppSettings,
  LogRecord,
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
  pauseInstance: (id: string) =>
    request<MonitorInstance>(`/api/instances/${id}/pause`, { method: 'POST' }),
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
  listLogs: () => request<LogRecord[]>('/api/logs?limit=20')
}
