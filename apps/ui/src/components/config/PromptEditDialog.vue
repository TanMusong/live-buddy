<script setup lang="ts">
const props = defineProps<{ title: string }>()
const visible = defineModel<boolean>('visible', { required: true })
const prompt = defineModel<string>('prompt', { required: true })

function close(): void {
  visible.value = false
}
</script>

<template>
  <el-dialog
    :model-value="visible"
    :title="`编辑提示词 - ${props.title}`"
    width="560px"
    @close="close"
  >
    <el-input v-model="prompt" type="textarea" :rows="8" placeholder="用于 AI 生成消息的提示词" />
    <template #footer>
      <el-button type="primary" @click="close">完成</el-button>
    </template>
  </el-dialog>
</template>
