<script setup lang="ts">
import { ref, watch } from 'vue'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'
import { useAppStore } from '@/stores/app'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; created: [] }>()

const store = useAppStore()
const formRef = ref<FormInstance>()
const submitting = ref(false)

const name = ref('')
const platform = ref('')
const roomUrl = ref('')
const refreshIntervalSec = ref(30)

const rules: FormRules = {
  name: [{ required: true, message: '请输入实例名称', trigger: 'blur' }],
  platform: [{ required: true, message: '请选择平台', trigger: 'change' }],
  roomUrl: [{ required: true, message: '请输入直播间 URL', trigger: 'blur' }],
  refreshIntervalSec: [{ required: true, message: '请输入刷新间隔', trigger: 'blur' }]
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      name.value = ''
      platform.value = store.platforms[0]?.id ?? ''
      roomUrl.value = ''
      refreshIntervalSec.value = 30
    }
  }
)

function close(): void {
  emit('update:modelValue', false)
}

async function submit(): Promise<void> {
  const valid = await formRef.value?.validate().catch(() => false)
  if (!valid) {
    return
  }
  submitting.value = true
  try {
    await store.createInstance({
      name: name.value,
      platform: platform.value,
      roomUrl: roomUrl.value,
      refreshIntervalSec: Number(refreshIntervalSec.value)
    })
    ElMessage.success('实例已创建（未登录）')
    emit('created')
    close()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <el-dialog :model-value="props.modelValue" title="创建监控实例" width="480px" @close="close">
    <el-form
      ref="formRef"
      :model="{ name, platform, roomUrl, refreshIntervalSec }"
      :rules="rules"
      label-width="110px"
    >
      <el-form-item label="实例名称" prop="name">
        <el-input v-model="name" placeholder="例如：我的直播间" />
      </el-form-item>
      <el-form-item label="平台" prop="platform">
        <el-select v-model="platform" placeholder="选择直播平台" style="width: 100%">
          <el-option
            v-for="item in store.platforms"
            :key="item.id"
            :label="item.displayName"
            :value="item.id"
          />
        </el-select>
      </el-form-item>
      <el-form-item label="直播间 URL" prop="roomUrl">
        <el-input v-model="roomUrl" placeholder="https://live.douyin.com/xxxxxx" />
      </el-form-item>
      <el-form-item label="刷新间隔（秒）" prop="refreshIntervalSec">
        <el-input-number v-model="refreshIntervalSec" :min="5" :max="600" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="close">取消</el-button>
      <el-button type="primary" :loading="submitting" @click="submit">创建</el-button>
    </template>
  </el-dialog>
</template>
