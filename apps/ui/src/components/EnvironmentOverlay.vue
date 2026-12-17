<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { EnvironmentStatus } from '@livebuddy/shared'
import { api } from '@/api/client'
import { onEnvironmentStatus } from '@/api/ws'

/**
 * 环境组件（Chromium）下载遮罩（D7/D31）：
 * 未就绪时全界面高斯模糊遮罩 + 引导下载，下载中展示进度（WS 推送 + 轮询兜底）。
 */
const status = ref<EnvironmentStatus | null>(null)
const actionError = ref('')

let unsubscribe: (() => void) | undefined
let pollTimer: ReturnType<typeof setInterval> | undefined

const visible = computed(() => status.value != null && !status.value.ready)
const progress = computed(() => status.value?.progress)
const percent = computed(() => Math.round(progress.value?.percent ?? 0))

async function refresh(): Promise<void> {
  try {
    status.value = await api.getEnvironment()
    if (status.value.state !== 'failed') {
      actionError.value = ''
    }
  } catch {
    // 服务未就绪时不显示遮罩，由主界面的连接状态提示兜底
  }
}

async function startDownload(): Promise<void> {
  actionError.value = ''
  try {
    status.value = await api.downloadEnvironment()
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : String(e)
  }
}

onMounted(() => {
  void refresh()
  unsubscribe = onEnvironmentStatus((next) => {
    status.value = next
    if (next.state !== 'failed') {
      actionError.value = ''
    }
  })
  // WS 未连接时轮询兜底，保证下载进度与就绪检测不中断
  pollTimer = setInterval(() => {
    if (!status.value?.ready) {
      void refresh()
    }
  }, 2000)
})

onUnmounted(() => {
  unsubscribe?.()
  if (pollTimer) {
    clearInterval(pollTimer)
  }
})
</script>

<template>
  <div v-if="visible" class="env-overlay">
    <div class="env-card">
      <!-- 待下载 -->
      <template v-if="status!.state === 'missing'">
        <div class="env-icon"><i class="fa-solid fa-cloud-arrow-down"></i></div>
        <h2 class="env-title">需要下载环境组件</h2>
        <p class="env-desc">当前环境缺少必要的运行组件，需要进行下载</p>
        <el-button type="primary" class="env-btn" @click="startDownload">
          <i class="fa-solid fa-download"></i>
          下载环境组件
        </el-button>
      </template>

      <!-- 下载中 -->
      <template v-else-if="status!.state === 'downloading'">
        <div class="env-icon env-icon-active"><i class="fa-solid fa-cloud-arrow-down"></i></div>
        <h2 class="env-title">正在下载环境组件</h2>
        <p class="env-desc">正在下载组件</p>
        <div class="env-progress">
          <div class="env-progress-bar">
            <div class="env-progress-fill" :style="{ width: `${percent}%` }"></div>
          </div>
          <div class="env-progress-meta">
            <span>{{ percent }}%</span>
            <span v-if="progress?.totalMb">约 {{ progress.totalMb }} MiB</span>
          </div>
        </div>
        <p class="env-tip">下载完成后自动就绪，请保持应用运行</p>
      </template>

      <!-- 下载失败 -->
      <template v-else-if="status!.state === 'failed'">
        <div class="env-icon env-icon-error"><i class="fa-solid fa-circle-exclamation"></i></div>
        <h2 class="env-title">环境组件下载失败</h2>
        <p class="env-desc env-desc-error">{{ status!.message }}</p>
        <el-button type="primary" class="env-btn" @click="startDownload">
          <i class="fa-solid fa-rotate-right"></i>
          重试
        </el-button>
      </template>

      <!-- 覆盖路径无效 -->
      <template v-else>
        <div class="env-icon env-icon-error"><i class="fa-solid fa-circle-exclamation"></i></div>
        <h2 class="env-title">浏览器运行环境不可用</h2>
        <p class="env-desc env-desc-error">{{ status!.message }}</p>
        <el-button class="env-btn" @click="refresh">重新检测</el-button>
      </template>

      <p v-if="actionError" class="env-desc env-desc-error">{{ actionError }}</p>
    </div>
  </div>
</template>

<style scoped>
.env-overlay {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(12, 14, 18, 0.45);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
}

.env-card {
  width: 430px;
  max-width: calc(100vw - 48px);
  background: var(--lb-panel);
  border: 1px solid var(--lb-border);
  border-radius: 16px;
  padding: 34px 36px 30px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
  text-align: center;
}

.env-icon {
  width: 58px;
  height: 58px;
  margin: 0 auto 18px;
  border-radius: 16px;
  display: grid;
  place-items: center;
  font-size: 24px;
  color: var(--lb-accent);
  background: var(--lb-accent-soft);
}

.env-icon-active {
  color: var(--lb-blue);
  background: rgba(117, 168, 247, 0.13);
}

.env-icon-error {
  color: var(--lb-red);
  background: rgba(237, 119, 126, 0.12);
}

.env-title {
  margin: 0 0 10px;
  font-size: 18px;
  font-weight: 700;
  color: var(--lb-text);
}

.env-desc {
  margin: 0 0 22px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--lb-muted);
  word-break: break-all;
}

.env-desc-error {
  color: var(--lb-red);
}

.env-btn {
  min-width: 180px;
  font-weight: 600;
}

.env-btn i {
  margin-right: 7px;
}

.env-progress {
  margin: 4px 0 18px;
}

.env-progress-bar {
  height: 10px;
  border-radius: 6px;
  background: var(--lb-panel-2);
  border: 1px solid var(--lb-border-soft);
  overflow: hidden;
}

.env-progress-fill {
  height: 100%;
  border-radius: 6px;
  background: linear-gradient(90deg, var(--lb-accent), var(--lb-blue));
  transition: width 0.4s ease;
}

.env-progress-meta {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
  font-size: 12px;
  color: var(--lb-muted);
}

.env-tip {
  margin: 0;
  font-size: 12px;
  color: var(--lb-subtle);
}
</style>
