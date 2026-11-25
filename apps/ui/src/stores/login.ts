import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { LiveEvent } from '@livebuddy/shared'

export type LoginDialogStatus = 'waiting' | 'scanned' | 'succeeded' | 'failed'

/** 登录二维码弹窗状态：由 WebSocket 登录事件驱动 */
export const useLoginStore = defineStore('login', () => {
  const activeInstanceId = ref<string | null>(null)
  const qrImage = ref<string | null>(null)
  const status = ref<LoginDialogStatus>('waiting')
  const message = ref('')
  const username = ref('')

  function openFor(instanceId: string): void {
    activeInstanceId.value = instanceId
    qrImage.value = null
    status.value = 'waiting'
    message.value = '正在获取登录二维码…'
    username.value = ''
  }

  function close(): void {
    activeInstanceId.value = null
    qrImage.value = null
  }

  function handleEvent(event: LiveEvent): void {
    if (!activeInstanceId.value || event.instanceId !== activeInstanceId.value) {
      return
    }
    switch (event.kind) {
      case 'login.qr_ready':
      case 'login.qr_refreshed':
        qrImage.value = event.payload.image
        status.value = 'waiting'
        message.value = '请使用「抖音 APP」扫码登录'
        break
      case 'login.scanned':
        status.value = 'scanned'
        message.value = '已扫码，请在手机上确认登录'
        break
      case 'login.succeeded':
        status.value = 'succeeded'
        username.value = event.payload.username
        message.value = '登录成功'
        break
      case 'login.failed':
        status.value = 'failed'
        message.value = event.payload.reason
        break
      case 'login.expired':
        status.value = 'failed'
        message.value = '登录已失效，请重新登录'
        break
      default:
        break
    }
  }

  return { activeInstanceId, qrImage, status, message, username, openFor, close, handleEvent }
})
