<script setup lang="ts">
import { watch } from 'vue'
import { useLoginStore } from '@/stores/login'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; retry: []; succeeded: [] }>()

const loginStore = useLoginStore()

// 登录成功即通知外层刷新（实例状态/按钮），不等用户关闭弹窗
watch(
  () => loginStore.status,
  (status) => {
    if (status === 'succeeded') {
      emit('succeeded')
    }
  }
)

function close(): void {
  loginStore.close()
  emit('update:modelValue', false)
}

function retry(): void {
  emit('retry')
}
</script>

<template>
  <el-dialog
    :model-value="props.modelValue"
    title="扫码登录"
    width="420px"
    :close-on-click-modal="false"
    @close="close"
  >
    <div class="qr-body">
      <template v-if="loginStore.status === 'succeeded'">
        <el-result
          icon="success"
          :title="loginStore.message"
          :sub-title="`账号：${loginStore.username || '未知'}`"
        >
          <template #extra>
            <el-button type="primary" @click="close">完成</el-button>
          </template>
        </el-result>
      </template>

      <template v-else-if="loginStore.status === 'failed'">
        <el-result icon="error" title="登录失败" :sub-title="loginStore.message">
          <template #extra>
            <el-button type="primary" @click="retry">重试</el-button>
            <el-button @click="close">关闭</el-button>
          </template>
        </el-result>
      </template>

      <template v-else>
        <div class="qr-frame">
          <img
            v-if="loginStore.qrImage"
            :src="loginStore.qrImage"
            alt="登录二维码"
            class="qr-image"
          />
          <el-skeleton v-else :rows="6" animated />
        </div>
        <p class="qr-tip">{{ loginStore.message }}</p>
        <p class="qr-tip">请使用「抖音 APP」扫一扫；二维码会自动刷新，无需抢时间</p>
      </template>
    </div>
  </el-dialog>
</template>

<style scoped>
.qr-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 8px 0;
}

.qr-frame {
  width: 220px;
  height: 220px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  overflow: hidden;
}

.qr-image {
  width: 200px;
  height: 200px;
  image-rendering: pixelated;
}

.qr-tip {
  margin: 0;
  color: #909399;
  font-size: 13px;
}
</style>
