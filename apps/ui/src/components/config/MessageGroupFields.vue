<script setup lang="ts">
import type { MessageGroupConfig, PromptTemplate } from '@livebuddy/shared'
import TemplateListEditor from './TemplateListEditor.vue'

interface GroupLike extends MessageGroupConfig {
  minLevel?: number
}

defineProps<{
  aiConfigured: boolean
  /** 欢迎消息带等级门槛 */
  showLevel?: boolean
  /** 可选的提示词模板（来自程序设置） */
  promptTemplates: PromptTemplate[]
}>()

const group = defineModel<GroupLike>('group', { required: true })
</script>

<template>
  <div class="group-fields">
    <el-form-item label="同用户冷却时间（秒）">
      <el-input-number v-model="group.cooldownSec" :min="0" :max="86400" />
    </el-form-item>

    <el-form-item v-if="showLevel" label="等级门槛">
      <el-input-number v-model="group.minLevel" :min="0" :max="100" />
      <span class="hint">只欢迎达到该等级及以上的用户</span>
    </el-form-item>

    <el-form-item label="AI 回复">
      <el-switch v-model="group.aiEnabled" :disabled="!aiConfigured" />
      <span v-if="!aiConfigured" class="hint">需先在设置中完成 AI 配置</span>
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
      <el-form-item label="提示词模板">
        <el-select v-model="group.promptTemplateId" placeholder="选择提示词模板" class="tpl-select">
          <el-option
            v-for="tpl in promptTemplates"
            :key="tpl.id"
            :label="tpl.label"
            :value="tpl.id"
          />
        </el-select>
        <span v-if="promptTemplates.length === 0" class="hint"> 请先在设置中添加提示词模板 </span>
      </el-form-item>
    </template>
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

.tpl-select {
  width: 260px;
}
</style>
