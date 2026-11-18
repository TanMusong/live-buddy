<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api } from '@/api/client'
import { useAppStore } from '@/stores/app'

const router = useRouter()
const store = useAppStore()

const name = ref('')
const platform = ref('')
const roomUrl = ref('')
const refreshIntervalSec = ref(30)
const saving = ref(false)

const dirty = computed(() => Boolean(name.value || roomUrl.value))

onMounted(async () => {
  await store.loadPlatforms()
  platform.value = store.platforms[0]?.id ?? ''
})

function close(): void {
  void router.push('/')
}

async function submit(): Promise<void> {
  if (!name.value.trim() || !roomUrl.value.trim() || !platform.value) {
    ElMessage.warning('请填写实例名称、平台与直播间 URL')
    return
  }
  saving.value = true
  try {
    const created = await api.createInstance({
      name: name.value.trim(),
      platform: platform.value,
      roomUrl: roomUrl.value.trim(),
      refreshIntervalSec: Number(refreshIntervalSec.value) || 30
    })
    await store.refresh()
    ElMessage.success('实例已创建（未登录）')
    void router.push(`/instances/${created.id}`)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <div class="eyebrow">NEW INSTANCE</div>
        <h1>创建实例</h1>
        <p class="subtitle">创建一个新的直播间监控实例，创建后为未登录状态。</p>
      </div>
    </div>

    <div class="settings-main">
      <div class="section-intro">
        <h2>基础信息</h2>
        <p>平台决定该实例可用的脚本与配置结构。</p>
      </div>

      <div class="settings-card">
        <div class="card-head">
          <div>
            <h3>实例信息</h3>
            <p>创建后可随时在实例设置中调整自动化配置</p>
          </div>
        </div>
        <div class="card-body">
          <div class="setting-row">
            <div class="setting-copy">
              <div class="setting-title">实例名称</div>
              <div class="setting-desc">便于识别的展示名，例如「我的直播间」</div>
            </div>
            <div class="control">
              <input v-model="name" class="field" placeholder="实例名称" />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy">
              <div class="setting-title">平台</div>
              <div class="setting-desc">不同平台的登录、监听与配置结构不同</div>
            </div>
            <div class="control">
              <select v-model="platform" class="field">
                <option v-for="item in store.platforms" :key="item.id" :value="item.id">
                  {{ item.displayName }}
                </option>
              </select>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy">
              <div class="setting-title">直播间 URL</div>
              <div class="setting-desc">要监控的直播间地址</div>
            </div>
            <div class="control">
              <input v-model="roomUrl" class="field" placeholder="https://live.douyin.com/xxxxxx" />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy">
              <div class="setting-title">刷新间隔</div>
              <div class="setting-desc">自动刷新直播间（检测开播状态）的时间间隔</div>
            </div>
            <div class="control">
              <input
                v-model.number="refreshIntervalSec"
                class="field short"
                type="number"
                :min="5"
                :max="600"
              />
              <span class="unit">秒</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="sticky-save">
      <div class="save-state" :class="{ saved: !dirty }">
        <i></i>
        {{ dirty ? '有未保存的更改' : '填写实例信息' }}
      </div>
      <div class="save-actions">
        <button class="lb-btn" @click="close">取消</button>
        <button class="lb-btn lb-btn-primary" :disabled="saving" @click="submit">创建</button>
      </div>
    </div>
  </div>
</template>
