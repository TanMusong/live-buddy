import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { ApiHealth, LogRecord, MonitorInstance } from '@livebuddy/shared'
import { api, type CreateInstanceInput, type PlatformInfo } from '@/api/client'

export const useAppStore = defineStore('app', () => {
  const health = ref<ApiHealth | null>(null)
  const instances = ref<MonitorInstance[]>([])
  const logs = ref<LogRecord[]>([])
  const platforms = ref<PlatformInfo[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  async function refresh(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      const [healthData, instanceList, logList] = await Promise.all([
        api.health(),
        api.listInstances(),
        api.listLogs()
      ])
      health.value = healthData
      instances.value = instanceList
      logs.value = logList
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e)
    } finally {
      loading.value = false
    }
  }

  async function loadPlatforms(): Promise<void> {
    platforms.value = await api.listPlatforms()
  }

  async function createInstance(input: CreateInstanceInput): Promise<void> {
    await api.createInstance(input)
    await refresh()
  }

  async function removeInstance(id: string): Promise<void> {
    await api.deleteInstance(id)
    await refresh()
  }

  async function startLogin(id: string): Promise<void> {
    await api.startLogin(id)
    await refresh()
  }

  function platformName(id: string): string {
    return platforms.value.find((p) => p.id === id)?.displayName ?? id
  }

  return {
    health,
    instances,
    logs,
    platforms,
    loading,
    error,
    refresh,
    loadPlatforms,
    createInstance,
    removeInstance,
    startLogin,
    platformName
  }
})
