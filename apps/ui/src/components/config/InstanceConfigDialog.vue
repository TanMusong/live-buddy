<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type { AppSettings, MonitorInstance } from '@livebuddy/shared'
import {
  createDefaultDouyinConfig,
  douyinConfigSchema,
  isAiConfigured,
  type DouyinPlatformConfig
} from '@livebuddy/shared'
import { api } from '@/api/client'
import MessageGroupFields from './MessageGroupFields.vue'
import TemplateListEditor from './TemplateListEditor.vue'

const props = defineProps<{ instance: MonitorInstance | null }>()
const emit = defineEmits<{ saved: [] }>()
const visible = defineModel<boolean>({ required: true })

const config = ref<DouyinPlatformConfig | null>(null)
const settings = ref<AppSettings | null>(null)
const saving = ref(false)
const openPanels = ref(['welcome'])

const aiConfigured = computed(() => (settings.value ? isAiConfigured(settings.value) : false))
const replyTemplates = computed(() => settings.value?.prompts.reply ?? [])

watch(visible, async (open) => {
  if (!open || !props.instance) {
    return
  }
  try {
    const [result, appSettings] = await Promise.all([
      api.getInstanceConfig(props.instance.id),
      api.getSettings()
    ])
    settings.value = appSettings
    config.value = normalizeConfig(result.config as DouyinPlatformConfig | null)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
})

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

function close(): void {
  visible.value = false
}

async function save(): Promise<void> {
  if (!props.instance || !config.value) {
    return
  }
  const parsed = douyinConfigSchema.safeParse(config.value)
  if (!parsed.success) {
    ElMessage.error(parsed.error.issues[0]?.message ?? '配置校验失败')
    return
  }
  saving.value = true
  try {
    await api.updateInstanceConfig(props.instance.id, parsed.data)
    ElMessage.success('配置已保存')
    emit('saved')
    close()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="visible"
    :title="`实例配置 - ${props.instance?.name ?? ''}`"
    width="680px"
    :close-on-click-modal="false"
    @close="close"
  >
    <template v-if="props.instance && props.instance.platform === 'douyin' && config">
      <el-alert
        v-if="!aiConfigured"
        class="ai-tip"
        type="info"
        :closable="false"
        show-icon
        title="AI 配置未完成，各模块的 AI 回复暂不可开启（请在设置中配置 AI 并打开开关）"
      />

      <el-form label-width="150px" class="config-form">
        <el-collapse v-model="openPanels">
          <el-collapse-item name="welcome">
            <template #title>欢迎消息</template>
            <el-form-item label="启用欢迎消息">
              <el-switch v-model="config.welcome.enabled" />
            </el-form-item>
            <template v-if="config.welcome.enabled">
              <MessageGroupFields
                v-model:group="config.welcome"
                :ai-configured="aiConfigured"
                :prompt-templates="settings?.prompts.welcome ?? []"
                show-level
              />
            </template>
          </el-collapse-item>

          <el-collapse-item name="like">
            <template #title>点赞消息</template>
            <el-form-item label="启用点赞消息">
              <el-switch v-model="config.like.enabled" />
            </el-form-item>
            <template v-if="config.like.enabled">
              <MessageGroupFields
                v-model:group="config.like"
                :ai-configured="aiConfigured"
                :prompt-templates="settings?.prompts.like ?? []"
              />
            </template>
          </el-collapse-item>

          <el-collapse-item name="giftThanks">
            <template #title>感谢礼物消息</template>
            <el-form-item label="启用感谢礼物">
              <el-switch v-model="config.giftThanks.enabled" />
            </el-form-item>
            <template v-if="config.giftThanks.enabled">
              <MessageGroupFields
                v-model:group="config.giftThanks"
                :ai-configured="aiConfigured"
                :prompt-templates="settings?.prompts.giftThanks ?? []"
              />
            </template>
          </el-collapse-item>

          <el-collapse-item name="rotation">
            <template #title>轮播消息</template>
            <el-form-item label="启用轮播消息">
              <el-switch v-model="config.rotation.enabled" />
            </el-form-item>
            <template v-if="config.rotation.enabled">
              <el-form-item label="间隔选项">
                <el-checkbox v-model="config.rotation.byTime">时间</el-checkbox>
                <el-checkbox v-model="config.rotation.byMessageCount">消息数</el-checkbox>
                <span class="hint"
                  >至少启用一项；时间为最少间隔，消息数为至少 n 条用户消息后触发</span
                >
              </el-form-item>
              <el-form-item v-if="config.rotation.byTime" label="最少间隔时间（秒）">
                <el-input-number v-model="config.rotation.intervalSec" :min="1" :max="86400" />
              </el-form-item>
              <el-form-item v-if="config.rotation.byMessageCount" label="最少用户消息数（条）">
                <el-input-number v-model="config.rotation.messageCount" :min="1" :max="1000" />
              </el-form-item>
              <el-form-item label="消息模板">
                <TemplateListEditor v-model="config.rotation.templates" />
              </el-form-item>
              <el-form-item label="选取方式">
                <el-radio-group v-model="config.rotation.pickMode">
                  <el-radio value="random">随机</el-radio>
                  <el-radio value="sequential">顺序</el-radio>
                </el-radio-group>
              </el-form-item>
            </template>
          </el-collapse-item>

          <el-collapse-item name="dialogue">
            <template #title>对话</template>
            <el-form-item label="启用对话">
              <el-switch v-model="config.dialogue.enabled" />
            </el-form-item>
            <template v-if="config.dialogue.enabled">
              <el-form-item label="触发方式">
                <el-radio-group v-model="config.dialogue.trigger">
                  <el-radio value="ai">AI</el-radio>
                  <el-radio value="webhook">Webhook</el-radio>
                </el-radio-group>
              </el-form-item>
              <el-form-item v-if="config.dialogue.trigger === 'ai'" label="提示词模板">
                <el-select
                  v-model="config.dialogue.promptTemplateId"
                  placeholder="选择回复提示词模板"
                  class="tpl-select"
                >
                  <el-option
                    v-for="tpl in replyTemplates"
                    :key="tpl.id"
                    :label="tpl.label"
                    :value="tpl.id"
                  />
                </el-select>
                <span v-if="replyTemplates.length === 0" class="hint">
                  请先在设置中添加回复提示词模板
                </span>
              </el-form-item>
            </template>
          </el-collapse-item>
        </el-collapse>
      </el-form>
    </template>

    <el-empty v-else description="该平台的配置尚未实现" />

    <template #footer>
      <el-button @click="close">取消</el-button>
      <el-button
        type="primary"
        :loading="saving"
        :disabled="!config || props.instance?.platform !== 'douyin'"
        @click="save"
      >
        保存
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.ai-tip {
  margin-bottom: 12px;
}

.config-form {
  max-height: 60vh;
  overflow-y: auto;
}

.hint {
  margin-left: 8px;
  font-size: 12px;
  color: #909399;
}

.tpl-select {
  width: 260px;
}
</style>
