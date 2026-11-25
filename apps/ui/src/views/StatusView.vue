<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import type { MetricsSnapshot } from '@livebuddy/shared'
import { api } from '@/api/client'

const snapshot = ref<MetricsSnapshot | null>(null)
const cpuCanvas = ref<HTMLCanvasElement | null>(null)
const memCanvas = ref<HTMLCanvasElement | null>(null)

let timer: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  void load()
  timer = setInterval(() => void load(), 1000)
})

onUnmounted(() => {
  if (timer) {
    clearInterval(timer)
    timer = undefined
  }
})

async function load(): Promise<void> {
  try {
    snapshot.value = await api.getMetrics()
    await nextTick()
    drawAll()
  } catch {
    // 单次采样失败不打断轮询
  }
}

function drawAll(): void {
  const series = snapshot.value?.series ?? []
  if (cpuCanvas.value) {
    drawChart(
      cpuCanvas.value,
      series.map((s) => s.cpuPercent),
      '#8b7cf6'
    )
  }
  if (memCanvas.value) {
    drawChart(
      memCanvas.value,
      series.map((s) => s.memoryBytes),
      '#75a8f7'
    )
  }
}

/** 单条曲线（面积 + 折线），y 轴按当前窗口最大值自适应 */
function drawChart(canvas: HTMLCanvasElement, values: number[], color: string): void {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (width === 0 || height === 0) {
    return
  }
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)'
  ctx.lineWidth = 1
  for (const ratio of [0.25, 0.5, 0.75]) {
    const y = Math.round(height * ratio) + 0.5
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(width, y)
    ctx.stroke()
  }

  if (values.length === 0) {
    return
  }
  const max = Math.max(...values, 1) * 1.15
  const stepX = values.length > 1 ? width / (values.length - 1) : 0
  const xAt = (i: number): number => (values.length > 1 ? i * stepX : width)
  const yAt = (v: number): number => height - (v / max) * height

  ctx.beginPath()
  values.forEach((v, i) => {
    if (i === 0) {
      ctx.moveTo(xAt(i), yAt(v))
    } else {
      ctx.lineTo(xAt(i), yAt(v))
    }
  })
  ctx.lineTo(xAt(values.length - 1), height)
  ctx.lineTo(xAt(0), height)
  ctx.closePath()
  const gradient = ctx.createLinearGradient(0, 0, 0, height)
  gradient.addColorStop(0, `${color}55`)
  gradient.addColorStop(1, `${color}00`)
  ctx.fillStyle = gradient
  ctx.fill()

  ctx.beginPath()
  values.forEach((v, i) => {
    if (i === 0) {
      ctx.moveTo(xAt(i), yAt(v))
    } else {
      ctx.lineTo(xAt(i), yAt(v))
    }
  })
  ctx.strokeStyle = color
  ctx.lineWidth = 1.6
  ctx.lineJoin = 'round'
  ctx.stroke()
}

function formatMemory(bytes: number): string {
  if (bytes >= 1024 ** 3) {
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  }
  return `${Math.round(bytes / 1024 ** 2)} MB`
}

function formatUptime(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  const d = Math.floor(totalSec / 86400)
  const h = Math.floor((totalSec % 86400) / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (d > 0) return `${d}天${h}时`
  if (h > 0) return `${h}时${m}分`
  if (m > 0) return `${m}分${s}秒`
  return `${s}秒`
}
</script>

<template>
  <div class="instance-page fill-mode">
    <div class="page-head">
      <div>
        <h1>状态</h1>
        <p class="subtitle">环境进程资源占用与会话明细</p>
      </div>
    </div>

    <div class="chart-row">
      <div class="settings-card chart-card">
        <div class="chart-body">
          <div class="chart-caption">
            <div>
              <div class="chart-title">CPU 占用</div>
              <div class="chart-sub">环境进程 · 容量百分比</div>
            </div>
            <div class="chart-value">
              {{ snapshot ? `${snapshot.totalCpuPercent.toFixed(2)}%` : '—' }}
            </div>
          </div>
          <canvas ref="cpuCanvas" class="chart-canvas"></canvas>
        </div>
      </div>

      <div class="settings-card chart-card">
        <div class="chart-body">
          <div class="chart-caption">
            <div>
              <div class="chart-title">内存占用</div>
              <div class="chart-sub">环境进程 · 物理内存</div>
            </div>
            <div class="chart-value">
              {{ snapshot ? formatMemory(snapshot.totalMemoryBytes) : '—' }}
            </div>
          </div>
          <canvas ref="memCanvas" class="chart-canvas"></canvas>
        </div>
      </div>
    </div>

    <div class="settings-card log-card">
      <div class="card-body">
        <div v-if="!snapshot || snapshot.contexts.length === 0" class="metric-empty">
          暂无活跃环境会话
        </div>
        <div v-for="(ctx, i) in snapshot?.contexts ?? []" :key="i" class="metric-group">
          <div class="metric-row">
            <div class="metric-name">会话 {{ i + 1 }}</div>
            <div class="metric-cell">
              <span class="metric-label">会话时长</span>
              {{ formatUptime(ctx.uptimeMs) }}
            </div>
            <div class="metric-cell">
              <span class="metric-label">JS 堆</span>
              {{ formatMemory(ctx.jsHeapUsedBytes) }}
            </div>
            <div class="metric-cell">
              <span class="metric-label">CPU</span>
              {{ ctx.cpuPercent.toFixed(2) }}%
            </div>
          </div>
          <div v-for="(page, j) in ctx.pages" :key="j" class="metric-row metric-page">
            <div class="metric-name" :title="page.title ? `${page.url}｜${page.title}` : page.url">
              {{ page.title || page.url }}
            </div>
            <div class="metric-cell">
              <span class="metric-label">DOM 节点</span>
              {{ page.domNodes.toLocaleString() }}
            </div>
            <div class="metric-cell">
              <span class="metric-label">JS 堆</span>
              {{ formatMemory(page.jsHeapUsedBytes) }}
            </div>
            <div class="metric-cell">
              <span class="metric-label">CPU</span>
              {{ page.cpuPercent.toFixed(2) }}%
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chart-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 13px;
  margin-bottom: 13px;
}

.chart-card {
  margin-bottom: 0;
  display: flex;
  flex-direction: column;
}

.chart-caption {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.chart-title {
  font-size: 12px;
  font-weight: 650;
  color: var(--lb-text);
}

.chart-sub {
  font-size: 10px;
  color: var(--lb-muted);
  margin-top: 3px;
}

.chart-value {
  font-size: 17px;
  font-weight: 650;
  color: var(--lb-text);
  font-variant-numeric: tabular-nums;
}

.chart-body {
  padding: 12px 17px 15px;
}

.chart-canvas {
  display: block;
  width: 100%;
  height: 150px;
}

.metric-row {
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 11px 0;
  border-bottom: 1px solid #282b34;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.metric-row:last-child {
  border-bottom: 0;
}

.metric-group {
  border-bottom: 1px solid #282b34;
  padding: 4px 0;
}

.metric-group:last-child {
  border-bottom: 0;
}

.metric-group .metric-row {
  border-bottom: 0;
}

.metric-page {
  padding: 7px 0;
}

.metric-page .metric-name {
  padding-left: 14px;
  font-weight: 400;
  color: var(--lb-muted);
}

.metric-name {
  flex: 1;
  min-width: 0;
  color: #d8dae3;
  font-weight: 550;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.metric-cell {
  flex: none;
  width: 150px;
  color: var(--lb-text);
  text-align: right;
}

.metric-label {
  display: block;
  font-size: 10px;
  color: var(--lb-muted);
  font-weight: 400;
  margin-bottom: 2px;
}

.metric-empty {
  padding: 22px 0;
  color: var(--lb-subtle);
  font-size: 11px;
}
</style>
