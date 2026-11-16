import type { Page } from 'playwright'
import type { LiveEvent, LiveEventPayloadMap } from '@livebuddy/shared'
import type { LiveEventBus } from '../events/bus'
import type { LoginScanResult, PlatformLoginScript, QrCodeSnapshot } from '../platforms/types'

type LoginEventKind = 'login.qr_ready' | 'login.qr_refreshed' | 'login.succeeded' | 'login.failed'

export interface LoginFlowOptions {
  instanceId: string
  /** 登录所用的浏览器页面（实例独立会话） */
  page: Page
  script: PlatformLoginScript
  events: LiveEventBus
  /** 二维码轮询间隔：用于检测页面二维码是否自动刷新，默认 2 秒 */
  qrPollIntervalMs?: number
}

export interface LoginFlowSession {
  /** 当前展示给前端的最新二维码 */
  readonly latestQr: QrCodeSnapshot | null
  /** 扫码结果（总是 resolve，失败原因在 reason 中） */
  readonly result: Promise<LoginScanResult>
  /** 停止二维码轮询（不中断扫码等待） */
  stop(): void
}

/**
 * 登录流程编排（跨平台通用部分）：
 * 打开登录页 → 轮询捕获二维码并同步前端（含自动刷新）→ 等待扫码结果 → 成功取用户名。
 * 二维码捕获与扫码判定由平台 login 脚本实现，本层不处理网页细节。
 */
export function startLoginFlow(options: LoginFlowOptions): LoginFlowSession {
  const { instanceId, page, script, events } = options
  const pollIntervalMs = options.qrPollIntervalMs ?? 2000

  let latestQr: QrCodeSnapshot | null = null
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const emit = <K extends LoginEventKind>(kind: K, payload: LiveEventPayloadMap[K]): void => {
    // K 与 payload 的配对已由签名约束，此处装配为联合类型
    events.emit({ kind, instanceId, timestamp: Date.now(), payload } as LiveEvent)
  }

  const stopPolling = (): void => {
    stopped = true
    if (timer) {
      clearTimeout(timer)
    }
  }

  const schedulePoll = (): void => {
    timer = setTimeout(runPoll, pollIntervalMs)
  }

  const runPoll = async (): Promise<void> => {
    if (stopped) {
      return
    }
    try {
      const snapshot = await script.captureQrCode(page)
      if (snapshot && snapshot.fingerprint !== latestQr?.fingerprint) {
        const isFirst = latestQr === null
        latestQr = snapshot
        emit(isFirst ? 'login.qr_ready' : 'login.qr_refreshed', { image: snapshot.image })
      }
    } catch {
      // 登录页跳转/加载中等场景本轮跳过
    }
    if (!stopped) {
      schedulePoll()
    }
  }

  const result = (async (): Promise<LoginScanResult> => {
    try {
      await page.goto(script.loginUrl)
      await script.openLogin(page)
      schedulePoll()
      const scan = await script.waitScanResult(page)
      stopPolling()
      if (scan.ok) {
        emit('login.succeeded', { username: scan.username ?? '' })
      } else {
        emit('login.failed', { reason: scan.reason ?? '扫码登录失败' })
      }
      return scan
    } catch (error) {
      stopPolling()
      const reason = error instanceof Error ? error.message : String(error)
      emit('login.failed', { reason })
      return { ok: false, reason }
    }
  })()

  return {
    get latestQr() {
      return latestQr
    },
    result,
    stop: stopPolling
  }
}
