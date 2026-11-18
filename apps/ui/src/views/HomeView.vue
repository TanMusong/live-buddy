<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { MonitorInstance } from '@livebuddy/shared'
import { useAppStore } from '@/stores/app'
import { useLoginStore } from '@/stores/login'
import CreateInstanceDialog from '@/components/CreateInstanceDialog.vue'
import LoginQrDialog from '@/components/LoginQrDialog.vue'
import InstanceConfigDialog from '@/components/config/InstanceConfigDialog.vue'

const store = useAppStore()
const loginStore = useLoginStore()

const createVisible = ref(false)
const loginVisible = ref(false)
const configVisible = ref(false)
const configInstance = ref<MonitorInstance | null>(null)

onMounted(() => {
  void store.refresh()
  void store.loadPlatforms()
})

const totalCount = computed(() => store.instances.length)
const runningCount = computed(() => store.instances.filter((i) => i.runStatus === 'running').length)
const pausedCount = computed(() => store.instances.filter((i) => i.runStatus === 'paused').length)

const statusMap: Record<string, { label: string; dot: string }> = {
  created: { label: '未登录', dot: 'gray-dot' },
  logging_in: { label: '登录中', dot: 'blue-dot' },
  running: { label: '监控运行中', dot: 'green-dot' },
  paused: { label: '已暂停', dot: 'amber-dot' },
  login_expired: { label: '登录失效', dot: 'red-dot' },
  error: { label: '运行异常', dot: 'red-dot' },
  stopped: { label: '已停止', dot: 'gray-dot' }
}

const liveMap: Record<string, string> = {
  live: '直播中',
  offline: '未开播',
  unknown: '开播状态未知'
}

function statusOf(instance: MonitorInstance): { label: string; dot: string } {
  return statusMap[instance.runStatus] ?? { label: instance.runStatus, dot: 'gray-dot' }
}

function platformIcon(platform: string): string {
  return platform === 'douyin' ? '♪' : platform.slice(0, 1).toUpperCase()
}

function platformIconClass(platform: string): string {
  return platform === 'douyin' ? 'platform-douyin' : 'platform-generic'
}

function canLogin(runStatus: string): boolean {
  // logging_in 也允许点击：重新唤起二维码弹窗（重发新码）
  return (
    runStatus === 'created' ||
    runStatus === 'logging_in' ||
    runStatus === 'login_expired' ||
    runStatus === 'error'
  )
}

function openConfig(instance: MonitorInstance): void {
  configInstance.value = instance
  configVisible.value = true
}

async function openLogin(instanceId: string): Promise<void> {
  loginStore.openFor(instanceId)
  loginVisible.value = true
  try {
    await store.startLogin(instanceId)
  } catch (e) {
    loginStore.status = 'failed'
    loginStore.message = e instanceof Error ? e.message : String(e)
  }
}

function retryLogin(): void {
  const id = loginStore.activeInstanceId
  if (id) {
    void openLogin(id)
  }
}

async function removeInstance(id: string, name: string): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `确认删除实例「${name}」？其浏览器 Profile 会一并关闭。`,
      '删除实例',
      {
        type: 'warning'
      }
    )
  } catch {
    return
  }
  try {
    await store.removeInstance(id)
    ElMessage.success('实例已删除')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1 class="title">直播实例</h1>
        <div class="subtitle">管理直播间连接与自动化运行状态</div>
      </div>
      <button class="lb-btn lb-btn-primary" @click="createVisible = true">
        <svg viewBox="0 0 24 24">
          <path d="M12 5v14M5 12h14" />
        </svg>
        创建实例
      </button>
    </div>

    <div class="overview">
      <div class="metric">
        <div class="metric-icon">
          <svg viewBox="0 0 24 24">
            <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
            <path d="M8 8h8M8 12h5" />
          </svg>
        </div>
        <div>
          <div class="metric-label">实例总数</div>
          <div class="metric-value">
            {{ String(totalCount).padStart(2, '0') }} <span class="metric-note">个实例</span>
          </div>
        </div>
      </div>
      <div class="metric">
        <div class="metric-icon green">
          <svg viewBox="0 0 24 24">
            <path d="M5 12.5 9.2 17 19 7" />
          </svg>
        </div>
        <div>
          <div class="metric-label">运行中</div>
          <div class="metric-value">
            {{ String(runningCount).padStart(2, '0') }}
            <span class="metric-note">正常运行</span>
          </div>
        </div>
      </div>
      <div class="metric">
        <div class="metric-icon amber">
          <svg viewBox="0 0 24 24">
            <path d="M9 8v8M15 8v8" />
            <circle cx="12" cy="12" r="9" />
          </svg>
        </div>
        <div>
          <div class="metric-label">已暂停</div>
          <div class="metric-value">
            {{ String(pausedCount).padStart(2, '0') }}
            <span class="metric-note">等待恢复</span>
          </div>
        </div>
      </div>
    </div>

    <div class="section-head">
      <div class="section-title">
        我的实例 <span class="section-count">{{ totalCount }}</span>
      </div>
      <div class="section-meta">状态自动更新</div>
    </div>

    <div v-if="store.instances.length === 0" class="empty-panel">
      暂无监控实例，点击「创建实例」开始
    </div>

    <div class="instance-list">
      <article v-for="instance in store.instances" :key="instance.id" class="instance">
        <div class="instance-main">
          <div class="platform-icon" :class="platformIconClass(instance.platform)">
            {{ platformIcon(instance.platform) }}
          </div>
          <div class="instance-text">
            <div class="instance-name">{{ instance.name }}</div>
            <div class="instance-sub">
              {{ store.platformName(instance.platform) }} · {{ instance.roomUrl }}
            </div>
          </div>
        </div>

        <div class="status-col">
          <div class="status">
            <span class="dot" :class="statusOf(instance).dot"></span>
            {{ statusOf(instance).label }}
          </div>
          <div class="status-desc">{{ liveMap[instance.liveStatus] ?? instance.liveStatus }}</div>
        </div>

        <div class="activity">
          登录账号
          <strong>{{ instance.loginUsername || '未登录' }}</strong>
        </div>

        <div class="instance-actions">
          <button
            v-if="canLogin(instance.runStatus)"
            class="lb-action primary"
            @click="openLogin(instance.id)"
          >
            登录
          </button>
          <button class="lb-action" @click="openConfig(instance)">配置</button>
          <button class="lb-action" @click="removeInstance(instance.id, instance.name)">
            删除
          </button>
        </div>
      </article>
    </div>

    <CreateInstanceDialog v-model="createVisible" @created="store.refresh()" />
    <LoginQrDialog v-model="loginVisible" @retry="retryLogin" @succeeded="store.refresh()" />
    <InstanceConfigDialog
      v-model="configVisible"
      :instance="configInstance"
      @saved="store.refresh()"
    />
  </div>
</template>

<style scoped>
.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 24px;
}

.title {
  margin: 0;
  font-size: 23px;
  font-weight: 650;
  letter-spacing: -0.4px;
}

.subtitle {
  margin-top: 7px;
  font-size: 12px;
  color: var(--lb-muted);
}

.lb-btn {
  border: 1px solid #363a45;
  background: #20232a;
  border-radius: 9px;
  padding: 9px 13px;
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: #d7dae2;
  cursor: pointer;
  font-family: inherit;
}

.lb-btn svg {
  width: 15px;
  height: 15px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.8;
}

.lb-btn-primary {
  background: var(--lb-accent-strong);
  border-color: var(--lb-accent-strong);
  color: #fff;
  box-shadow: 0 5px 16px rgba(110, 94, 220, 0.18);
}

.lb-btn-primary:hover {
  filter: brightness(1.08);
}

.overview {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 13px;
  margin-bottom: 23px;
}

.metric {
  background: var(--lb-panel);
  border: 1px solid var(--lb-border);
  border-radius: 11px;
  padding: 15px 17px;
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 82px;
}

.metric-icon {
  width: 35px;
  height: 35px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: var(--lb-accent-soft);
  color: #9e94ff;
}

.metric-icon.green {
  color: var(--lb-green);
  background: var(--lb-green-soft);
}

.metric-icon.amber {
  color: var(--lb-amber);
  background: var(--lb-amber-soft);
}

.metric-icon svg {
  width: 17px;
  height: 17px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.7;
}

.metric-label {
  color: var(--lb-muted);
  font-size: 11px;
}

.metric-value {
  margin-top: 5px;
  font-size: 20px;
  font-weight: 650;
  letter-spacing: -0.3px;
}

.metric-note {
  font-size: 10px;
  color: var(--lb-subtle);
  margin-left: 7px;
  font-weight: 400;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 3px 0 12px;
}

.section-title {
  font-size: 13px;
  font-weight: 600;
}

.section-count {
  color: #737a86;
  font-weight: 400;
  margin-left: 6px;
}

.section-meta {
  font-size: 11px;
  color: var(--lb-muted);
}

.empty-panel {
  border: 1px solid var(--lb-border);
  background: var(--lb-panel);
  border-radius: var(--lb-radius);
  padding: 36px;
  text-align: center;
  color: var(--lb-muted);
  font-size: 12px;
}

.instance-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.instance {
  background: var(--lb-panel);
  border: 1px solid var(--lb-border);
  border-radius: var(--lb-radius);
  padding: 15px 17px;
  display: grid;
  grid-template-columns: minmax(230px, 1.45fr) minmax(150px, 0.8fr) minmax(150px, 0.85fr) auto;
  align-items: center;
  gap: 14px;
  transition:
    border-color 0.15s,
    background 0.15s;
}

.instance:hover {
  border-color: #383e49;
  background: var(--lb-panel-hover);
}

.instance-main {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.platform-icon {
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  font-size: 16px;
  font-weight: 700;
}

.platform-douyin {
  background: #242a31;
  color: #f2f4f6;
}

.platform-generic {
  background: #282b3c;
  color: #8ba9ff;
}

.instance-text {
  min-width: 0;
}

.instance-name {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.instance-sub {
  margin-top: 5px;
  color: #858c98;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.status-col {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.status {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: #d0d4dc;
}

.status .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  box-shadow: none;
}

.green-dot {
  background: var(--lb-green);
}

.amber-dot {
  background: var(--lb-amber);
}

.red-dot {
  background: var(--lb-red);
}

.blue-dot {
  background: var(--lb-blue);
}

.gray-dot {
  background: #69717e;
}

.status-desc {
  font-size: 10px;
  color: #777e8a;
}

.activity {
  color: #858c98;
  font-size: 11px;
}

.activity strong {
  color: #c2c6ce;
  font-weight: 500;
  margin-left: 4px;
}

.instance-actions {
  display: flex;
  align-items: center;
  gap: 7px;
}

.lb-action {
  border: 1px solid #303540;
  background: #22252d;
  border-radius: 7px;
  padding: 7px 10px;
  color: #b8bdc7;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
  font-family: inherit;
}

.lb-action:hover {
  background: var(--lb-panel-hover);
  color: var(--lb-text);
}

.lb-action.primary {
  color: #c6c0ff;
  background: #29263b;
  border-color: #3a3556;
}

.lb-action.primary:hover {
  background: #322e4a;
}
</style>
