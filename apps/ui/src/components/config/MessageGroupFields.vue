<script setup lang="ts">
import { ref } from 'vue'
import { DOUYIN_PERSONALITY_PRESETS, type MessageGroupConfig } from '@livebuddy/shared'
import PromptEditDialog from './PromptEditDialog.vue'
import TemplateListEditor from './TemplateListEditor.vue'

interface GroupLike extends MessageGroupConfig {
  minLevel?: number
}

const props = defineProps<{
  aiConfigured: boolean
  /** 欢迎消息带等级门槛 */
  showLevel?: boolean
  /** 用于提示词编辑弹窗标题 */
  label: string
}>()

const group = defineModel<GroupLike>('group', { required: true })
const promptVisible = ref(false)

function onPersonalityChange(personality: string): void {
  const preset = DOUYIN_PERSONALITY_PRESETS.find((p) => p.id === personality)
  if (preset) {
    group.value.prompt = preset.prompt
  }
}
</script>

<template>
  <div class="group-fields">
    <el-form-item label="同用户冷却时间（秒）">
      <el-input-number v-model="group.cooldownSec" :min="0" :max="86400" />
    </el-form-item>

    <el-form-item v-if="props.showLevel" label="等级门槛">
      <el-input-number v-model="group.minLevel" :min="0" :max="100" />
      <span class="hint">只欢迎达到该等级及以上的用户</span>
    </el-form-item>

    <el-form-item label="AI 回复">
      <el-switch v-model="group.aiEnabled" :disabled="!props.aiConfigured" />
      <span v-if="!props.aiConfigured" class="hint">需先在程序设置中完成 AI 配置</span>
    </el-form-item>

    <template v-if="!group.aiEnabled">
      <el-form-item label="消息模板">
        <TemplateListEditor v-model="group.templates" />
      </el-form-item>
      <el-form-item label="选取方式">
        <el-radio-group v-model="group.pickMode">
          <el-radio value="random">随机</el-radio>
          <el-radio value="sequential">顺序</el-radio>
        </el-radio-group>
      </el-form-item>
    </template>

    <template v-else>
      <el-form-item label="性格">
        <div class="personality-row">
          <el-select v-model="group.personality" @change="onPersonalityChange">
            <el-option
              v-for="preset in DOUYIN_PERSONALITY_PRESETS"
              :key="preset.id"
              :label="preset.label"
              :value="preset.id"
            />
          </el-select>
          <el-button @click="promptVisible = true">编辑提示词</el-button>
        </div>
      </el-form-item>
    </template>

    <PromptEditDialog
      v-model:visible="promptVisible"
      v-model:prompt="group.prompt"
      :title="props.label"
    />
  </div>
</template>

<style scoped>
.group-fields {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.hint {
  margin-left: 8px;
  font-size: 12px;
  color: #909399;
}

.personality-row {
  display: flex;
  gap: 8px;
  width: 100%;
}

.personality-row .el-select {
  flex: 1;
}
</style>
