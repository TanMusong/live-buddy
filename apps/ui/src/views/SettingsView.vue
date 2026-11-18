<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { PROMPT_CATEGORY_LABELS, type AppSettings, type PromptCategory } from '@livebuddy/shared'
import { api } from '@/api/client'
import PromptTemplateEditor from '@/components/settings/PromptTemplateEditor.vue'

const settings = ref<AppSettings | null>(null)
const saving = ref(false)

const categories: PromptCategory[] = ['welcome', 'like', 'giftThanks', 'reply']

onMounted(async () => {
  try {
    settings.value = await api.getSettings()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
})

async function save(): Promise<void> {
  if (!settings.value) {
    return
  }
  saving.value = true
  try {
    settings.value = await api.updateSettings(settings.value)
    ElMessage.success('设置已保存')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="settings">
    <div class="page-head">
      <div>
        <h1 class="title">设置</h1>
        <div class="subtitle">程序级 AI 配置与提示词模板库（与平台无关）</div>
      </div>
      <button class="lb-btn lb-btn-primary" :disabled="saving" @click="save">
        {{ saving ? '保存中…' : '保存设置' }}
      </button>
    </div>

    <section class="panel">
      <div class="panel-head">
        <div class="panel-title">AI 配置</div>
      </div>
      <div class="form-grid">
        <div class="form-item">
          <div class="form-label">AI 开关</div>
          <el-switch v-model="settings.ai.enabled" />
          <span class="hint">开启且配置完整后，实例的 AI 回复才可用</span>
        </div>
        <div class="form-item">
          <div class="form-label">AI Request URL</div>
          <input
            v-model="settings.ai.requestUrl"
            class="lb-input wide"
            placeholder="https://api.example.com/v1/chat/completions"
          />
        </div>
        <div class="form-item">
          <div class="form-label">AI Request Type</div>
          <el-select v-model="settings.ai.requestType" class="type-select">
            <el-option value="openai" label="OpenAI 兼容" />
            <el-option value="anthropic" label="Anthropic" />
            <el-option value="custom" label="自定义" />
          </el-select>
        </div>
        <div class="form-item">
          <div class="form-label">Token</div>
          <input
            v-model="settings.ai.token"
            class="lb-input wide"
            type="password"
            placeholder="访问令牌"
          />
        </div>
        <div class="form-item">
          <div class="form-label">Max Context</div>
          <el-input-number v-model="settings.ai.maxContext" :min="0" :step="1024" :max="1000000" />
          <span class="hint">上下文长度（token）</span>
        </div>
        <div class="form-item">
          <div class="form-label">模型</div>
          <input v-model="settings.ai.model" class="lb-input wide" placeholder="例如 gpt-4o-mini" />
        </div>
      </div>
    </section>

    <section v-for="category in categories" :key="category" class="panel">
      <div class="panel-head">
        <div class="panel-title">{{ PROMPT_CATEGORY_LABELS[category] }}</div>
        <div class="section-meta">实例侧只能选择这里定义的模板</div>
      </div>
      <PromptTemplateEditor v-model="settings.prompts[category]" />
    </section>
  </div>
  <el-skeleton v-else :rows="6" animated />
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

.lb-btn-primary {
  background: var(--lb-accent-strong);
  border-color: var(--lb-accent-strong);
  color: #fff;
  box-shadow: 0 5px 16px rgba(110, 94, 220, 0.18);
}

.lb-btn-primary:hover {
  filter: brightness(1.08);
}

.panel {
  border: 1px solid var(--lb-border);
  background: var(--lb-panel);
  border-radius: var(--lb-radius);
  padding: 16px 17px;
  margin-bottom: 16px;
  max-width: 860px;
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

.section-meta {
  font-size: 11px;
  color: var(--lb-muted);
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 14px 22px;
}

.form-item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 32px;
}

.form-label {
  flex: 0 0 118px;
  font-size: 11px;
  color: var(--lb-muted);
}

.lb-input {
  background: #171a20;
  border: 1px solid var(--lb-border);
  border-radius: 8px;
  color: var(--lb-text);
  font-size: 12px;
  padding: 7px 10px;
  font-family: inherit;
  outline: none;
}

.lb-input:focus {
  border-color: var(--lb-accent);
}

.lb-input.wide {
  flex: 1;
  min-width: 0;
}

.type-select {
  width: 180px;
}

.hint {
  font-size: 10px;
  color: var(--lb-subtle);
}
</style>
