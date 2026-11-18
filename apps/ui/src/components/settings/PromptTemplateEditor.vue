<script setup lang="ts">
import type { PromptTemplate } from '@livebuddy/shared'

const templates = defineModel<PromptTemplate[]>({ required: true })

function add(): void {
  templates.value = [...templates.value, { id: crypto.randomUUID(), label: '新模板', prompt: '' }]
}

function remove(index: number): void {
  templates.value = templates.value.filter((_, i) => i !== index)
}

function update(index: number, patch: Partial<PromptTemplate>): void {
  const next = [...templates.value]
  next[index] = { ...next[index], ...patch }
  templates.value = next
}
</script>

<template>
  <div class="tpl-editor">
    <div v-for="(item, index) in templates" :key="item.id" class="tpl-card">
      <div class="tpl-row">
        <input
          class="lb-input label-input"
          :value="item.label"
          placeholder="模板名称"
          @input="update(index, { label: ($event.target as HTMLInputElement).value })"
        />
        <button class="lb-mini danger" @click="remove(index)">删除</button>
      </div>
      <textarea
        class="lb-input prompt-input"
        rows="3"
        :value="item.prompt"
        placeholder="提示词内容"
        @input="update(index, { prompt: ($event.target as HTMLTextAreaElement).value })"
      ></textarea>
    </div>
    <button class="lb-mini add" @click="add">+ 添加模板</button>
  </div>
</template>

<style scoped>
.tpl-editor {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tpl-card {
  border: 1px solid var(--lb-border);
  background: var(--lb-panel-2);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tpl-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.lb-input {
  flex: 1;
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

.label-input {
  font-weight: 500;
}

.prompt-input {
  resize: vertical;
  line-height: 1.6;
  min-height: 64px;
}

.lb-mini {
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

.lb-mini:hover {
  background: var(--lb-panel-hover);
  color: var(--lb-text);
}

.lb-mini.danger:hover {
  color: var(--lb-red);
  border-color: var(--lb-red);
}

.lb-mini.add {
  align-self: flex-start;
  color: #c6c0ff;
  background: #29263b;
  border-color: #3a3556;
}
</style>
