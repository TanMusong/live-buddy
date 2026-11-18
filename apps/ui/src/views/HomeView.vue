<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { MonitorInstance } from '@livebuddy/shared'
import { useAppStore } from '@/stores/app'
import { useLoginStore } from '@/stores/login'
import CreateInstanceDialog from '@/components/CreateInstanceDialog.vue'
import LoginQrDialog from '@/components/LoginQrDialog.vue'
import InstanceConfigDialog from '@/components/config/InstanceConfigDialog.vue'

const store = useAppStore()
const loginStore = useLoginStore()

const createVisible = ref(false)
const loginVisible = ref(false)
const configVisible = ref(false)
const configInstance = ref<MonitorInstance | null>(null)

onMounted(() => {
  void store.refresh()
  void store.loadPlatforms()
})

function openConfig(instance: MonitorInstance): void {
  configInstance.value = instance
  configVisible.value = true
}

async function openLogin(instanceId: string): Promise<void> {
  loginStore.openFor(instanceId)
  loginVisible.value = true
  try {
    await store.startLogin(instanceId)
  } catch (e) {
    loginStore.status = 'failed'
    loginStore.message = e instanceof Error ? e.message : String(e)
  }
}

function retryLogin(): void {
  const id = loginStore.activeInstanceId
  if (id) {
    void openLogin(id)
  }
}

async function removeInstance(id: string, name: string): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `确认删除实例「${name}」？其浏览器 Profile 会一并关闭。`,
      '删除实例',
      {
        type: 'warning'
      }
    )
  } catch {
    return
  }
  try {
    await store.removeInstance(id)
    ElMessage.success('实例已删除')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

function canLogin(runStatus: string): boolean {
  // logging_in 也允许点击：重新唤起二维码弹窗（重发新码）
  return (
    runStatus === 'created' ||
    runStatus === 'logging_in' ||
    runStatus === 'login_expired' ||
    runStatus === 'error'
  )
}
</script>

<template>
  <div>
    <el-card v-if="store.error" class="status-card">
      <el-alert type="error" :title="`API 连接失败：${store.error}`" :closable="false" />
    </el-card>

    <el-card v-else class="status-card">
      <template #header>服务状态</template>
      <el-descriptions v-if="store.health" :column="3" border>
        <el-descriptions-item label="状态">{{ store.health.status }}</el-descriptions-item>
        <el-descriptions-item label="版本">{{ store.health.version }}</el-descriptions-item>
        <el-descriptions-item label="运行时长">
          {{ Math.round(store.health.uptimeMs / 1000) }} 秒
        </el-descriptions-item>
      </el-descriptions>
      <el-skeleton v-else :rows="2" animated />
    </el-card>

    <el-card class="status-card">
      <template #header>
        <div class="card-header">
          <span>监控实例</span>
          <div>
            <el-button size="small" type="primary" @click="createVisible = true"
              >创建实例</el-button
            >
            <el-button size="small" :loading="store.loading" @click="store.refresh()"
              >刷新</el-button
            >
          </div>
        </div>
      </template>
      <el-table :data="store.instances" empty-text="暂无监控实例，点击「创建实例」开始">
        <el-table-column prop="name" label="名称" min-width="110" />
        <el-table-column label="平台" width="100">
          <template #default="{ row }">{{ store.platformName(row.platform) }}</template>
        </el-table-column>
        <el-table-column prop="roomUrl" label="直播间" min-width="180" show-overflow-tooltip />
        <el-table-column prop="refreshIntervalSec" label="刷新间隔" width="90" />
        <el-table-column prop="runStatus" label="运行状态" width="110" />
        <el-table-column prop="liveStatus" label="开播状态" width="100" />
        <el-table-column prop="loginUsername" label="登录账号" width="120" show-overflow-tooltip />
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <el-button
              v-if="canLogin(row.runStatus)"
              size="small"
              type="primary"
              link
              @click="openLogin(row.id)"
            >
              登录
            </el-button>
            <el-button size="small" type="primary" link @click="openConfig(row)">配置</el-button>
            <el-button size="small" type="danger" link @click="removeInstance(row.id, row.name)">
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <CreateInstanceDialog v-model="createVisible" @created="store.refresh()" />
    <LoginQrDialog v-model="loginVisible" @retry="retryLogin" @succeeded="store.refresh()" />
    <InstanceConfigDialog
      v-model="configVisible"
      :instance="configInstance"
      @saved="store.refresh()"
    />
  </div>
</template>

<style scoped>
.status-card {
  margin-bottom: 16px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
</style>
