<script setup lang="ts">
import { ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { parseRoomId, type MonitorInstance } from '@livebuddy/shared'
import { api } from '@/api/client'
import { useAppStore } from '@/stores/app'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  created: [instance: MonitorInstance]
}>()

const store = useAppStore()
const name = ref('')
const platform = ref('')
/** 直播间输入：完整链接 / live_web_rid 链接 / 纯房间号 */
const roomInput = ref('')
/** 刷新间隔（分钟，必须为 ≥1 的整数；提交时换算为秒） */
const refreshMin = ref(3)
const saving = ref(false)

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      void store.loadPlatforms().then(() => {
        if (!platform.value) {
          platform.value = store.platforms[0]?.id ?? ''
        }
      })
    }
  }
)

function close(): void {
  emit('update:modelValue', false)
}

async function submit(): Promise<void> {
  if (!name.value.trim() || !roomInput.value.trim() || !platform.value) {
    ElMessage.warning('请填写实例名称、平台与直播间')
    return
  }
  if (!parseRoomId(roomInput.value)) {
    ElMessage.warning('直播间无法识别：直播间链接或房间号')
    return
  }
  if (!Number.isInteger(refreshMin.value) || refreshMin.value < 1) {
    ElMessage.warning('刷新间隔必须是不小于 1 的整数（分钟）')
    return
  }
  saving.value = true
  try {
    const created = await api.createInstance({
      name: name.value.trim(),
      platform: platform.value,
      roomId: roomInput.value.trim(),
      refreshIntervalSec: refreshMin.value * 60
    })
    await store.refresh()
    ElMessage.success('实例已创建')
    emit('created', created)
    close()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="props.modelValue"
    title="创建实例"
    width="580px"
    :close-on-click-modal="false"
    @close="close"
  >
    <div class="setting-row">
      <div class="setting-copy">
        <div class="setting-title">实例名称</div>
        <div class="setting-desc">便于识别的展示名</div>
      </div>
      <div class="control">
        <input v-model="name" class="field" placeholder="实例名称" />
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-copy">
        <div class="setting-title">平台</div>
        <div class="setting-desc">直播间所属平台</div>
      </div>
      <div class="control">
        <el-select v-model="platform">
          <el-option
            v-for="item in store.platforms"
            :key="item.id"
            :value="item.id"
            :label="item.displayName"
          />
        </el-select>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-copy">
        <div class="setting-title">直播间</div>
        <div class="setting-desc">直播间链接或房间号</div>
      </div>
      <div class="control">
        <input v-model="roomInput" class="field" placeholder="链接或房间号，如 122357008741" />
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-copy">
        <div class="setting-title">刷新间隔</div>
        <div class="setting-desc">自动检测开播状态的时间间隔</div>
      </div>
      <div class="control">
        <input v-model.number="refreshMin" class="field short" type="number" :min="1" step="1" />
        <span class="unit">分钟</span>
      </div>
    </div>
    <template #footer>
      <div class="dialog-actions">
        <button class="lb-btn" @click="close">取消</button>
        <button class="lb-btn lb-btn-primary" :disabled="saving" @click="submit">创建</button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}
</style>
