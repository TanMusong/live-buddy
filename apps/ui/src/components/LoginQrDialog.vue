<script setup lang="ts">
import { watch } from 'vue'
import { ElMessage } from 'element-plus'
import { api } from '@/api/client'
import { useLoginStore } from '@/stores/login'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  retry: []
  succeeded: []
  cancelled: []
}>()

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

/**
 * 关闭弹窗：未展示过二维码时不可能已扫码——直接回未登录（不导航判定）；
 * 已展示二维码则导航站点判定登录状态兜底（扫码可能已在手机完成），
 * 据此把实例落到运行/未登录，避免卡在登录中；结果通知外层刷新。
 */
async function close(): Promise<void> {
  const instanceId = loginStore.activeInstanceId
  const inProgress = loginStore.status === 'waiting' || loginStore.status === 'scanned'
  const qrShown = Boolean(loginStore.qrImage)
  loginStore.close()
  emit('update:modelValue', false)
  if (!inProgress || !instanceId) {
    return
  }
  try {
    const result = await api.cancelLogin(instanceId, qrShown)
    ElMessage.success(result.loggedIn ? '扫码已完成，登录成功' : '已取消登录')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
  emit('cancelled')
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
          <div v-if="loginStore.status === 'scanned'" class="qr-scanned">
            <i class="fa-solid fa-circle-check"></i>
            <span>扫码成功</span>
          </div>
        </div>
        <p class="qr-tip">{{ loginStore.message }}</p>
        <p class="qr-tip">每个账号只能存在于一个直播间，不同实例登录相同账号会可能造成冲突</p>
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
  position: relative;
}

/* 扫码成功：二维码上叠加绿色 √ 与「扫码成功」 */
.qr-scanned {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: rgba(255, 255, 255, 0.88);
}

.qr-scanned i {
  font-size: 48px;
  color: #67c23a;
}

.qr-scanned span {
  font-size: 15px;
  color: #303133;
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
