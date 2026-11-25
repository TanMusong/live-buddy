<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import type { MonitorInstance } from '@livebuddy/shared'
import { api } from '@/api/client'
import { useAppStore } from '@/stores/app'
import { useLoginStore } from '@/stores/login'
import { openRoom, roomLabel } from '@/utils/room'
import CreateInstanceDialog from '@/components/CreateInstanceDialog.vue'
import LoginQrDialog from '@/components/LoginQrDialog.vue'

const store = useAppStore()
const loginStore = useLoginStore()
const router = useRouter()

const loginVisible = ref(false)
const createVisible = ref(false)

// 工具栏：状态 Tab / 搜索 / 平台筛选
const statusTab = ref<'all' | 'running' | 'paused'>('all')
const search = ref('')
const platformFilter = ref('')

onMounted(() => {
  void store.refresh()
  void store.loadPlatforms()
})

const totalCount = computed(() => store.instances.length)
/** 概览口径（语义对齐）：执行中 = 运行且直播中；待机 = 运行且未开播 */
const executingCount = computed(
  () => store.instances.filter((i) => i.runStatus === 'running' && i.liveStatus === 'live').length
)
const standbyCount = computed(
  () => store.instances.filter((i) => i.runStatus === 'running' && i.liveStatus !== 'live').length
)

const filteredInstances = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  return store.instances.filter((instance) => {
    if (statusTab.value === 'running' && instance.runStatus !== 'running') {
      return false
    }
    // 暂停与已停止语义一致，同属「已暂停」筛选
    if (
      statusTab.value === 'paused' &&
      instance.runStatus !== 'paused' &&
      instance.runStatus !== 'stopped'
    ) {
      return false
    }
    if (platformFilter.value && instance.platform !== platformFilter.value) {
      return false
    }
    if (
      keyword &&
      !instance.name.toLowerCase().includes(keyword) &&
      !instance.roomId.includes(keyword)
    ) {
      return false
    }
    return true
  })
})

/** 实例状态 = 运行状态 × 开播状态 的组合语义 */
interface StatusView {
  label: string
  dot: string
  desc: string
}

function statusOf(instance: MonitorInstance): StatusView {
  switch (instance.runStatus) {
    case 'initializing':
      return { label: '初始化中', dot: 'blue-dot', desc: '' }
    case 'created':
      return { label: '未登录', dot: 'blue-dot', desc: '待扫码登录' }
    case 'logging_in':
      return { label: '未登录', dot: 'blue-dot', desc: '扫码登录中' }
    // 暂停/停止：暂停整个实例（释放页面会话并停止定时刷新），不按开播状态区分
    case 'paused':
    case 'stopped':
      return instance.pausedBy === 'host'
        ? { label: '主播暂停', dot: 'red-dot', desc: '' }
        : { label: '暂停', dot: 'gray-dot', desc: '' }
    case 'running':
      return instance.liveStatus === 'live'
        ? { label: '正在执行', dot: 'green-dot', desc: instance.roomTitle || '已连接' }
        : { label: '待机', dot: 'amber-dot', desc: '等待开播' }
    case 'login_expired':
      return { label: '登录失效', dot: 'red-dot', desc: '需重新登录' }
    case 'error':
      return { label: '错误', dot: 'red-dot', desc: '执行异常' }
    default:
      return { label: '已停止', dot: 'gray-dot', desc: '' }
  }
}

/** 列表项唯一按钮：按运行状态给出登录 / 登录中（禁用） / 暂停 / 恢复 */
interface StateAction {
  label: string
  icon: string
  kind: 'login' | 'pause' | 'resume' | 'none'
  disabled: boolean
}

function stateAction(runStatus: string): StateAction {
  switch (runStatus) {
    case 'initializing':
      return { label: '登录', icon: 'fa-right-to-bracket', kind: 'none', disabled: true }
    case 'created':
    case 'login_expired':
      return { label: '登录', icon: 'fa-right-to-bracket', kind: 'login', disabled: false }
    case 'logging_in':
      return { label: '登录中', icon: 'fa-hourglass-half', kind: 'none', disabled: true }
    case 'running':
      return { label: '暂停', icon: 'fa-pause', kind: 'pause', disabled: false }
    case 'paused':
    case 'error':
    case 'stopped':
      return { label: '恢复', icon: 'fa-play', kind: 'resume', disabled: false }
    default:
      return { label: '登录', icon: 'fa-right-to-bracket', kind: 'login', disabled: false }
  }
}

/** 已加载成功的主播头像（未就绪时显示平台图标） */
const avatarLoaded = ref<Record<string, boolean>>({})

/** 头像缓存版本：实例列表刷新时递增，驱动 <img> 重新取图（头像可能在刷新前一刻才缓存好） */
const avatarVersion = ref(0)
watch(
  () => store.instances,
  () => {
    avatarVersion.value += 1
  }
)

function platformIconUrl(platform: string): string {
  return `/platforms/${platform}-64.png`
}

function platformMiniUrl(platform: string): string {
  return `/platforms/${platform}-32.png`
}

/** 主播头像（后端代理下载，前端不直接请求平台 URL；登录前即可缓存，失败回退平台图标） */
function avatarUrl(instanceId: string): string {
  return `/api/instances/${instanceId}/avatar?v=${avatarVersion.value}`
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('zh-CN', { hour12: false })
}

function onPlatformFilter(command: string): void {
  platformFilter.value = command
}

function openConfig(instance: MonitorInstance): void {
  void router.push(`/instances/${instance.id}`)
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

function onStateAction(instance: MonitorInstance): void {
  const action = stateAction(instance.runStatus)
  if (action.kind === 'login') {
    void openLogin(instance.id)
  } else if (action.kind === 'pause') {
    void changeRunState(instance.id, 'pause')
  } else if (action.kind === 'resume') {
    void changeRunState(instance.id, 'resume')
  }
}

async function changeRunState(id: string, op: 'pause' | 'resume'): Promise<void> {
  try {
    if (op === 'pause') {
      await api.pauseInstance(id)
    } else {
      await api.resumeInstance(id)
    }
    await store.refresh()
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
        <i class="fa-solid fa-plus"></i>
        创建实例
      </button>
    </div>

    <div class="overview">
      <div class="metric">
        <div class="metric-icon">
          <i class="fa-solid fa-table-list"></i>
        </div>
        <div>
          <div class="metric-label">实例总数</div>
          <div class="metric-value">{{ totalCount }} <span class="metric-note">个实例</span></div>
        </div>
      </div>
      <div class="metric">
        <div class="metric-icon green">
          <i class="fa-solid fa-circle-check"></i>
        </div>
        <div>
          <div class="metric-label">执行中</div>
          <div class="metric-value">
            {{ executingCount }}
            <span class="metric-note">正常执行</span>
          </div>
        </div>
      </div>
      <div class="metric">
        <div class="metric-icon amber">
          <i class="fa-solid fa-circle-pause"></i>
        </div>
        <div>
          <div class="metric-label">待机</div>
          <div class="metric-value">
            {{ standbyCount }}
            <span class="metric-note">等待开播</span>
          </div>
        </div>
      </div>
    </div>

    <div class="section-head">
      <div class="section-title">
        我的实例 <span class="section-count">{{ filteredInstances.length }}</span>
      </div>
    </div>

    <div class="toolbar">
      <div class="tabs">
        <div class="tab" :class="{ selected: statusTab === 'all' }" @click="statusTab = 'all'">
          全部实例
        </div>
        <div
          class="tab"
          :class="{ selected: statusTab === 'running' }"
          @click="statusTab = 'running'"
        >
          运行中
        </div>
        <div
          class="tab"
          :class="{ selected: statusTab === 'paused' }"
          @click="statusTab = 'paused'"
        >
          已暂停
        </div>
      </div>
      <div class="toolbar-right">
        <div class="search">
          <i class="fa-solid fa-magnifying-glass"></i>
          <input v-model="search" type="text" placeholder="搜索实例名称或房间号" />
        </div>
        <el-dropdown @command="onPlatformFilter">
          <button class="filter-btn" :class="{ active: platformFilter }">
            <i class="fa-solid fa-filter"></i>
            {{ platformFilter ? store.platformName(platformFilter) : '筛选' }}
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="">全部平台</el-dropdown-item>
              <el-dropdown-item v-for="p in store.platforms" :key="p.id" :command="p.id">
                {{ p.displayName }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>

    <div v-if="filteredInstances.length === 0" class="empty-panel">
      {{
        store.instances.length === 0
          ? '暂无监控实例，点击「创建实例」开始'
          : '没有符合筛选条件的实例'
      }}
    </div>

    <div class="instance-list">
      <article
        v-for="instance in filteredInstances"
        :key="instance.id"
        class="instance"
        @click="openConfig(instance)"
      >
        <div class="instance-main">
          <div class="platform-icon">
            <img class="platform-img" :src="platformIconUrl(instance.platform)" alt="平台图标" />
            <img
              class="platform-img avatar-img"
              :class="{ visible: avatarLoaded[instance.id] }"
              :src="avatarUrl(instance.id)"
              alt="主播头像"
              @load="avatarLoaded[instance.id] = true"
              @error="avatarLoaded[instance.id] = false"
            />
          </div>
          <div class="instance-text">
            <div class="instance-name">{{ instance.name }}</div>
            <div class="instance-sub">
              <img class="platform-mini" :src="platformMiniUrl(instance.platform)" alt="" />
              {{ store.platformName(instance.platform) }} ·
              <a class="room-link" @click.stop="openRoom(instance.roomId)">
                {{ roomLabel(instance.roomId) }}
              </a>
            </div>
          </div>
        </div>

        <div class="status-col">
          <div class="status">
            <span class="dot" :class="statusOf(instance).dot"></span>
            {{ statusOf(instance).label }}
          </div>
          <div class="status-desc">{{ statusOf(instance).desc }}</div>
        </div>

        <div class="activity">
          登录账号
          <strong>{{ instance.loginUsername || '未登录' }}</strong>
        </div>

        <div class="instance-actions">
          <button
            class="lb-action primary"
            :disabled="stateAction(instance.runStatus).disabled"
            @click.stop="onStateAction(instance)"
          >
            <i class="fa-solid" :class="stateAction(instance.runStatus).icon"></i>
            {{ stateAction(instance.runStatus).label }}
          </button>
        </div>
      </article>
    </div>

    <section class="panel">
      <div class="panel-head">
        <div class="panel-title">最近运行日志</div>
        <a class="view-all" @click="router.push('/logs')">查看全部</a>
      </div>
      <div v-if="store.logs.length === 0" class="log-empty">暂无日志</div>
      <div v-for="log in store.logs" :key="log.id" class="log-row">
        <div class="log-time">{{ formatTime(log.createdAt) }}</div>
        <div class="log-message">
          <em>{{ log.instanceName }}</em> · {{ log.message }}
        </div>
      </div>
    </section>

    <CreateInstanceDialog v-model="createVisible" @created="(inst) => openLogin(inst.id)" />
    <LoginQrDialog
      v-model="loginVisible"
      @retry="retryLogin"
      @succeeded="store.refresh()"
      @cancelled="store.refresh()"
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

.lb-btn svg,
.lb-btn i {
  font-size: 12px;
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

.metric-icon i {
  font-size: 17px;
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

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  gap: 12px;
}

.tabs {
  display: flex;
  gap: 4px;
  background: #171a20;
  border: 1px solid var(--lb-border-soft);
  padding: 3px;
  border-radius: 8px;
}

.tab {
  padding: 6px 11px;
  color: #8e94a1;
  font-size: 11px;
  border-radius: 6px;
  cursor: pointer;
  user-select: none;
}

.tab:hover {
  color: var(--lb-text);
}

.tab.selected {
  color: #e4e2ff;
  background: #292638;
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.search {
  width: 208px;
  border: 1px solid #2b3039;
  background: #171a20;
  border-radius: 8px;
  height: 32px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  color: #747b88;
  font-size: 11px;
}

.search i {
  font-size: 12px;
}

.search svg {
  width: 14px;
  height: 14px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.8;
  flex-shrink: 0;
}

.search input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  outline: none;
  color: var(--lb-text);
  font-size: 11px;
  font-family: inherit;
}

.search input::placeholder {
  color: #747b88;
}

.filter-btn {
  height: 32px;
  border: 1px solid #2b3039;
  background: #171a20;
  border-radius: 8px;
  padding: 0 10px;
  color: #a2a8b3;
  font-size: 11px;
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  font-family: inherit;
}

.filter-btn i {
  font-size: 11px;
}

.filter-btn svg {
  width: 13px;
  height: 13px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.7;
}

.filter-btn:hover,
.filter-btn.active {
  color: var(--lb-text);
  border-color: #3a3556;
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
  cursor: pointer;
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
  position: relative;
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  border-radius: 11px;
  overflow: hidden;
  background: #242a31;
}

.platform-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

/* 主播头像加载成功后淡入替换平台图标 */
.avatar-img {
  position: absolute;
  inset: 0;
  opacity: 0;
  transition: opacity 0.2s;
}

.avatar-img.visible {
  opacity: 1;
}

.platform-mini {
  width: 14px;
  height: 14px;
  border-radius: 3px;
  vertical-align: -2px;
  margin-right: 4px;
  object-fit: cover;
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
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.lb-action i {
  font-size: 10px;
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

.panel {
  border: 1px solid var(--lb-border);
  background: var(--lb-panel);
  border-radius: var(--lb-radius);
  padding: 16px 17px;
  margin-top: 21px;
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 13px;
}

.panel-title {
  font-size: 12px;
  font-weight: 600;
}

.view-all {
  color: #a99fff;
  font-size: 11px;
  cursor: pointer;
  text-decoration: none;
}

.view-all:hover {
  text-decoration: underline;
}

.log-empty {
  color: var(--lb-subtle);
  font-size: 11px;
  padding: 10px 0;
}

.log-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 7px 0;
  border-bottom: 1px solid #242831;
  font-size: 10px;
}

.log-row:last-child {
  border-bottom: 0;
}

.log-time {
  color: #69717d;
  font-variant-numeric: tabular-nums;
  flex: 0 0 48px;
}

.log-message {
  color: #aeb4bf;
  line-height: 1.45;
}

.log-message em {
  color: #d1d5dd;
  font-style: normal;
}
</style>
