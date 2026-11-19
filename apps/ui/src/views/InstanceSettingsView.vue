<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { AppSettings, LogRecord, MonitorInstance, PromptTemplate } from '@livebuddy/shared'
import {
  createDefaultDouyinConfig,
  douyinConfigSchema,
  isAiConfigured,
  type DouyinPlatformConfig
} from '@livebuddy/shared'
import { api } from '@/api/client'
import { onLiveEvent } from '@/api/ws'
import { useAppStore } from '@/stores/app'
import { useLoginStore } from '@/stores/login'
import { openRoom, roomLabel } from '@/utils/room'
import LoginQrDialog from '@/components/LoginQrDialog.vue'
import MessageGroupFields from '@/components/config/MessageGroupFields.vue'
import TemplateListEditor from '@/components/config/TemplateListEditor.vue'

type SectionId = 'basic' | 'welcome' | 'like' | 'giftThanks' | 'rotation' | 'dialogue'

const route = useRoute()
const router = useRouter()
const store = useAppStore()
const loginStore = useLoginStore()

const instance = ref<MonitorInstance | null>(null)
const config = ref<DouyinPlatformConfig | null>(null)
const settings = ref<AppSettings | null>(null)
const baseline = ref('')
const active = ref<SectionId>('basic')
const saving = ref(false)
/** 基础设置中的实例名称（展示与持久化分离：数据存储一律以实例 id 命名） */
const nameInput = ref('')
/** 基础设置中的刷新间隔（分钟，必须为 ≥1 的整数；保存时换算为秒） */
const refreshMin = ref(1)
/** 标题下横向标签：配置（自动化设置）/ 事件（启用功能捕获）/ 日志 */
const tab = ref<'config' | 'events' | 'logs'>('config')
const logs = ref<LogRecord[]>([])
const eventLogs = ref<LogRecord[]>([])
/** 事件功能筛选（选项常驻，与功能是否开启无关） */
type EventFilter = 'all' | 'welcome' | 'like' | 'giftThanks' | 'dialogue'
const eventFilter = ref<EventFilter>('all')
const eventFilterOptions: { value: EventFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'welcome', label: '欢迎' },
  { value: 'like', label: '点赞' },
  { value: 'giftThanks', label: '感谢礼物' },
  { value: 'dialogue', label: '对话' }
]
const eventFilterPrefix: Record<Exclude<EventFilter, 'all'>, string> = {
  welcome: '【进入事件】',
  like: '【点赞事件】',
  giftThanks: '【礼物事件】',
  dialogue: '【对话事件】'
}
const filteredEvents = computed(() => {
  if (eventFilter.value === 'all') {
    return eventLogs.value
  }
  const prefix = eventFilterPrefix[eventFilter.value]
  return eventLogs.value.filter((log) => log.message.startsWith(prefix))
})
const loginVisible = ref(false)

const sections = [
  {
    group: '实例',
    items: [{ id: 'basic' as const, label: '基础', icon: 'fa-solid fa-circle-info' }]
  },
  {
    group: '自动化',
    items: [
      { id: 'welcome' as const, label: '欢迎消息', icon: 'fa-solid fa-face-smile' },
      { id: 'like' as const, label: '点赞消息', icon: 'fa-solid fa-heart' },
      { id: 'giftThanks' as const, label: '感谢礼物消息', icon: 'fa-solid fa-gift' },
      { id: 'rotation' as const, label: '轮播消息', icon: 'fa-solid fa-rotate' },
      { id: 'dialogue' as const, label: '对话', icon: 'fa-solid fa-comment-dots' }
    ]
  }
]

const aiConfigured = computed(() => (settings.value ? isAiConfigured(settings.value) : false))
const dirty = computed(() => {
  if (!config.value) {
    return false
  }
  return (
    JSON.stringify({
      config: config.value,
      name: nameInput.value,
      refreshMin: refreshMin.value
    }) !== baseline.value
  )
})

const runStatus = computed(() => instance.value?.runStatus ?? 'created')
const isInitializing = computed(() => runStatus.value === 'initializing')
const canLogin = computed(
  () => runStatus.value === 'created' || runStatus.value === 'login_expired'
)
const isLoggingIn = computed(() => runStatus.value === 'logging_in')
const canPause = computed(() => runStatus.value === 'running')
const canResume = computed(
  () => runStatus.value === 'paused' || runStatus.value === 'error' || runStatus.value === 'stopped'
)
/** 已登录（可注销登录）：登录按钮之外的状态 */
const canLogout = computed(
  () =>
    runStatus.value === 'running' ||
    runStatus.value === 'paused' ||
    runStatus.value === 'error' ||
    runStatus.value === 'stopped'
)

const promptTemplates = computed<PromptTemplate[]>(() => {
  if (!settings.value) {
    return []
  }
  switch (active.value) {
    case 'welcome':
      return settings.value.prompts.welcome
    case 'like':
      return settings.value.prompts.like
    case 'giftThanks':
      return settings.value.prompts.giftThanks
    case 'dialogue':
      return settings.value.prompts.reply
    default:
      return []
  }
})

onMounted(() => {
  void load()
})

async function load(): Promise<void> {
  try {
    await store.refresh()
    instance.value = store.instances.find((i) => i.id === route.params.id) ?? null
    if (!instance.value) {
      ElMessage.error('实例不存在')
      void router.push('/')
      return
    }
    const [result, appSettings] = await Promise.all([
      api.getInstanceConfig(instance.value.id),
      api.getSettings()
    ])
    settings.value = appSettings
    config.value = normalizeConfig(result.config as DouyinPlatformConfig | null)
    nameInput.value = instance.value.name
    refreshMin.value = Math.max(1, Math.round(instance.value.refreshIntervalSec / 60))
    baseline.value = JSON.stringify({
      config: config.value,
      name: nameInput.value,
      refreshMin: refreshMin.value
    })
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

async function loadLogs(): Promise<void> {
  if (!instance.value) {
    return
  }
  try {
    logs.value = await api.listInstanceLogs(instance.value.id, 50, 'lifecycle')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

/** 事件标签：已开启功能捕获到的事件日志 */
async function loadEvents(): Promise<void> {
  if (!instance.value) {
    return
  }
  try {
    eventLogs.value = await api.listInstanceLogs(instance.value.id, 100, 'event')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

/** 捕获事件实时进事件标签（仅当前实例、事件标签激活时刷新） */
const stopLiveEvents = onLiveEvent((event) => {
  if (
    tab.value === 'events' &&
    event.instanceId === instance.value?.id &&
    (event.kind === 'viewer.joined' ||
      event.kind === 'like.received' ||
      event.kind === 'gift.received' ||
      event.kind === 'chat.message')
  ) {
    void loadEvents()
  }
})
onUnmounted(() => stopLiveEvents())

/** 兼容旧配置（personality/prompt 字段已被 promptTemplateId 取代） */
function normalizeConfig(raw: DouyinPlatformConfig | null): DouyinPlatformConfig {
  const defaults = createDefaultDouyinConfig()
  if (!raw) {
    return defaults
  }
  const parsed = douyinConfigSchema.safeParse({
    ...defaults,
    ...raw,
    welcome: { ...defaults.welcome, ...raw.welcome },
    like: { ...defaults.like, ...raw.like },
    giftThanks: { ...defaults.giftThanks, ...raw.giftThanks },
    rotation: { ...defaults.rotation, ...raw.rotation },
    dialogue: { ...defaults.dialogue, ...raw.dialogue }
  })
  return parsed.success ? parsed.data : defaults
}

async function save(): Promise<boolean> {
  if (!instance.value || !config.value) {
    return false
  }
  if (!Number.isInteger(refreshMin.value) || refreshMin.value < 1) {
    ElMessage.error('刷新间隔必须是不小于 1 的整数（分钟）')
    return false
  }
  const parsed = douyinConfigSchema.safeParse(config.value)
  if (!parsed.success) {
    ElMessage.error(parsed.error.issues[0]?.message ?? '配置校验失败')
    return false
  }
  saving.value = true
  try {
    await api.updateInstanceConfig(instance.value.id, parsed.data)
    instance.value = await api.updateInstanceBasics(instance.value.id, {
      name: nameInput.value,
      refreshIntervalSec: refreshMin.value * 60
    })
    baseline.value = JSON.stringify({
      config: config.value,
      name: nameInput.value,
      refreshMin: refreshMin.value
    })
    ElMessage.success('配置已保存')
    return true
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
    return false
  } finally {
    saving.value = false
  }
}

/** 有未保存更改时提示保存 / 不保存 / 取消；返回是否继续 */
async function confirmLeave(): Promise<boolean> {
  if (!dirty.value) {
    return true
  }
  let action: 'save' | 'skip' | 'abort'
  try {
    await ElMessageBox.confirm('有未保存的配置，是否保存？', '未保存的更改', {
      distinguishCancelAndClose: true,
      confirmButtonText: '保存',
      cancelButtonText: '不保存',
      type: 'warning'
    })
    action = 'save'
  } catch (e) {
    action = e === 'cancel' ? 'skip' : 'abort'
  }
  if (action === 'abort') {
    return false
  }
  return action === 'skip' ? true : save()
}

/* 页内切换（左导航/横向标签）不丢失编辑，不提示；离开本页才提示 */
onBeforeRouteLeave(async () => confirmLeave())

function switchSection(id: SectionId): void {
  active.value = id
}

function switchTab(next: 'config' | 'events' | 'logs'): void {
  if (next === tab.value) {
    return
  }
  tab.value = next
  if (next === 'events') {
    void loadEvents()
  } else if (next === 'logs') {
    void loadLogs()
  }
}

async function discard(): Promise<void> {
  await load()
  ElMessage.info('已放弃未保存的更改')
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('zh-CN', { hour12: false })
}

/** 事件行图标：按功能分类 */
function eventIcon(message: string): string {
  if (message.startsWith('【进入事件】')) return 'fa-face-smile'
  if (message.startsWith('【点赞事件】')) return 'fa-heart'
  if (message.startsWith('【礼物事件】')) return 'fa-gift'
  if (message.startsWith('【对话事件】')) return 'fa-comment-dots'
  return 'fa-circle-dot'
}

/** 日志行图标：按级别 */
function logIcon(level: string): string {
  if (level === 'warn') return 'fa-triangle-exclamation'
  if (level === 'error') return 'fa-circle-xmark'
  return 'fa-circle-info'
}

/** 对话模块开关：AI 不可用时启用即回落 webhook */
function toggleDialogue(): void {
  if (!config.value) {
    return
  }
  config.value.dialogue.enabled = !config.value.dialogue.enabled
  if (config.value.dialogue.enabled && !aiConfigured.value) {
    config.value.dialogue.trigger = 'webhook'
  }
}

async function openLogin(): Promise<void> {
  if (!instance.value) {
    return
  }
  const id = instance.value.id
  loginStore.openFor(id)
  loginVisible.value = true
  try {
    await store.startLogin(id)
  } catch (e) {
    loginStore.status = 'failed'
    loginStore.message = e instanceof Error ? e.message : String(e)
  }
}

/** 注销登录：点击逻辑暂不实现 */
function logout(): void {
  /* 待实现 */
}

async function pauseInstance(): Promise<void> {
  if (!instance.value) {
    return
  }
  try {
    await api.pauseInstance(instance.value.id)
    await store.refresh()
    instance.value = store.instances.find((i) => i.id === route.params.id) ?? instance.value
    ElMessage.success('已暂停')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

async function resumeInstance(): Promise<void> {
  if (!instance.value) {
    return
  }
  try {
    await api.resumeInstance(instance.value.id)
    await store.refresh()
    instance.value = store.instances.find((i) => i.id === route.params.id) ?? instance.value
    ElMessage.success('已恢复运行')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

/** 登录成功后只刷新实例状态，避免覆盖未保存的配置编辑 */
async function onLoginSucceeded(): Promise<void> {
  await store.refresh()
  instance.value = store.instances.find((i) => i.id === route.params.id) ?? instance.value
}

async function removeInstance(): Promise<void> {
  if (!instance.value) {
    return
  }
  try {
    await ElMessageBox.confirm(
      `确认删除实例「${instance.value.name}」？其浏览器 Profile 会一并关闭。`,
      '删除实例',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  try {
    await store.removeInstance(instance.value.id)
    ElMessage.success('实例已删除')
    void router.push('/')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}
</script>

<template>
  <div v-if="instance && config" class="instance-page" :class="{ 'fill-mode': tab !== 'config' }">
    <div class="page-head">
      <div>
        <h1>{{ instance.name }}</h1>
        <p class="subtitle">
          {{ store.platformName(instance.platform) }} ·
          <a class="room-link" @click="openRoom(instance.roomId)">{{
            roomLabel(instance.roomId)
          }}</a>
        </p>
      </div>
      <div class="head-actions">
        <template v-if="isInitializing">
          <!-- 初始化中：仅显示不可点击的登录，隐藏删除/暂停等操作 -->
          <button class="lb-btn" disabled>登录</button>
        </template>
        <template v-else>
          <button v-if="canLogin" class="lb-btn lb-btn-primary" @click="openLogin">登录</button>
          <button v-else-if="isLoggingIn" class="lb-btn" disabled>登录中</button>
          <button v-if="canLogout" class="lb-btn" @click="logout">注销登录</button>
          <button v-if="canPause" class="lb-btn" @click="pauseInstance">暂停</button>
          <button v-if="canResume" class="lb-btn" @click="resumeInstance">恢复</button>
          <button class="lb-btn lb-btn-danger" @click="removeInstance">删除</button>
        </template>
      </div>
    </div>

    <div class="instance-tabs">
      <button
        class="instance-tab"
        :class="{ active: tab === 'config' }"
        @click="switchTab('config')"
      >
        配置
      </button>
      <button
        class="instance-tab"
        :class="{ active: tab === 'events' }"
        @click="switchTab('events')"
      >
        事件
      </button>
      <button class="instance-tab" :class="{ active: tab === 'logs' }" @click="switchTab('logs')">
        日志
      </button>
    </div>

    <div v-if="tab === 'config'" class="settings-layout">
      <aside class="settings-nav">
        <template v-for="(group, gi) in sections" :key="group.group">
          <div v-if="gi > 0" class="nav-divider"></div>
          <div class="group-label">{{ group.group }}</div>
          <div
            v-for="item in group.items"
            :key="item.id"
            class="snav"
            :class="{ active: active === item.id }"
            @click="switchSection(item.id)"
          >
            <i :class="item.icon"></i>
            {{ item.label }}
          </div>
        </template>
      </aside>

      <section class="settings-main">
        <template v-if="active === 'basic'">
          <div class="settings-card">
            <div class="card-body">
              <div class="setting-row">
                <div class="setting-copy"><div class="setting-title">实例名称</div></div>
                <div class="control">
                  <input v-model="nameInput" class="field" placeholder="实例名称" />
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy"><div class="setting-title">当前状态</div></div>
                <div class="control">
                  <span class="unit">{{ instance.runStatus }} / {{ instance.liveStatus }}</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy"><div class="setting-title">登录账号</div></div>
                <div class="control">
                  <span class="unit">{{ instance.loginUsername || '未登录' }}</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy"><div class="setting-title">刷新间隔</div></div>
                <div class="control">
                  <input
                    v-model.number="refreshMin"
                    class="field short"
                    type="number"
                    :min="1"
                    step="1"
                  />
                  <span class="unit">分钟</span>
                </div>
              </div>
            </div>
          </div>
        </template>

        <template v-else-if="active === 'welcome'">
          <div class="settings-card">
            <div class="card-head">
              <div>
                <h3>欢迎消息</h3>
                <p>观众进入直播间时自动发送</p>
              </div>
              <button
                class="toggle"
                :class="{ on: config.welcome.enabled }"
                :aria-pressed="config.welcome.enabled"
                @click="config.welcome.enabled = !config.welcome.enabled"
              ></button>
            </div>
            <div v-if="config.welcome.enabled" class="card-body">
              <MessageGroupFields
                v-model:group="config.welcome"
                :ai-configured="aiConfigured"
                :prompt-templates="promptTemplates"
                show-level
              />
            </div>
          </div>
        </template>

        <template v-else-if="active === 'like'">
          <div class="settings-card">
            <div class="card-head">
              <div>
                <h3>点赞消息</h3>
                <p>观众点赞时自动感谢</p>
              </div>
              <button
                class="toggle"
                :class="{ on: config.like.enabled }"
                :aria-pressed="config.like.enabled"
                @click="config.like.enabled = !config.like.enabled"
              ></button>
            </div>
            <div v-if="config.like.enabled" class="card-body">
              <MessageGroupFields
                v-model:group="config.like"
                :ai-configured="aiConfigured"
                :prompt-templates="promptTemplates"
              />
            </div>
          </div>
        </template>

        <template v-else-if="active === 'giftThanks'">
          <div class="settings-card">
            <div class="card-head">
              <div>
                <h3>感谢礼物消息</h3>
                <p>收到礼物时自动感谢</p>
              </div>
              <button
                class="toggle"
                :class="{ on: config.giftThanks.enabled }"
                :aria-pressed="config.giftThanks.enabled"
                @click="config.giftThanks.enabled = !config.giftThanks.enabled"
              ></button>
            </div>
            <div v-if="config.giftThanks.enabled" class="card-body">
              <MessageGroupFields
                v-model:group="config.giftThanks"
                :ai-configured="aiConfigured"
                :prompt-templates="promptTemplates"
              />
            </div>
          </div>
        </template>

        <template v-else-if="active === 'rotation'">
          <div class="settings-card">
            <div class="card-head">
              <div>
                <h3>轮播消息</h3>
                <p>按最少时间间隔或最少用户消息数自动触发</p>
              </div>
              <button
                class="toggle"
                :class="{ on: config.rotation.enabled }"
                :aria-pressed="config.rotation.enabled"
                @click="config.rotation.enabled = !config.rotation.enabled"
              ></button>
            </div>
            <div v-if="config.rotation.enabled" class="card-body">
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">间隔选项</div>
                  <div class="setting-desc">至少启用一项；两项同选时需同时满足</div>
                </div>
                <div class="control">
                  <el-checkbox v-model="config.rotation.byTime">时间</el-checkbox>
                  <el-checkbox v-model="config.rotation.byMessageCount">消息数</el-checkbox>
                </div>
              </div>
              <div v-if="config.rotation.byTime" class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">最少间隔时间</div>
                  <div class="setting-desc">两次轮播之间的最少时间</div>
                </div>
                <div class="control">
                  <input
                    v-model.number="config.rotation.intervalSec"
                    class="field short"
                    type="number"
                    :min="1"
                  />
                  <span class="unit">秒</span>
                </div>
              </div>
              <div v-if="config.rotation.byMessageCount" class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">最少用户消息数</div>
                  <div class="setting-desc">至少 n 条用户消息后触发轮播</div>
                </div>
                <div class="control">
                  <input
                    v-model.number="config.rotation.messageCount"
                    class="field short"
                    type="number"
                    :min="1"
                  />
                  <span class="unit">条</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">消息模板</div>
                  <div class="setting-desc">按选取方式轮换发送</div>
                </div>
                <div class="control wide">
                  <TemplateListEditor v-model="config.rotation.templates" />
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">选取方式</div>
                  <div class="setting-desc">模板的轮换策略</div>
                </div>
                <div class="control">
                  <el-radio-group v-model="config.rotation.pickMode">
                    <el-radio value="random">随机</el-radio>
                    <el-radio value="sequential">顺序</el-radio>
                  </el-radio-group>
                </div>
              </div>
            </div>
          </div>
        </template>

        <template v-else-if="active === 'dialogue'">
          <div class="settings-card">
            <div class="card-head">
              <div>
                <h3>对话</h3>
                <p>与弹幕观众的自动对话回复</p>
              </div>
              <button
                class="toggle"
                :class="{ on: config.dialogue.enabled }"
                :aria-pressed="config.dialogue.enabled"
                @click="toggleDialogue"
              ></button>
            </div>
            <div v-if="config.dialogue.enabled" class="card-body">
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">触发方式</div>
                  <div class="setting-desc">对话回复的实现方式</div>
                </div>
                <div class="control">
                  <el-radio-group v-model="config.dialogue.trigger">
                    <el-radio value="ai" :disabled="!aiConfigured">AI</el-radio>
                    <el-radio value="webhook">Webhook</el-radio>
                  </el-radio-group>
                </div>
              </div>
              <div v-if="config.dialogue.trigger === 'webhook'" class="setting-row">
                <div class="setting-copy">
                  <div class="setting-desc">该版本暂未支持</div>
                </div>
              </div>
              <div v-if="config.dialogue.trigger === 'ai'" class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">提示词模板</div>
                  <div class="setting-desc">在「设置」中维护，此处仅选择</div>
                </div>
                <div class="control">
                  <el-select
                    v-model="config.dialogue.promptTemplateId"
                    placeholder="选择提示词模板"
                  >
                    <el-option
                      v-for="tpl in promptTemplates"
                      :key="tpl.id"
                      :value="tpl.id"
                      :label="tpl.label"
                    />
                  </el-select>
                </div>
              </div>
            </div>
          </div>
        </template>
      </section>
    </div>

    <div v-if="tab === 'events'" class="settings-card log-card">
      <div class="event-filter">
        <button
          v-for="opt in eventFilterOptions"
          :key="opt.value"
          class="filter-chip"
          :class="{ active: eventFilter === opt.value }"
          @click="eventFilter = opt.value"
        >
          {{ opt.label }}
        </button>
      </div>
      <div v-if="filteredEvents.length === 0" class="card-body">
        <div class="setting-row">
          <div class="setting-copy">
            <div class="setting-desc">
              {{
                eventLogs.length === 0
                  ? '暂无事件：开启欢迎 / 点赞 / 感谢礼物 / 对话等功能后，捕获到的事件会显示在这里'
                  : '该功能暂无事件'
              }}
            </div>
          </div>
        </div>
      </div>
      <div v-else class="card-body">
        <div v-for="log in filteredEvents" :key="log.id" class="log-line" :title="log.message">
          <i class="fa-solid" :class="eventIcon(log.message)"></i>
          <span class="log-time">{{ formatTime(log.createdAt) }}</span>
          <span class="log-text">{{ log.message }}</span>
        </div>
      </div>
    </div>

    <div v-if="tab === 'logs'" class="settings-card log-card">
      <div v-if="logs.length === 0" class="card-body">
        <div class="setting-row">
          <div class="setting-copy">
            <div class="setting-desc">暂无日志</div>
          </div>
        </div>
      </div>
      <div v-else class="card-body">
        <div v-for="log in logs" :key="log.id" class="log-line" :title="log.message">
          <i class="fa-solid" :class="logIcon(log.level)"></i>
          <span class="log-time">{{ formatTime(log.createdAt) }}</span>
          <span class="log-text">{{ log.message }}</span>
        </div>
      </div>
    </div>

    <div v-if="tab === 'config'" class="sticky-save">
      <div class="save-state" :class="{ saved: !dirty }">
        <i></i>
        {{ dirty ? '有未保存的更改' : '所有更改已保存' }}
      </div>
      <div class="save-actions">
        <button class="lb-btn" :disabled="!dirty" @click="discard">放弃更改</button>
        <button class="lb-btn lb-btn-primary" :disabled="!dirty || saving" @click="save">
          保存配置
        </button>
      </div>
    </div>

    <LoginQrDialog v-model="loginVisible" @succeeded="onLoginSucceeded" />
  </div>
  <el-skeleton v-else :rows="6" animated />
</template>
