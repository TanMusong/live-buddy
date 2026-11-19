import type { Page, Response, WebSocket } from 'playwright'
import type { LiveStatus } from '@livebuddy/shared'
import type { PlatformEventEmitter, PlatformHookScript } from '../types'
import { unmatchedBadges } from './badges'
import { GiftCatalog, type GiftResolution } from './gift-catalog'
import { parseImBatch, parseWsPushFrame, type ImEvent } from './im-protocol'
import { installDouyinCapture, type RawCapture } from './inject'

/**
 * 抖音直播 hook：直播间消息/事件的捕获与解析。
 *
 * 双通道（页面自身行为，只读监听，不点击/不发送）：
 * - **主通道：IM 消息流**（`/webcast/im/fetch/` protobuf）——聊天/进场/点赞/礼物，
 *   带昵称、等级（徽章 URL）、点赞计数；礼物带 giftId 可按图鉴精确取价
 * - **兜底通道：DOM 注入采集**（结构+文本+徽章解析）——与主通道按内容键去重
 *
 * 礼物名称与价值：监听页面自身 `gift/list`、`gift/exhibition` 响应构建礼物图鉴；
 * 消息流 giftId 校验通过才采用（字段号待礼物样本校准），否则走 DOM 解析。
 *
 * 进场事件：普通/高等级进场合并为 viewer.joined，level 供等级判断。
 */

const OFFLINE_MARKERS = ['直播已结束', '已结束直播', '主播已下播', '未开播', '暂未开播', '主播不在']
const LIVE_MARKERS = ['正在直播', '直播中']

/**
 * 强结束标记（页面结束文案/房间结束广播）：命中即可判定下播。
 * 只用这些做「覆盖进房缓存」的判定——「未开播」等弱词可能出现在弹幕里。
 */
const STREAM_END_MARKERS = ['直播已结束', '已结束直播', '主播已下播', '下播了']

/** 同一次送礼的重复礼物消息去重窗口（实测成对消息间隔约 2~3 秒） */
const GIFT_DEDUP_WINDOW_MS = 5000

/** 每个页面的礼物图鉴（响应监听只挂一次） */
/** 礼物图鉴（进程内共享：任一页面抓到 gift/list 即全体受益；响应监听每页只挂一次） */
const sharedCatalog = new GiftCatalog()
const catalogWatched = new WeakSet<Page>()

/** 页面观测到的 room/web/enter 状态快照（被动观测，随页面自身请求刷新） */
interface RoomEnterSignal {
  /** data.data[0].status：2=直播中，4=已结束（单次抓包实测） */
  roomStatus?: number
  /** data.web_stream_url 是否存在（实测仅开播房间返回） */
  hasStreamUrl?: boolean
  /** data.data[0].title：直播间名称（非主播名） */
  title?: string
  /** data.user.avatar_thumb：主播头像 */
  anchorAvatarUrl?: string
}

/** 页面观测到的登录用户信息（user-info 请求） */
interface LoginSignal {
  /** 登录用户名（请求数据） */
  nickname?: string
  /** 登录是否失效（user-info 返回错误形态，或进房响应带登录引导） */
  expired?: boolean
}

const loginUserSignals = new WeakMap<Page, LoginSignal>()

const enterSignals = new WeakMap<Page, RoomEnterSignal>()
const enterWatched = new WeakSet<Page>()

/** 监听页面自身的 room/web/enter 与 user-info 响应，缓存直播间/登录用户事实（只读观测，不伪造请求） */
function watchRoomEnter(page: Page): void {
  if (enterWatched.has(page)) {
    return
  }
  enterWatched.add(page)
  page.on('response', (response: Response) => {
    const url = response.url()
    if (/user\/me|query\/user|profile\/self|im\/user\/info|user_info/.test(url)) {
      void response
        .text()
        .then((body) => {
          const parsed: unknown = JSON.parse(body)
          const nickname = pickNickname(parsed, 0)
          const prev = loginUserSignals.get(page) ?? {}
          if (nickname) {
            loginUserSignals.set(page, { ...prev, nickname, expired: false })
            return
          }
          // 仅 user/me 的错误形态判定登录失效；其余 user_info 类接口
          // （如 get_sec_ts 的 {"message":"success"}）不作数，避免误判
          if (/webcast\/user\/me\//.test(url)) {
            loginUserSignals.set(page, { ...prev, expired: true })
          }
        })
        .catch(() => undefined)
      return
    }
    if (!/webcast\/room\/web\/enter/.test(url)) {
      return
    }
    void response
      .text()
      .then((body) => {
        const parsed: unknown = JSON.parse(body)
        const data = (
          parsed as { data?: { data?: unknown; web_stream_url?: unknown; user?: unknown } }
        )?.data
        const room = Array.isArray(data?.data) ? (data.data[0] as Record<string, unknown>) : null
        const signal = {
          roomStatus: typeof room?.status === 'number' ? room.status : undefined,
          hasStreamUrl: Boolean(data?.web_stream_url),
          title:
            typeof room?.title === 'string' && room.title.trim() ? room.title.trim() : undefined,
          anchorAvatarUrl: pickAvatarUrl(data?.user)
        }
        enterSignals.set(page, signal)
        // 证据点：进房响应（request）到达即记录——若下播时页面会重发该请求，
        // 这里能直接看到 status 翻转，下播监听即可完全走 request
        console.log(
          `[douyin] 进房响应: status=${signal.roomStatus ?? '—'} 流=${signal.hasStreamUrl ? '有' : '无'} title=${signal.title ?? '—'}`
        )
      })
      .catch(() => undefined)
  })
}

/** 从 user-info 响应里提取昵称（与登录脚本 pickUsername 同规则） */
function pickNickname(node: unknown, depth: number): string {
  if (depth > 6 || node === null || typeof node !== 'object') {
    return ''
  }
  for (const key of ['nickname', 'user_name', 'display_name', 'screen_name']) {
    const value = (node as Record<string, unknown>)[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  for (const value of Object.values(node as Record<string, unknown>)) {
    const found = pickNickname(value, depth + 1)
    if (found) {
      return found
    }
  }
  return ''
}

/** 从 room/web/enter 的 data.user 提取主播头像 */
function pickAvatarUrl(userNode: unknown): string | undefined {
  const thumb = (userNode as { avatar_thumb?: { url_list?: unknown } } | null)?.avatar_thumb
  const list = thumb?.url_list
  if (Array.isArray(list) && typeof list[0] === 'string' && /^https?:/i.test(list[0])) {
    return list[0]
  }
  return undefined
}

/** room/web/enter 的房间 status → 开播状态（未覆盖的取值回退 DOM 判定） */
function mapRoomStatus(status: number | undefined): LiveStatus | null {
  if (status === 2) {
    return 'live'
  }
  if (status === 4) {
    return 'offline'
  }
  return null
}

function getCatalog(page: Page): GiftCatalog {
  if (!catalogWatched.has(page)) {
    catalogWatched.add(page)
    const onResponse = (response: Response): void => {
      const url = response.url()
      if (!/webcast\/gift\/(list|exhibition)/.test(url)) {
        return
      }
      void response
        .text()
        .then((body) => {
          if (url.includes('exhibition')) {
            sharedCatalog.loadFromExhibitionResponse(body)
          } else {
            sharedCatalog.loadFromGiftListResponse(body)
          }
        })
        .catch(() => undefined)
    }
    page.on('response', onResponse)
  }
  return sharedCatalog
}

/** 礼物图鉴可能晚于事件到达：短轮询等待解析结果 */
async function resolveGift(
  catalog: GiftCatalog,
  input: { imageUrls?: string[]; name?: string }
): Promise<GiftResolution> {
  for (let i = 0; i < 20; i++) {
    const resolved = catalog.resolve(input)
    if (resolved.value !== undefined || catalog.size > 0) {
      return resolved
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  return catalog.resolve(input)
}

/** 已告警过的徽章 URL（按 URL 去重，避免刷屏） */
const warnedBadgeUrls = new Set<string>()

/**
 * 等级徽章未命中任何已知模式时输出告警（特殊徽章很多，规则需持续补充）。
 * 告警携带原始徽章 URL，供离线分析后补充匹配规则。
 */
function warnUnmatchedBadges(channel: string, user: string, badges: string[] | undefined): void {
  if (!badges?.length) {
    return
  }
  const unknown = unmatchedBadges({ badges }).filter((u) => {
    if (warnedBadgeUrls.has(u)) {
      return false
    }
    warnedBadgeUrls.add(u)
    return true
  })
  if (unknown.length > 0) {
    console.warn(
      `[douyin] 未识别的等级徽章（请补充匹配规则） channel=${channel} user=${user}:`,
      unknown.slice(0, 5).join(' ')
    )
  }
}

export const hook: PlatformHookScript = {
  async openRoom(page: Page, roomUrl: string): Promise<void> {
    // 先挂礼物图鉴与状态监听，再导航（相关响应在页面加载期就会到达）
    getCatalog(page)
    watchRoomEnter(page)
    await page.goto(roomUrl, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page
      .locator('[class*="webcast-chatroom___list"]')
      .first()
      .waitFor({ timeout: 30000 })
      .catch(() => undefined)
  },

  async detectLiveStatus(page: Page): Promise<LiveStatus> {
    const signal = enterSignals.get(page)
    // 页面强结束标记最优先：进房响应缓存是页面加载时的旧值，下播后不会自更新，
    // 结束文案才是最新证据（消息流结束标记命中时缓存已被改写为 4）
    const text = await page.evaluate(() => (document.body?.innerText ?? '').slice(0, 4000))
    if (STREAM_END_MARKERS.some((m) => text.includes(m))) {
      if (signal?.roomStatus !== 4) {
        console.warn(
          `[douyin] 开播检测: DOM 结束标记命中，覆盖进房缓存状态=${signal?.roomStatus ?? '无'}`
        )
      }
      return 'offline'
    }
    const byRequest = mapRoomStatus(signal?.roomStatus)
    if (byRequest) {
      return byRequest
    }
    // DOM 兜底：enter 响应未捕获 / 状态取值未覆盖
    if (OFFLINE_MARKERS.some((m) => text.includes(m))) {
      return 'offline'
    }
    const hasChatroom = await page.locator('[class*="webcast-chatroom___list"]').count()
    if (hasChatroom > 0) {
      return 'live'
    }
    if (LIVE_MARKERS.some((m) => text.includes(m))) {
      return 'live'
    }
    return 'unknown'
  },

  pageFacts(page: Page): {
    title?: string
    anchorAvatarUrl?: string
    loginUsername?: string
    loginExpired?: boolean
  } {
    const enter = enterSignals.get(page)
    const login = loginUserSignals.get(page)
    return {
      title: enter?.title,
      anchorAvatarUrl: enter?.anchorAvatarUrl,
      loginUsername: login?.nickname,
      loginExpired: login?.expired
    }
  },
  async subscribeMessages(page: Page, emit: PlatformEventEmitter): Promise<() => void> {
    const catalog = getCatalog(page)
    const recentKeys = new Set<string>()
    const recentOrder: string[] = []
    /** 礼物去重：key → 最近出现时间（滑动窗口） */
    const recentGifts = new Map<string, number>()

    const remember = (key: string): boolean => {
      if (recentKeys.has(key)) {
        return false
      }
      recentKeys.add(key)
      recentOrder.push(key)
      if (recentOrder.length > 500) {
        const old = recentOrder.shift()
        if (old) {
          recentKeys.delete(old)
        }
      }
      return true
    }

    // ===== 事件装配（IM 与 DOM 共用去重键，后到者丢弃） =====

    /** 等级/粉丝团等级 → 事件载荷片段（缺省字段不带） */
    const levelInfo = (
      level?: number,
      levelRange?: [number, number],
      fansLevel?: number
    ): { level?: number; levelRange?: [number, number]; fansLevel?: number } => ({
      ...(level !== undefined ? { level } : {}),
      ...(levelRange !== undefined ? { levelRange } : {}),
      ...(fansLevel !== undefined ? { fansLevel } : {})
    })

    const publishChat = (
      user: string,
      content: string,
      level?: number,
      levelRange?: [number, number],
      fansLevel?: number
    ): void => {
      if (!remember(`chat|${user}|${content}|${Math.floor(Date.now() / 3000)}`)) {
        return
      }
      emit({
        kind: 'chat.message',
        payload: { user, content, ...levelInfo(level, levelRange, fansLevel) }
      })
    }

    const publishEnter = (
      user: string,
      level?: number,
      levelRange?: [number, number],
      fansLevel?: number
    ): void => {
      if (!remember(`enter|${user}|${Math.floor(Date.now() / 2000)}`)) {
        return
      }
      emit({
        kind: 'viewer.joined',
        payload: { user, ...levelInfo(level, levelRange, fansLevel) }
      })
    }

    const publishLike = (
      user: string,
      count?: number,
      level?: number,
      levelRange?: [number, number],
      fansLevel?: number
    ): void => {
      if (!remember(`like|${user}|${Math.floor(Date.now() / 2000)}`)) {
        return
      }
      emit({
        kind: 'like.received',
        payload: {
          user,
          ...(count !== undefined && count > 0 ? { count } : {}),
          ...levelInfo(level, levelRange, fansLevel)
        }
      })
    }

    const publishGift = (
      user: string,
      giftName: string,
      count: number,
      value?: number,
      giftId?: number,
      level?: number,
      levelRange?: [number, number],
      fansLevel?: number
    ): void => {
      // 同一次送礼会先后到达两条相同的礼物消息（实测间隔约 2~3 秒），
      // 分桶去重会被时间边界漏过——改用滑动时间窗按 用户+礼物+数量 去重
      const key = `gift|${user}|${giftId ?? giftName}|${count}`
      const now = Date.now()
      for (const [k, ts] of recentGifts) {
        if (now - ts > GIFT_DEDUP_WINDOW_MS) {
          recentGifts.delete(k)
        }
      }
      if (recentGifts.has(key)) {
        return
      }
      recentGifts.set(key, now)
      emit({
        kind: 'gift.received',
        payload: {
          user,
          giftName,
          count,
          ...(value !== undefined ? { value } : {}),
          ...(giftId !== undefined ? { giftId } : {}),
          ...levelInfo(level, levelRange, fansLevel)
        }
      })
    }

    // ===== 主通道：IM 消息流（protobuf） =====

    const onImResponse = (response: Response): void => {
      if (!response.url().includes('/webcast/im/fetch/')) {
        return
      }
      void response
        .body()
        .then((body) => {
          if (body.length < 100) {
            return
          }
          for (const event of parseImBatch(body)) {
            onImEvent(event)
          }
        })
        .catch(() => undefined)
    }

    const onImEvent = (event: ImEvent): void => {
      if (event.type === 'roomNotice') {
        // 房间广播：留日志（结束/欢迎等通知）；命中结束标记即判定下播
        console.log(`[douyin] 房间消息: ${event.text}`)
        if (STREAM_END_MARKERS.some((m) => event.text.includes(m))) {
          console.warn(`[douyin] 消息流结束标记命中，判定直播结束: ${event.text}`)
          enterSignals.set(page, {
            ...(enterSignals.get(page) ?? {}),
            roomStatus: 4,
            hasStreamUrl: false
          })
          // 上报「直播间关闭」事件（运行时据此回到按间隔刷新网页的循环）
          emit({ kind: 'live.status_changed', payload: { liveStatus: 'offline' } })
        }
        return
      }
      warnUnmatchedBadges('im', event.user.nickname, event.user.badges)
      const u = event.user
      switch (event.type) {
        case 'chat':
          publishChat(u.nickname, event.content, u.level, u.levelRange, u.fanLevel)
          break
        case 'enter':
          // 普通进场与高等级进场合并为一条
          publishEnter(u.nickname, u.level, u.levelRange, u.fanLevel)
          break
        case 'like':
          publishLike(u.nickname, event.count, u.level, u.levelRange, u.fanLevel)
          break
        case 'gift': {
          // giftId 字段号尚待礼物样本校准：图鉴命中取准确名称/价值；
          // 未命中则用消息自带名称兜底发出（不猜价值），并留日志供校准
          const info = event.giftId !== undefined ? catalog.getById(event.giftId) : undefined
          const name = info?.name ?? event.giftName ?? '礼物'
          console.log(
            `[douyin] 礼物消息 im: user=${u.nickname} giftId=${event.giftId ?? '—'} name=${name} count=${event.count} 图鉴=${info ? `${info.name}/${info.value}钻` : '未命中'}`
          )
          publishGift(
            u.nickname,
            name,
            event.count,
            info?.value,
            info?.id ?? event.giftId,
            u.level,
            u.levelRange,
            u.fanLevel
          )
          break
        }
      }
    }

    // ===== 兜底通道：DOM 注入采集 =====

    const onRaw = (raw: RawCapture): void => {
      warnUnmatchedBadges('dom', raw.user, raw.badges)
      switch (raw.type) {
        case 'chat':
          publishChat(raw.user, raw.content ?? '', raw.level, raw.levelRange, raw.fanLevel)
          break
        case 'enter':
          publishEnter(raw.user, raw.level, raw.levelRange, raw.fanLevel)
          break
        case 'like':
          publishLike(raw.user, raw.count, raw.level, raw.levelRange, raw.fanLevel)
          break
        case 'gift': {
          const count = raw.count ?? 1
          void resolveGift(catalog, {
            imageUrls: raw.imageUrls ?? [],
            name: raw.giftName
          }).then((resolved) => {
            console.log(
              `[douyin] 礼物消息 dom: user=${raw.user} rawName=${raw.giftName ?? '—'} resolved=${resolved.name ?? '—'} value=${resolved.value ?? '—'}`
            )
            publishGift(
              raw.user,
              resolved.name ?? raw.giftName ?? '礼物',
              count,
              resolved.value,
              resolved.giftId,
              raw.level,
              raw.levelRange,
              raw.fanLevel
            )
          })
          break
        }
      }
    }

    // ===== 实时主通道：WebSocket 推送（webcast/im/push/v2，PushFrame#8=gzip Messages） =====
    // im/fetch 只在进房时给历史批，实时消息走 WS——两条通道共用 onImEvent 解析

    let stopped = false
    const onWsFrame = (frame: { payload: Buffer | string }): void => {
      if (stopped) {
        return
      }
      const raw = frameToBuffer(frame)
      if (!raw) {
        return
      }
      for (const event of parseWsPushFrame(raw)) {
        onImEvent(event)
      }
    }
    const onWebSocket = (ws: WebSocket): void => {
      ws.on('framereceived', onWsFrame)
    }

    await page
      .exposeFunction('__livebuddyEmit', (raw: RawCapture) => {
        onRaw(raw)
      })
      .catch(() => {
        // 同一页面重复订阅时忽略重复暴露
      })
    await page.addInitScript(installDouyinCapture)
    await page.evaluate(installDouyinCapture).catch(() => undefined)
    page.on('response', onImResponse)
    page.on('websocket', onWebSocket)

    return () => {
      stopped = true
      page.off('response', onImResponse)
      page.off('websocket', onWebSocket)
      page
        .evaluate(() => {
          const w = window as unknown as { __livebuddyStop?: () => void }
          w.__livebuddyStop?.()
        })
        .catch(() => undefined)
    }
  }
}

/** WS 帧负载兼容 Buffer / string / { payload } 包装 */
function frameToBuffer(frame: unknown): Buffer | null {
  if (typeof frame === 'string') {
    return null
  }
  if (Buffer.isBuffer(frame)) {
    return frame
  }
  if (frame instanceof ArrayBuffer) {
    return Buffer.from(frame)
  }
  if (frame instanceof Uint8Array) {
    return Buffer.from(frame)
  }
  const wrapped = (frame as { payload?: unknown } | null)?.payload
  if (wrapped !== undefined && wrapped !== null) {
    return frameToBuffer(wrapped)
  }
  return null
}
