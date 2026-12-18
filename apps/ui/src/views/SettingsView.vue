<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  PROMPT_CATEGORY_LABELS,
  PROMPT_PLACEHOLDERS,
  createDefaultAppSettings,
  type AppSettings,
  type DefaultTemplateCategory,
  type PromptCategory
} from '@livebuddy/shared'
import { api } from '@/api/client'
import TemplateListEditor from '@/components/config/TemplateListEditor.vue'
import { openExternal } from '@/utils/room'

type SectionId =
  | 'ai'
  | PromptCategory
  | 'tplWelcome'
  | 'tplLike'
  | 'tplGiftThanks'
  | 'tplFollowThanks'
  | 'tplShareThanks'
  | 'about'

const settings = ref<AppSettings | null>(null)
const baseline = ref('')
const active = ref<SectionId>('ai')
const saving = ref(false)
/** AI 测试：配置缺失字段（点击测试时标红对应输入框） */
const aiErrors = ref<Set<string>>(new Set())
const aiTesting = ref(false)
/** 一次成功请求的生成耗时（秒；表现实际应用中回复消息的生成时间，成功后显示在按钮左侧） */
const aiElapsedSec = ref<number | null>(null)

/** 打开「关于」页里的外链（地址取自 href，单一来源） */
function openLink(event: MouseEvent): void {
  const anchor = event.currentTarget as HTMLAnchorElement | null
  if (anchor?.href) {
    openExternal(anchor.href)
  }
}

/** 消息模板分节 → defaultTemplates 分类键 */
const TEMPLATE_SECTION_KEYS = {
  tplWelcome: 'welcome',
  tplLike: 'like',
  tplGiftThanks: 'giftThanks',
  tplFollowThanks: 'followThanks',
  tplShareThanks: 'shareThanks'
} as const satisfies Record<string, DefaultTemplateCategory>

/* 提示词分类挂在「AI」下，随 AI 开关实时显隐（读表单状态，不看已保存值） */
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
      {
        id: 'followThanks',
        label: PROMPT_CATEGORY_LABELS.followThanks,
        icon: 'fa-solid fa-user-plus'
      },
      {
        id: 'shareThanks',
        label: PROMPT_CATEGORY_LABELS.shareThanks,
        icon: 'fa-solid fa-share-nodes'
      },
      { id: 'reply', label: PROMPT_CATEGORY_LABELS.reply, icon: 'fa-solid fa-comment-dots' }
    )
  }
  return [
    { group: 'AI', items: aiItems },
    {
      group: '消息',
      items: [
        { id: 'tplWelcome', label: '默认欢迎消息模板', icon: 'fa-solid fa-face-smile' },
        { id: 'tplLike', label: '默认感谢点赞消息模板', icon: 'fa-solid fa-heart' },
        { id: 'tplGiftThanks', label: '默认感谢礼物消息模板', icon: 'fa-solid fa-gift' },
        { id: 'tplFollowThanks', label: '默认感谢关注消息模板', icon: 'fa-solid fa-user-plus' },
        { id: 'tplShareThanks', label: '默认感谢分享消息模板', icon: 'fa-solid fa-share-nodes' }
      ]
    },
    { group: '其他', items: [{ id: 'about', label: '关于', icon: 'fa-solid fa-circle-info' }] }
  ]
})

const promptCategories: SectionId[] = [
  'welcome',
  'like',
  'giftThanks',
  'followThanks',
  'shareThanks',
  'reply'
]
const isPromptSection = computed(() => promptCategories.includes(active.value))
/** 当前提示词分节的用户提示词描述（列出该类全部可用占位符） */
const userPromptDesc = computed(() => {
  const placeholders = PROMPT_PLACEHOLDERS[active.value as PromptCategory]?.join(' ') ?? ''
  return `用户提示词：事件与数据描述；${placeholders} 占位符填充，[方括号]内为可选段（占位符无值时整段省略）`
})
/** 当前消息模板分节对应的 defaultTemplates 键（非模板分节为 null） */
const tplKey = computed(() =>
  active.value in TEMPLATE_SECTION_KEYS
    ? TEMPLATE_SECTION_KEYS[active.value as keyof typeof TEMPLATE_SECTION_KEYS]
    : null
)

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
  return settings.value ? JSON.stringify(settings.value) !== baseline.value : false
})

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

/**
 * 保存流程：AI 开→关 提示（确认后继续，取消则中止）→ 提交保存。
 */
async function save(): Promise<boolean> {
  if (!settings.value) {
    return false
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
        '关闭 AI 后，实例中启用 AI 的消息功能（欢迎/点赞/感谢礼物/感谢关注/感谢分享/对话）将暂停发送：配置保持不变，开启 AI 后自动恢复。确认保存？',
        '关闭 AI',
        { type: 'warning', confirmButtonText: '保存', cancelButtonText: '取消' }
      )
    } catch {
      return false
    }
  }
  saving.value = true
  try {
    settings.value = await api.updateSettings(settings.value)
    baseline.value = JSON.stringify(settings.value)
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

/** AI 测试：配置不全时标红缺失字段；完整则发一条小 chat 请求验证 */
async function testAi(): Promise<void> {
  if (!settings.value || aiTesting.value) {
    return
  }
  const missing = new Set<string>()
  if (!settings.value.ai.requestUrl.trim()) missing.add('requestUrl')
  if (!settings.value.ai.token.trim()) missing.add('token')
  if (!settings.value.ai.model.trim()) missing.add('model')
  if (!settings.value.ai.requestType) missing.add('requestType')
  aiErrors.value = missing
  if (missing.size > 0) {
    ElMessage.warning('配置不完整，请补全标红字段')
    return
  }
  aiTesting.value = true
  aiElapsedSec.value = null
  try {
    const result = await api.testAi(settings.value)
    if (result.ok) {
      aiElapsedSec.value = result.elapsedMs / 1000
      ElMessage.success(`AI 配置正常（模型回复：${result.reply.slice(0, 20) || '空'}）`)
    } else if ('missing' in result) {
      aiErrors.value = new Set(result.missing)
      ElMessage.warning('配置不完整，请补全标红字段')
    } else {
      ElMessage.error(`AI 测试失败：${result.error}`)
    }
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    aiTesting.value = false
  }
}
</script>

<template>
  <div v-if="settings">
    <div class="page-head">
      <div>
        <h1>设置</h1>
        <p class="subtitle">管理 LiveBuddy 的 AI 服务及实例默认配置。</p>
      </div>
      <div class="head-actions">
        <button class="lb-btn" @click="resetDefaults">恢复默认设置</button>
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
                      :class="{ 'field-error': aiErrors.has('requestUrl') }"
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
                    <el-select
                      v-model="settings.ai.requestType"
                      :class="{ 'is-error': aiErrors.has('requestType') }"
                    >
                      <el-option value="openai" label="OpenAI" />
                      <el-option value="anthropic" label="Anthropic" />
                    </el-select>
                  </div>
                </div>
                <div class="setting-row">
                  <div class="setting-copy">
                    <div class="setting-title">API Key</div>
                    <div class="setting-desc">访问密钥</div>
                  </div>
                  <div class="control">
                    <input
                      v-model="settings.ai.token"
                      class="field"
                      :class="{ 'field-error': aiErrors.has('token') }"
                      type="password"
                      placeholder="访问令牌"
                    />
                  </div>
                </div>
                <div class="setting-row">
                  <div class="setting-copy">
                    <div class="setting-title">模型</div>
                    <div class="setting-desc">模型名称</div>
                  </div>
                  <div class="control">
                    <input
                      v-model="settings.ai.model"
                      class="field"
                      :class="{ 'field-error': aiErrors.has('model') }"
                      placeholder="模型名称"
                    />
                  </div>
                </div>
                <div class="setting-row">
                  <div class="setting-copy">
                    <div class="setting-title">AI 测试</div>
                    <div class="setting-desc">发送测试请求，该请求会消耗小量Token</div>
                  </div>
                  <div class="control">
                    <span v-if="aiElapsedSec !== null" class="unit">
                      {{ aiElapsedSec.toFixed(2) }} 秒
                    </span>
                    <button class="lb-btn" :disabled="aiTesting" @click="testAi">
                      {{ aiTesting ? '测试中…' : '测试' }}
                    </button>
                  </div>
                </div>
              </template>
            </div>
          </div>
        </template>

        <template v-else-if="isPromptSection">
          <div class="settings-card">
            <div class="card-body">
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">systemPrompt</div>
                  <div class="setting-desc">系统提示词：角色定位与输出规则</div>
                </div>
                <div class="control wide">
                  <textarea
                    v-model="settings.prompts[active as PromptCategory].systemPrompt"
                    class="field"
                    rows="8"
                    placeholder="系统提示词"
                  ></textarea>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">userPrompt</div>
                  <div class="setting-desc">{{ userPromptDesc }}</div>
                </div>
                <div class="control wide">
                  <textarea
                    v-model="settings.prompts[active as PromptCategory].userPrompt"
                    class="field"
                    rows="6"
                    placeholder="用户提示词"
                  ></textarea>
                </div>
              </div>
            </div>
          </div>
        </template>

        <template v-else-if="tplKey">
          <div class="settings-card">
            <div class="card-body">
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">消息模板</div>
                  <div class="setting-desc">
                    可配多条；可用占位符：{{
                      PROMPT_PLACEHOLDERS[tplKey as PromptCategory].join(' ')
                    }}
                  </div>
                </div>
                <div class="control wide">
                  <TemplateListEditor v-model="settings.defaultTemplates[tplKey]" />
                </div>
              </div>
            </div>
          </div>
        </template>

        <template v-else-if="active === 'about'">
          <div class="settings-card">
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
                    7×24小时盯紧直播间动态，自动送上欢迎、感谢礼物和定时轮播，还能用 AI
                    智能回复观众提问。支持同时看管多个直播间，每个账号独立运行、互不干扰。
                    <br />
                    帮助联系：<a
                      class="setting-link"
                      href="https://www.douyin.com/user/MS4wLjABAAAAFUive0qpYH2_cLaEnWOUsnTGKWTZ_4u0ZaS-YobOfzY"
                      @click.prevent="openLink"
                      >#抖音</a
                    >
                  </div>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">作者与支持</div>
                  <div class="setting-desc">
                    播伴由个人独立开发与维护，如果它帮到了你的直播，欢迎打赏支持持续更新。
                    <br />
                    <a
                      class="setting-link"
                      href="https://tanmusong.github.io/"
                      @click.prevent="openLink"
                      >个人主页</a
                    >
                    ·
                    <a
                      class="setting-link"
                      href="https://afdian.com/a/tanmusong"
                      @click.prevent="openLink"
                      >打赏支持</a
                    >
                  </div>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-copy">
                  <div class="setting-title">感谢以下主播协助测试</div>
                  <div class="setting-desc">
                    <a
                      class="setting-link"
                      href="https://live.douyin.com/999283118898"
                      @click.prevent="openLink"
                      >#风见</a
                    >、<a
                      class="setting-link"
                      href="https://live.douyin.com/122357008741"
                      @click.prevent="openLink"
                      >#林锦彦🔆</a
                    >
                  </div>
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
