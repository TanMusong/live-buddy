<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { LogRecord } from '@livebuddy/shared'
import { api } from '@/api/client'

const logs = ref<LogRecord[]>([])
const loading = ref(false)

onMounted(() => {
  void load()
})

async function load(): Promise<void> {
  loading.value = true
  try {
    logs.value = await api.listLogs(500)
  } finally {
    loading.value = false
  }
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', { hour12: false })
}

function logIcon(level: string): string {
  if (level === 'warn') return 'fa-triangle-exclamation'
  if (level === 'error') return 'fa-circle-xmark'
  return 'fa-circle-info'
}
</script>

<template>
  <div class="instance-page fill-mode">
    <div class="page-head">
      <div>
        <h1>日志</h1>
        <p class="subtitle">环境运行日志</p>
      </div>
      <div class="head-actions">
        <button class="lb-btn" :disabled="loading" @click="load">刷新</button>
      </div>
    </div>

    <div class="settings-card log-card">
      <div v-if="logs.length === 0" class="card-body">
        <div class="setting-row">
          <div class="setting-copy">
            <div class="setting-desc">{{ loading ? '加载中…' : '暂无日志' }}</div>
          </div>
        </div>
      </div>
      <div v-else class="card-body">
        <div v-for="log in logs" :key="log.id" class="log-line" :title="log.message">
          <i class="fa-solid" :class="logIcon(log.level)"></i>
          <span class="log-time">{{ formatTime(log.createdAt) }}</span>
          <span class="log-text">{{ log.instanceName }} · {{ log.message }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
