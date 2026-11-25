import type { LiveEventKind, LiveEventPayloadMap, LiveStatus } from '@livebuddy/shared'
import type { Page } from 'playwright'

/** 平台脚本产出的事件（instanceId / timestamp 由调用方补齐） */
export interface PlatformEvent {
  kind: LiveEventKind
  payload: LiveEventPayloadMap[LiveEventKind]
}

export type PlatformEventEmitter = (event: PlatformEvent) => void

/** 二维码快照：fingerprint 变化即表示二维码已自动刷新 */
export interface QrCodeSnapshot {
  /** 可展示给用户的图片（Data URL 或链接） */
  image: string
  /** 二维码内容指纹，用于判断二维码是否刷新 */
  fingerprint: string
  capturedAt: number
}

export interface LoginScanResult {
  ok: boolean
  /** 登录成功时从平台获取的用户名 */
  username?: string
  /** 失败原因（页面提示等） */
  reason?: string
}

/** 登录状态检查结果（取消登录兜底：导航站点后判定，扫码可能已在手机完成） */
export interface LoginCheckResult {
  loggedIn: boolean
  username?: string
}

/**
 * 登录脚本：登录入口唤起、二维码捕获、扫码结果判定、登录失效识别。
 * 二维码是否自动刷新由登录流程统一轮询 captureQrCode 判断，脚本只负责「拍下当前码」。
 */
export interface PlatformLoginScript {
  /**
   * 在登录入口页唤起登录入口（如弹出扫码弹层）；登录页直接展示二维码的平台可空实现。
   * 登录入口页为**直播间 URL**（登录同时可观测直播间事实，如主播头像）；
   * 页面不会主动拉起登录时，点击页面上的登录节点触发。
   */
  openLogin(page: Page): Promise<void>
  /** 捕获登录页当前二维码；页面暂无二维码时返回 null */
  captureQrCode(page: Page): Promise<QrCodeSnapshot | null>
  /**
   * 等待扫码结果（成功自动跳转 / 失败给出提示）。
   * 可通过 emit 上报中间进度（如 login.scanned「已扫码待确认」）。
   */
  waitScanResult(page: Page, emit: PlatformEventEmitter): Promise<LoginScanResult>
  /** 依据直播间页面 request 数据判断登录是否失效（user-info 响应形态） */
  isLoginExpired(page: Page): Promise<boolean>
  /**
   * 取消登录兜底：导航站点并判断当前登录状态（关闭登录弹窗时用，扫码可能已在手机完成）。
   * 已登录返回 loggedIn=true（用户名尽力提取），未登录返回 loggedIn=false。
   */
  checkLoginStatus(page: Page): Promise<LoginCheckResult>
}

/**
 * 直播间 hook 脚本：开播状态判定与消息监听（依据直播间 HTML）。
 * 注意：直播间网页的具体处理逻辑尚未实现，各平台先保持桩实现。
 */
/** 页面被动观测到的事实（request 数据，非 DOM） */
export interface RoomPageFacts {
  /** 直播间名称（房间标题，非主播名） */
  title?: string
  /** 主播头像 */
  anchorAvatarUrl?: string
  /** 登录用户名（user-info 响应） */
  loginUsername?: string
  /** 登录是否失效（user-info 返回错误形态） */
  loginExpired?: boolean
  /** 房间是否开启匿名（缺失=未知）：匿名房间发送消息用脱敏称呼 */
  roomAnonymized?: boolean
}

export interface PlatformHookScript {
  /** 打开直播间页面并等待可交互 */
  openRoom(page: Page, roomUrl: string): Promise<void>
  /** 根据页面 HTML 判断主播是否开播 */
  detectLiveStatus(page: Page): Promise<LiveStatus>
  /** 页面 request 观测到的直播间/登录用户事实 */
  pageFacts(page: Page): RoomPageFacts
  /** 被动观测直播间事实（进房/用户信息响应）；登录等阶段提前挂载即可早拿主播头像等 */
  observeRoomFacts(page: Page): void
  /** 订阅直播间消息并翻译为统一事件，返回取消订阅函数 */
  subscribeMessages(page: Page, emit: PlatformEventEmitter): Promise<() => void>
}

/** 回复脚本：在直播间发送弹幕/回复 */
export interface PlatformReplyScript {
  /**
   * 发送弹幕（经发送队列串行/节流，见 core/automation/send-queue）。
   * @param options.maxQueuedMessages 队列容量（实例配置「最大消息队列」）；待发超出丢弃最早，缺省 3
   */
  sendChat(page: Page, content: string, options?: { maxQueuedMessages?: number }): Promise<void>
}

/**
 * 平台脚本包：每个平台一个独立目录，包含 login / hook / reply 三部分。
 * 平台差异（登录逻辑、直播间 hook、回复方式）全部隔离在各自脚本包内。
 */
export interface PlatformScriptPack {
  readonly id: string
  readonly displayName: string
  /** 房间号 → 直播间链接（数据只存房间号，需要链接时现拼） */
  roomUrl(roomId: string): string
  readonly login: PlatformLoginScript
  readonly hook: PlatformHookScript
  readonly reply: PlatformReplyScript
}
