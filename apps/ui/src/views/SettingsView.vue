<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  PROMPT_CATEGORY_LABELS,
  createDefaultAppSettings,
  isBuiltinPromptTemplate,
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
/** 标记待删除的模板 id（画删除线，保存时才真正删除） */
const pendingDeleteIds = ref<Set<string>>(new Set())

/* 提示词分类挂在「人工智能」下，随 AI 开关实时显隐（读表单状态，不看已保存值） */
const sections = computed<
  { group: string; items: { id: SectionId; label: string; icon: string }[] }[]
>(() => {
  const aiItems: { id: SectionId; label: string; icon: string }[] = [
    { id: 'ai', label: 'AI 配置', icon: 'fa-solid fa-wand-magic-sparkles' }
  ]
  if (settings.value?.ai.enabled) {
    aiItems.push(
      { id: 'welcome', label: PROMPT_CATEGORY_LABELS.welcome, icon: 'fa-solid fa-face-smile' },
      { id: 'like', label: PROMPT_CATEGORY_LABELS.like, icon: 'fa-solid fa-heart' },
      { id: 'giftThanks', label: PROMPT_CATEGORY_LABELS.giftThanks, icon: 'fa-solid fa-gift' },
      { id: 'reply', label: PROMPT_CATEGORY_LABELS.reply, icon: 'fa-solid fa-comment-dots' }
    )
  }
  return [
    { group: '人工智能', items: aiItems },
    { group: '其他', items: [{ id: 'about', label: '关于', icon: 'fa-solid fa-circle-info' }] }
  ]
})

const visibleSections = computed(() => {
  const keyword = search.value.trim()
  return sections.value
    .map((group) => ({
      ...group,
      items: keyword ? group.items.filter((item) => item.label.includes(keyword)) : group.items
    }))
    .filter((group) => group.items.length > 0)
})

const promptCategories: SectionId[] = ['welcome', 'like', 'giftThanks', 'reply']
const isPromptSection = computed(() => promptCategories.includes(active.value))

/* AI 关闭时提示词入口隐藏（如「恢复默认设置」路径），停在提示词分页则切回 AI 配置 */
watch(
  () => settings.value?.ai.enabled,
  (enabled) => {
    if (!enabled && promptCategories.includes(active.value)) {
      active.value = 'ai'
    }
  }
)
const dirty = computed(() => {
  if (pendingDeleteIds.value.size > 0) {
    return true
  }
  return settings.value ? JSON.stringify(settings.value) !== baseline.value : false
})

onMounted(() => {
  void load()
})

async function load(): Promise<void> {
  try {
    settings.value = await api.getSettings()
    baseline.value = JSON.stringify(settings.value)
    pendingDeleteIds.value = new Set()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

/**
 * 保存流程（弹窗顺序规范）：
 * 1. 先处理提示词删除弹窗（无待删或确认删除后继续，取消则中止保存）；
 * 2. 再处理 AI 开→关 提示（确认后继续，取消则中止）；
 * 3. 提交保存（待删模板在此刻才真正移除，实例引用由服务端切回默认）。
 */
async function save(): Promise<boolean> {
  if (!settings.value) {
    return false
  }
  if (pendingDeleteIds.value.size > 0) {
    try {
      await ElMessageBox.confirm(
        '如果当前模板正在使用，相关实例将自动切换为默认模板。确认删除？',
        '删除模板',
        { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
      )
    } catch {
      return false
    }
  }
  let baselineAiEnabled = false
  try {
    baselineAiEnabled = Boolean((JSON.parse(baseline.value) as AppSettings | null)?.ai?.enabled)
  } catch {
    // 基线未就绪时按未开启处理
  }
  if (baselineAiEnabled && !settings.value.ai.enabled) {
    try {
      await ElMessageBox.confirm(
        '关闭 AI 后，实例中启用 AI 的消息功能（欢迎/点赞/感谢礼物/对话）将暂停发送：配置保持不变，开启 AI 后自动恢复。确认保存？',
        '关闭 AI',
        { type: 'warning', confirmButtonText: '保存', cancelButtonText: '取消' }
      )
    } catch {
      return false
    }
  }
  saving.value = true
  try {
    const payload: AppSettings = JSON.parse(JSON.stringify(settings.value))
    for (const category of Object.keys(payload.prompts) as PromptCategory[]) {
      payload.prompts[category] = payload.prompts[category].filter(
        (t) => !pendingDeleteIds.value.has(t.id)
      )
    }
    settings.value = await api.updateSettings(payload)
    baseline.value = JSON.stringify(settings.value)
    pendingDeleteIds.value = new Set()
    ElMessage.success('设置已保存')
    return true
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
    return false
  } finally {
    saving.value = false
  }
}

/* 页内切换设置项不会丢失编辑，不提示；离开本页（编辑会被丢弃）才提示 */
onBeforeRouteLeave(async () => {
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
})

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

/** 标记/取消标记待删除（画删除线，保存时才真正删除；删除确认在保存流程中弹出） */
function toggleDeleteTemplate(index: number): void {
  if (!settings.value || !isPromptSection.value) {
    return
  }
  const category = active.value as PromptCategory
  const template = settings.value.prompts[category][index]
  if (!template || isBuiltinPromptTemplate(template.id)) {
    return
  }
  const next = new Set(pendingDeleteIds.value)
  if (next.has(template.id)) {
    next.delete(template.id)
  } else {
    next.add(template.id)
  }
  pendingDeleteIds.value = next
}
</script>

<template>
  <div v-if="settings">
    <div class="page-head">
      <div>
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
        <template v-if="active === 'ai'">
          <div class="settings-card">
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
              <template v-if="settings.ai.enabled">
                <div class="setting-row">
                  <div class="setting-copy">
                    <div class="setting-title">Base URL</div>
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
                    <div class="setting-title">接口协议类型</div>
                    <div class="setting-desc">模型服务使用的接口协议</div>
                  </div>
                  <div class="control">
                    <el-select v-model="settings.ai.requestType">
                      <el-option value="openai" label="OpenAI" />
                      <el-option value="anthropic" label="Anthropic" />
                    </el-select>
                  </div>
                </div>
                <div class="setting-row">
                  <div class="setting-copy">
                    <div class="setting-title">API Key</div>
                    <div class="setting-desc">访问密钥（保密信息，仅保存在本地）</div>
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
                    <div class="setting-title">最大历史消息数</div>
                    <div class="setting-desc">保留的最大历史消息条数，更旧的会被丢弃</div>
                  </div>
                  <div class="control">
                    <input
                      v-model.number="settings.ai.maxHistoryMessages"
                      class="field short"
                      type="number"
                    />
                    <span class="unit">条</span>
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
              </template>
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
                :class="{ 'template-pending-delete': pendingDeleteIds.has(tpl.id) }"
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
                  <button
                    v-if="!isBuiltinPromptTemplate(tpl.id)"
                    class="lb-btn"
                    @click="toggleDeleteTemplate(index)"
                  >
                    {{ pendingDeleteIds.has(tpl.id) ? '恢复' : '删除' }}
                  </button>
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
