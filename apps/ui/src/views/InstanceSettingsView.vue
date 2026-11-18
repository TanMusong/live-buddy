<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import type { AppSettings, MonitorInstance, PromptTemplate } from '@livebuddy/shared'
import {
  createDefaultDouyinConfig,
  douyinConfigSchema,
  isAiConfigured,
  type DouyinPlatformConfig
} from '@livebuddy/shared'
import { api } from '@/api/client'
import { useAppStore } from '@/stores/app'
import MessageGroupFields from '@/components/config/MessageGroupFields.vue'
import TemplateListEditor from '@/components/config/TemplateListEditor.vue'

type SectionId = 'basic' | 'welcome' | 'like' | 'giftThanks' | 'rotation' | 'dialogue'

const route = useRoute()
const router = useRouter()
const store = useAppStore()

const instance = ref<MonitorInstance | null>(null)
const config = ref<DouyinPlatformConfig | null>(null)
const settings = ref<AppSettings | null>(null)
const baseline = ref('')
const active = ref<SectionId>('basic')
const saving = ref(false)

const sections = [
  {
    group: '实例',
    items: [{ id: 'basic' as const, label: '基础信息', icon: 'fa-solid fa-circle-info' }]
  },
  {
    group: '自动化',
    items: [
      { id: 'welcome' as const, label: '欢迎消息', icon: 'fa-solid fa-hand-wave' },
      { id: 'like' as const, label: '点赞消息', icon: 'fa-solid fa-heart' },
      { id: 'giftThanks' as const, label: '感谢礼物消息', icon: 'fa-solid fa-gift' },
      { id: 'rotation' as const, label: '轮播消息', icon: 'fa-solid fa-rotate' },
      { id: 'dialogue' as const, label: '对话', icon: 'fa-solid fa-comment-dots' }
    ]
  }
]

const intros: Record<SectionId, { h2: string; p: string }> = {
  basic: { h2: '基础信息', p: '实例的基本信息与运行状态。' },
  welcome: { h2: '欢迎消息', p: '观众进入直播间时的自动欢迎。' },
  like: { h2: '点赞消息', p: '观众点赞时的自动感谢。' },
  giftThanks: { h2: '感谢礼物消息', p: '收到礼物时的自动感谢。' },
  rotation: { h2: '轮播消息', p: '按时间或消息量自动轮播发送的消息。' },
  dialogue: { h2: '对话', p: '与弹幕观众的自动对话回复。' }
}

const aiConfigured = computed(() => (settings.value ? isAiConfigured(settings.value) : false))
const dirty = computed(() =>
  config.value ? JSON.stringify(config.value) !== baseline.value : false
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
    baseline.value = JSON.stringify(config.value)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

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

async function save(): Promise<void> {
  if (!instance.value || !config.value) {
    return
  }
  const parsed = douyinConfigSchema.safeParse(config.value)
  if (!parsed.success) {
    ElMessage.error(parsed.error.issues[0]?.message ?? '配置校验失败')
    return
  }
  saving.value = true
  try {
    await api.updateInstanceConfig(instance.value.id, parsed.data)
    baseline.value = JSON.stringify(config.value)
    ElMessage.success('配置已保存')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    saving.value = false
  }
}

async function discard(): Promise<void> {
  await load()
  ElMessage.info('已放弃未保存的更改')
}
</script>

<template>
  <div v-if="instance && config">
    <div class="page-head">
      <div>
        <div class="eyebrow">INSTANCE</div>
        <h1>{{ instance.name }}</h1>
        <p class="subtitle">{{ store.platformName(instance.platform) }} · {{ instance.roomUrl }}</p>
      </div>
    </div>

    <div class="settings-layout">
      <aside class="settings-nav">
        <template v-for="(group, gi) in sections" :key="group.group">
          <div v-if="gi > 0" class="nav-divider"></div>
          <div class="group-label">{{ group.group }}</div>
          <div
            v-for="item in group.items"
            :key="item.id"
            class="snav"
            :class="{ active: active === item.id }"
            @click="active = item.id"
          >
            <i :class="item.icon"></i>
            {{ item.label }}
          </div>
        </template>
      </aside>

      <section class="settings-main">
        <div class="section-intro">
          <h2>{{ intros[active].h2 }}</h2>
          <p>{{ intros[active].p }}</p>
        </div>

        <template v-if="active === 'basic'">
          <div class="settings-card">
            <div class="card-head">
              <div>
                <h3>实例信息</h3>
                <p>只读信息；如需修改请删除后重建实例</p>
              </div>
            </div>
            <div class="card-body">
              <div class="setting-row">
                <div class="setting-copy"><div class="setting-title">实例名称</div></div>
                <div class="control">
                  <span class="unit">{{ instance.name }}</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy"><div class="setting-title">平台</div></div>
                <div class="control">
                  <span class="unit">{{ store.platformName(instance.platform) }}</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy"><div class="setting-title">直播间</div></div>
                <div class="control">
                  <span class="unit">{{ instance.roomUrl }}</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy"><div class="setting-title">刷新间隔</div></div>
                <div class="control">
                  <span class="unit">{{ instance.refreshIntervalSec }} 秒</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy"><div class="setting-title">登录账号</div></div>
                <div class="control">
                  <span class="unit">{{ instance.loginUsername || '未登录' }}</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy"><div class="setting-title">当前状态</div></div>
                <div class="control">
                  <span class="unit">{{ instance.runStatus }} / {{ instance.liveStatus }}</span>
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
                @click="config.dialogue.enabled = !config.dialogue.enabled"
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
                    <el-radio value="ai">AI</el-radio>
                    <el-radio value="webhook">Webhook</el-radio>
                  </el-radio-group>
                </div>
              </div>
              <div v-if="config.dialogue.trigger === 'ai'" class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">提示词模板</div>
                  <div class="setting-desc">在「设置」中维护，此处仅选择</div>
                </div>
                <div class="control">
                  <select v-model="config.dialogue.promptTemplateId" class="field">
                    <option value="" disabled>选择提示词模板</option>
                    <option v-for="tpl in promptTemplates" :key="tpl.id" :value="tpl.id">
                      {{ tpl.label }}
                    </option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </template>
      </section>
    </div>

    <div class="sticky-save">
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
  </div>
  <el-skeleton v-else :rows="6" animated />
</template>
