<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  PROMPT_CATEGORY_LABELS,
  createDefaultAppSettings,
  type AppSettings,
  type PromptCategory
} from '@livebuddy/shared'
import { api } from '@/api/client'

type SectionId = 'ai' | PromptCategory | 'about'

const settings = ref<AppSettings | null>(null)
const baseline = ref('')
const active = ref<SectionId>('ai')
const search = ref('')
const saving = ref(false)

const sections: { group: string; items: { id: SectionId; label: string; icon: string }[] }[] = [
  {
    group: '人工智能',
    items: [{ id: 'ai', label: 'AI 配置', icon: 'fa-solid fa-wand-magic-sparkles' }]
  },
  {
    group: '提示词模板',
    items: [
      { id: 'welcome', label: PROMPT_CATEGORY_LABELS.welcome, icon: 'fa-solid fa-hand-wave' },
      { id: 'like', label: PROMPT_CATEGORY_LABELS.like, icon: 'fa-solid fa-heart' },
      { id: 'giftThanks', label: PROMPT_CATEGORY_LABELS.giftThanks, icon: 'fa-solid fa-gift' },
      { id: 'reply', label: PROMPT_CATEGORY_LABELS.reply, icon: 'fa-solid fa-comment-dots' }
    ]
  },
  {
    group: '其他',
    items: [{ id: 'about', label: '关于', icon: 'fa-solid fa-circle-info' }]
  }
]

const visibleSections = computed(() => {
  const keyword = search.value.trim()
  return sections
    .map((group) => ({
      ...group,
      items: keyword ? group.items.filter((item) => item.label.includes(keyword)) : group.items
    }))
    .filter((group) => group.items.length > 0)
})

const promptCategories: SectionId[] = ['welcome', 'like', 'giftThanks', 'reply']
const isPromptSection = computed(() => promptCategories.includes(active.value))
const dirty = computed(() => {
  return settings.value ? JSON.stringify(settings.value) !== baseline.value : false
})

const intros: Record<SectionId, { h2: string; p: string }> = {
  ai: { h2: 'AI 配置', p: '配置 AI 服务的连接方式与生成参数（与平台无关）。' },
  welcome: {
    h2: PROMPT_CATEGORY_LABELS.welcome,
    p: '定义欢迎消息的提示词模板；实例侧仅可选择这里定义的模板。'
  },
  like: {
    h2: PROMPT_CATEGORY_LABELS.like,
    p: '定义感谢点赞消息的提示词模板；实例侧仅可选择这里定义的模板。'
  },
  giftThanks: {
    h2: PROMPT_CATEGORY_LABELS.giftThanks,
    p: '定义感谢礼物消息的提示词模板；实例侧仅可选择这里定义的模板。'
  },
  reply: {
    h2: PROMPT_CATEGORY_LABELS.reply,
    p: '定义对话回复的提示词模板；实例侧仅可选择这里定义的模板。'
  },
  about: { h2: '关于', p: 'LiveBuddy 的版本与产品说明。' }
}

onMounted(() => {
  void load()
})

async function load(): Promise<void> {
  try {
    settings.value = await api.getSettings()
    baseline.value = JSON.stringify(settings.value)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

async function save(): Promise<void> {
  if (!settings.value) {
    return
  }
  saving.value = true
  try {
    settings.value = await api.updateSettings(settings.value)
    baseline.value = JSON.stringify(settings.value)
    ElMessage.success('设置已保存')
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

async function resetDefaults(): Promise<void> {
  try {
    await ElMessageBox.confirm('将所有设置恢复为默认值？', '恢复默认设置', { type: 'warning' })
  } catch {
    return
  }
  settings.value = createDefaultAppSettings()
  ElMessage.success('已恢复默认值，保存后生效')
}

function addTemplate(): void {
  if (!settings.value || !isPromptSection.value) {
    return
  }
  const category = active.value as PromptCategory
  settings.value.prompts[category].push({
    id: crypto.randomUUID(),
    label: '新模板',
    prompt: ''
  })
}

function removeTemplate(index: number): void {
  if (!settings.value || !isPromptSection.value) {
    return
  }
  const category = active.value as PromptCategory
  settings.value.prompts[category] = settings.value.prompts[category].filter((_, i) => i !== index)
}
</script>

<template>
  <div v-if="settings">
    <div class="page-head">
      <div>
        <div class="eyebrow">PREFERENCES &amp; CONFIGURATION</div>
        <h1>设置</h1>
        <p class="subtitle">管理 LiveBuddy 的 AI 服务与提示词模板。</p>
      </div>
      <div class="head-actions">
        <button class="lb-btn" @click="resetDefaults">恢复默认设置</button>
      </div>
    </div>

    <div class="settings-layout">
      <aside class="settings-nav">
        <div class="settings-search">
          <i class="fa-solid fa-magnifying-glass"></i>
          <input v-model="search" placeholder="搜索设置项…" />
        </div>
        <template v-for="(group, gi) in visibleSections" :key="group.group">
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

        <template v-if="active === 'ai'">
          <div class="settings-card">
            <div class="card-head">
              <div>
                <h3>AI 服务</h3>
                <p>模型连接与生成参数；开启且配置完整后，实例的 AI 回复才可用</p>
              </div>
            </div>
            <div class="card-body">
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">AI 开关</div>
                  <div class="setting-desc">总开关，关闭后所有 AI 回复不可用</div>
                </div>
                <div class="control">
                  <button
                    class="toggle"
                    :class="{ on: settings.ai.enabled }"
                    :aria-pressed="settings.ai.enabled"
                    @click="settings.ai.enabled = !settings.ai.enabled"
                  ></button>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">AI Request URL</div>
                  <div class="setting-desc">模型服务的接口地址</div>
                </div>
                <div class="control">
                  <input
                    v-model="settings.ai.requestUrl"
                    class="field"
                    placeholder="https://api.example.com/v1/chat/completions"
                  />
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">AI Request Type</div>
                  <div class="setting-desc">接口协议类型</div>
                </div>
                <div class="control">
                  <select v-model="settings.ai.requestType" class="field">
                    <option value="openai">OpenAI 兼容</option>
                    <option value="anthropic">Anthropic</option>
                    <option value="custom">自定义</option>
                  </select>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">Token</div>
                  <div class="setting-desc">访问令牌（保密信息，仅保存在本地）</div>
                </div>
                <div class="control">
                  <input
                    v-model="settings.ai.token"
                    class="field"
                    type="password"
                    placeholder="访问令牌"
                  />
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">Max Context</div>
                  <div class="setting-desc">上下文长度上限（用于裁剪历史消息）</div>
                </div>
                <div class="control">
                  <input
                    v-model.number="settings.ai.maxContext"
                    class="field short"
                    type="number"
                  />
                  <span class="unit">token</span>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">模型</div>
                  <div class="setting-desc">模型名称，例如 gpt-4o-mini</div>
                </div>
                <div class="control">
                  <input v-model="settings.ai.model" class="field" placeholder="模型名称" />
                </div>
              </div>
            </div>
          </div>
        </template>

        <template v-else-if="isPromptSection">
          <div class="settings-card">
            <div class="card-head">
              <div>
                <h3>{{ PROMPT_CATEGORY_LABELS[active as PromptCategory] }}</h3>
                <p>模板只承载语气；等级 / 礼物价值等数据在调用时随消息传入</p>
              </div>
              <button class="lb-btn" @click="addTemplate">添加模板</button>
            </div>
            <div class="card-body">
              <div
                v-for="(tpl, index) in settings.prompts[active as PromptCategory]"
                :key="tpl.id"
                class="setting-row"
              >
                <div class="setting-copy">
                  <input v-model="tpl.label" class="field medium" placeholder="模板名称" />
                  <textarea
                    v-model="tpl.prompt"
                    class="field"
                    rows="3"
                    placeholder="提示词内容"
                    style="margin-top: 8px"
                  ></textarea>
                </div>
                <div class="control">
                  <button class="lb-btn" @click="removeTemplate(index)">删除</button>
                </div>
              </div>
              <div
                v-if="settings.prompts[active as PromptCategory].length === 0"
                class="setting-row"
              >
                <div class="setting-copy">
                  <div class="setting-desc">暂无模板，点击右上角「添加模板」创建</div>
                </div>
              </div>
            </div>
          </div>
        </template>

        <template v-else-if="active === 'about'">
          <div class="settings-card">
            <div class="card-head">
              <div>
                <h3>LiveBuddy 播伴</h3>
                <p>多平台直播间自动化助手</p>
              </div>
            </div>
            <div class="card-body">
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">版本</div>
                  <div class="setting-desc">当前程序版本</div>
                </div>
                <div class="control"><span class="unit">v0.1.0</span></div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">简介</div>
                  <div class="setting-desc">
                    通过无头浏览器持续监测直播间，提供欢迎、感谢礼物、轮播消息与 AI 自动回复等能力。
                    支持桌面端（Electron）与 Docker 端部署，多直播间独立监控、独立登录会话。
                  </div>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">当前状态</div>
                  <div class="setting-desc">骨架与配置阶段：直播监控业务仍在开发中</div>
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
          保存设置
        </button>
      </div>
    </div>
  </div>
  <el-skeleton v-else :rows="6" animated />
</template>
