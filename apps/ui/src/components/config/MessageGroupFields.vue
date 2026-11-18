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
  <div>
    <div class="setting-row">
      <div class="setting-copy">
        <div class="setting-title">同用户冷却时间</div>
        <div class="setting-desc">同一用户在此时长内只触发一次</div>
      </div>
      <div class="control">
        <input v-model.number="group.cooldownSec" class="field short" type="number" :min="0" />
        <span class="unit">秒</span>
      </div>
    </div>

    <div v-if="showLevel" class="setting-row">
      <div class="setting-copy">
        <div class="setting-title">等级门槛</div>
        <div class="setting-desc">只欢迎达到该等级及以上的用户</div>
      </div>
      <div class="control">
        <input v-model.number="group.minLevel" class="field short" type="number" :min="0" />
        <span class="unit">级</span>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-copy">
        <div class="setting-title">AI 回复</div>
        <div class="setting-desc">
          {{ aiConfigured ? '由 AI 按提示词生成消息' : '需先在设置中完成 AI 配置' }}
        </div>
      </div>
      <div class="control">
        <button
          class="toggle"
          :class="{ on: group.aiEnabled }"
          :disabled="!aiConfigured"
          :aria-pressed="group.aiEnabled"
          @click="group.aiEnabled = !group.aiEnabled"
        ></button>
      </div>
    </div>

    <template v-if="!group.aiEnabled">
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">消息模板</div>
          <div class="setting-desc">按选取方式轮换发送，可用 {'{'}user{'}'} 指代用户昵称</div>
        </div>
        <div class="control wide">
          <TemplateListEditor v-model="group.templates" />
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">选取方式</div>
          <div class="setting-desc">模板的轮换策略</div>
        </div>
        <div class="control">
          <el-radio-group v-model="group.pickMode">
            <el-radio value="random">随机</el-radio>
            <el-radio value="sequential">顺序</el-radio>
          </el-radio-group>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">提示词模板</div>
          <div class="setting-desc">在「设置」中维护，此处仅选择</div>
        </div>
        <div class="control">
          <select v-model="group.promptTemplateId" class="field">
            <option value="" disabled>选择提示词模板</option>
            <option v-for="tpl in promptTemplates" :key="tpl.id" :value="tpl.id">
              {{ tpl.label }}
            </option>
          </select>
        </div>
      </div>
    </template>
  </div>
</template>
