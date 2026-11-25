<script setup lang="ts">
import type { MessageGroupConfig } from '@livebuddy/shared'
import TemplateListEditor from './TemplateListEditor.vue'

interface GroupLike extends MessageGroupConfig {
  minLevel?: number
  /** 粉丝忽略等级门槛（欢迎消息：粉丝等级 ≥ 1 时不判断等级门槛） */
  fansIgnoreLevelThreshold?: boolean
}

defineProps<{
  aiConfigured: boolean
  /** 欢迎消息带等级门槛 */
  showLevel?: boolean
  /** 该类用户提示词全部可用占位符（已格式化，如 "{user} {level}"） */
  promptPlaceholders: string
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
      <div class="control auto">
        <input v-model.number="group.minLevel" class="field short" type="number" :min="0" />
        <span class="unit">级</span>
        <el-checkbox v-model="group.fansIgnoreLevelThreshold">粉丝忽略等级门槛</el-checkbox>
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
          <div class="setting-desc">按选取方式轮换发送；可用占位符：{{ promptPlaceholders }}</div>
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
          <div class="setting-title">systemPrompt</div>
          <div class="setting-desc">
            系统提示词：角色定位与输出规则（新建实例时拷贝自设置，此处修改不回写）
          </div>
        </div>
        <div class="control wide">
          <textarea
            v-model="group.systemPrompt"
            class="field"
            rows="4"
            placeholder="系统提示词"
          ></textarea>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-copy">
          <div class="setting-title">userPrompt</div>
          <div class="setting-desc">
            用户提示词：事件与数据描述；{{ promptPlaceholders }}
            占位符填充，[方括号]内为可选段（新建实例时拷贝自设置，此处修改不回写）
          </div>
        </div>
        <div class="control wide">
          <textarea
            v-model="group.userPrompt"
            class="field"
            rows="4"
            placeholder="用户提示词"
          ></textarea>
        </div>
      </div>
    </template>
  </div>
</template>
