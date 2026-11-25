import type { Page } from 'playwright'
import type { LiveEvent, LiveEventPayloadMap } from '@livebuddy/shared'
import { publicErrorText } from '../errors'
import type { LiveEventBus } from '../events/bus'
import type {
  LoginScanResult,
  PlatformEvent,
  PlatformLoginScript,
  QrCodeSnapshot
} from '../platforms/types'

type LoginEventKind =
  'login.qr_ready' | 'login.qr_refreshed' | 'login.scanned' | 'login.succeeded' | 'login.failed'

export interface LoginFlowOptions {
  instanceId: string
  /** 登录所用的浏览器页面（实例独立会话） */
  page: Page
  script: PlatformLoginScript
  events: LiveEventBus
  /** 登录入口页 URL（直播间 URL：登录同时可观测直播间事实） */
  entryUrl: string
  /** 二维码轮询间隔：用于检测页面二维码是否自动刷新，默认 2 秒 */
  qrPollIntervalMs?: number
  /** 等待扫码的总超时（二维码过期自动刷新不计入失败），默认 5 分钟 */
  waitTimeoutMs?: number
}

export interface LoginFlowSession {
  /** 当前展示给前端的最新二维码 */
  readonly latestQr: QrCodeSnapshot | null
  /** 扫码结果（总是 resolve；取消/超时/失败原因在 reason 中） */
  readonly result: Promise<LoginScanResult>
  /** 取消登录：停止轮询、忽略后续事件并结束等待（用于被新会话取代或实例删除） */
  stop(): void
}

/**
 * 登录流程编排（跨平台通用部分）：
 * 打开登录入口页（直播间 URL）→ 轮询捕获二维码并同步前端（含自动刷新）→ 等待扫码结果 → 成功取用户名。
 * 二维码捕获与扫码判定由平台 login 脚本实现，本层不处理网页细节。
 */
export function startLoginFlow(options: LoginFlowOptions): LoginFlowSession {
  const { instanceId, page, script, events } = options
  const pollIntervalMs = options.qrPollIntervalMs ?? 2000

  let latestQr: QrCodeSnapshot | null = null
  let polling = true
  let silenced = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancelWait: ((result: LoginScanResult) => void) | undefined

  const emit = <K extends LoginEventKind>(kind: K, payload: LiveEventPayloadMap[K]): void => {
    if (silenced) {
      return
    }
    // K 与 payload 的配对已由签名约束，此处装配为联合类型
    events.emit({ kind, instanceId, timestamp: Date.now(), payload } as LiveEvent)
  }

  /** 供平台脚本上报登录进度（自动补齐 instanceId / timestamp；取消后静音） */
  const emitPlatform = (event: PlatformEvent): void => {
    if (silenced) {
      return
    }
    events.emit({
      kind: event.kind,
      instanceId,
      timestamp: Date.now(),
      payload: event.payload
    } as LiveEvent)
  }

  const stopPolling = (): void => {
    polling = false
    if (timer) {
      clearTimeout(timer)
    }
  }

  const schedulePoll = (): void => {
    timer = setTimeout(runPoll, pollIntervalMs)
  }

  const runPoll = async (): Promise<void> => {
    if (!polling) {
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
    if (polling) {
      schedulePoll()
    }
  }

  const cancelled = new Promise<LoginScanResult>((resolve) => {
    cancelWait = resolve
  })

  const result = (async (): Promise<LoginScanResult> => {
    try {
      // domcontentloaded 即继续：直播间页资源多（拉流等），等全量 load 会让登录迟迟不起步；
      // 事实观测/头像同步由调用方在导航前挂载，与登录并行推进、互不阻塞
      await page.goto(options.entryUrl, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await script.openLogin(page)
      schedulePoll()
      const waitTimeoutMs = options.waitTimeoutMs ?? 5 * 60 * 1000
      const scan = await Promise.race([
        script.waitScanResult(page, emitPlatform),
        new Promise<LoginScanResult>((resolve) =>
          setTimeout(() => resolve({ ok: false, reason: '等待扫码超时' }), waitTimeoutMs)
        ),
        cancelled
      ])
      stopPolling()
      if (scan.ok) {
        emit('login.succeeded', { username: scan.username ?? '' })
      } else {
        emit('login.failed', { reason: scan.reason ?? '扫码登录失败' })
      }
      return scan
    } catch (error) {
      stopPolling()
      // 用户可见原因只保留异常名称级信息（不出现 page.goto 等代码细节）
      const reason = publicErrorText(error)
      emit('login.failed', { reason })
      return { ok: false, reason }
    }
  })()

  return {
    get latestQr() {
      return latestQr
    },
    result,
    stop: () => {
      silenced = true
      stopPolling()
      cancelWait?.({ ok: false, reason: '登录流程已取消' })
    }
  }
}
