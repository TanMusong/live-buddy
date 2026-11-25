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
  /** data.user.id：主播 uid（主播消息识别用——按 ID 判定，不按消息内容） */
  anchorUid?: string
  /** data.user.nickname：主播昵称 */
  anchorName?: string
  /** 房间是否开启匿名（room_auth.UserCard===false；缺失=未知）：发送消息用脱敏称呼 */
  roomAnonymized?: boolean
}

/** 页面观测到的登录用户信息（user-info 请求） */
interface LoginSignal {
  /** 登录用户名（请求数据） */
  nickname?: string
  /** 登录用户 ID（user/me 等响应的 id；与 @ 消息的被 @ 用户 uid 比对用） */
  userId?: string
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
    // 登录用户信号只认「自身资料」接口：im/user/info 等会返回任意用户的资料
    // （实测出现路人昵称/uid 污染信号），不参与登录用户判定
    if (/user\/me|query\/user|profile\/self/.test(url)) {
      void response
        .text()
        .then((body) => {
          const parsed: unknown = JSON.parse(body)
          const { nickname, userId } = pickLoginUser(parsed, 0)
          const prev = loginUserSignals.get(page) ?? {}
          if (nickname) {
            loginUserSignals.set(page, {
              ...prev,
              nickname,
              userId: userId ?? prev.userId,
              expired: false
            })
            if (userId && userId !== prev.userId) {
              console.log(`[douyin] 登录用户: nick=${nickname} uid=${userId}`)
            }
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
        const roomAuth = (room?.room_auth ?? null) as Record<string, unknown> | null
        const userCard = roomAuth?.UserCard
        const signal = {
          roomStatus: typeof room?.status === 'number' ? room.status : undefined,
          hasStreamUrl: Boolean(data?.web_stream_url),
          title:
            typeof room?.title === 'string' && room.title.trim() ? room.title.trim() : undefined,
          anchorAvatarUrl: pickAvatarUrl(data?.user),
          ...pickAnchorIdentity(data?.user),
          // 匿名房间判定（2026-11 双直播房间对照实测）：room_auth.UserCard===false
          ...(typeof userCard === 'boolean' ? { roomAnonymized: !userCard } : {})
        }
        enterSignals.set(page, signal)
        // 证据点：进房响应（request）到达即记录——若下播时页面会重发该请求，
        // 这里能直接看到 status 翻转，下播监听即可完全走 request
        console.log(
          `[douyin] 进房响应: status=${signal.roomStatus ?? '—'} 流=${signal.hasStreamUrl ? '有' : '无'} 匿名=${signal.roomAnonymized === undefined ? '未知' : signal.roomAnonymized ? '开' : '关'} title=${signal.title ?? '—'}`
        )
      })
      .catch(() => undefined)
  })
}

/** 从 user-info 响应里提取登录用户（昵称与登录脚本 pickUsername 同规则；uid 取同节点的 id） */
function pickLoginUser(node: unknown, depth: number): { nickname?: string; userId?: string } {
  if (depth > 6 || node === null || typeof node !== 'object') {
    return {}
  }
  const rec = node as Record<string, unknown>
  for (const key of ['nickname', 'user_name', 'display_name', 'screen_name']) {
    const value = rec[key]
    if (typeof value === 'string' && value.trim()) {
      const idVal = rec.id ?? rec.user_uid ?? rec.uid
      const userId =
        typeof idVal === 'number' && Number.isFinite(idVal)
          ? String(idVal)
          : typeof idVal === 'string' && /^\d+$/.test(idVal)
            ? idVal
            : undefined
      return { nickname: value.trim(), ...(userId ? { userId } : {}) }
    }
  }
  for (const value of Object.values(rec)) {
    const found = pickLoginUser(value, depth + 1)
    if (found.nickname) {
      return found
    }
  }
  return {}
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

/**
 * 从 room/web/enter 的 data.user 提取主播身份（主播消息控制功能取数用）：
 * 主播消息按 uid 识别（结构标记），不按消息内容匹配。
 */
function pickAnchorIdentity(userNode: unknown): { anchorUid?: string; anchorName?: string } {
  if (userNode === null || typeof userNode !== 'object') {
    return {}
  }
  const rec = userNode as Record<string, unknown>
  // id_str 是实测字段（data.user 不带数字 id 时的字符串 uid）；其余为容错别名
  const idVal = rec.id ?? rec.id_str ?? rec.user_uid ?? rec.uid
  const anchorUid =
    typeof idVal === 'number' && Number.isFinite(idVal)
      ? String(idVal)
      : typeof idVal === 'string' && /^\d+$/.test(idVal)
        ? idVal
        : undefined
  const nameVal = rec.nickname ?? rec.nick_name ?? rec.name
  const anchorName = typeof nameVal === 'string' && nameVal.trim() ? nameVal.trim() : undefined
  return {
    ...(anchorUid ? { anchorUid } : {}),
    ...(anchorName ? { anchorName } : {})
  }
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
 * 事件到达延迟告警阈值（毫秒）：消息时间 → 进入管线的间隔超阈值即留证据，
 * 用于区分「网络/通道送达慢」与「发送队列卡住」两类延迟（2026-11 延迟排查）。
 */
const DELIVERY_LAG_WARN_MS = 3000

/** 匿名房占位 uid（实测所有匿名用户共用 111111） */
const ANON_PLACEHOLDER_UID = '111111'

/**
 * 同用户身份键（D26）：真 uid 优先；匿名占位 uid 时取 User#73 脱敏 id 作代理键
 * （匿名房实测每人唯一且跨消息稳定），secUid 兜底——保证匿名房间冷却/去重按人区分。
 */
function identityKeyOf(user: { id: string; maskedId?: string; secUid?: string }): string {
  if (user.id && user.id !== ANON_PLACEHOLDER_UID) {
    return user.id
  }
  return user.maskedId ?? user.secUid ?? user.id
}

function warnDeliveryLag(kind: string, user: string, sentAt: number | undefined): void {
  if (sentAt === undefined) {
    return
  }
  const lag = Date.now() - sentAt
  if (lag > DELIVERY_LAG_WARN_MS) {
    console.warn(
      `[douyin] 事件到达延迟: kind=${kind} user=${user} 延迟=${Math.round(lag / 1000)}s（消息时间→入管线）`
    )
  }
}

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

  /** 被动观测直播间事实（进房/用户信息响应）；登录等阶段提前挂载即可早拿主播头像 */
  observeRoomFacts(page: Page): void {
    watchRoomEnter(page)
  },

  pageFacts(page: Page): {
    title?: string
    anchorAvatarUrl?: string
    loginUsername?: string
    loginExpired?: boolean
    roomAnonymized?: boolean
  } {
    const enter = enterSignals.get(page)
    const login = loginUserSignals.get(page)
    return {
      title: enter?.title,
      anchorAvatarUrl: enter?.anchorAvatarUrl,
      loginUsername: login?.nickname,
      loginExpired: login?.expired,
      roomAnonymized: enter?.roomAnonymized
    }
  },
  async subscribeMessages(page: Page, emit: PlatformEventEmitter): Promise<() => void> {
    /** 事件处理起点：早于它发出的消息（im/fetch 进房历史批）一律不处理 */
    const captureStart = Date.now()
    /** 历史批判定：消息自带时间早于本次处理起点即历史批（无时间戳的 DOM 通道不判） */
    const isPreCapture = (sentAt: number | undefined): boolean =>
      sentAt !== undefined && sentAt < captureStart
    const catalog = getCatalog(page)
    const recentKeys = new Set<string>()
    const recentOrder: string[] = []
    /** 礼物去重：key → 最近出现时间（滑动窗口） */
    const recentGifts = new Map<string, number>()
    /** 跨房间消息忽略计数（限流取证日志） */
    let crossRoomSkipped = 0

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

    /** 房间已开启匿名（room_auth.UserCard=false）：事件带 anonymized 标记，发送侧据此用脱敏称呼 */
    const roomAnonymized = (): boolean => enterSignals.get(page)?.roomAnonymized === true

    /**
     * 「正常用户消息」判据 = 有发送者 id（IM 通道，User#1 uid）。
     * DOM 兜底通道无 id，且会把「来了/送出了/点赞了」横幅误收为聊天——
     * 无 id 一律不作为用户消息（IM 实测已覆盖全部真实聊天）。
     */
    const publishChat = (
      user: string,
      content: string,
      level?: number,
      levelRange?: [number, number],
      fansLevel?: number,
      userId?: string,
      sentAt?: number,
      mentionsSelf?: boolean,
      fromAnchor?: boolean
    ): void => {
      if (!userId) {
        return
      }
      if (isPreCapture(sentAt)) {
        return
      }
      warnDeliveryLag('chat', user, sentAt)
      // 自己发的弹幕不产出事件：防对话自问自答，也不计入轮播的用户消息数。
      // 主播消息例外（fromAnchor）：主播指令（/stop）与主播消息控制需要主播自己的弹幕
      const login = loginUserSignals.get(page)
      if (
        !fromAnchor &&
        login &&
        (login.userId ? userId === login.userId : login.nickname === user)
      ) {
        return
      }
      // 同名用户按 id 区分（含去重键，避免同名用户相互吞消息）
      if (!remember(`chat|${userId}|${content}|${Math.floor(Date.now() / 3000)}`)) {
        return
      }
      emit({
        kind: 'chat.message',
        payload: {
          user,
          userId,
          content,
          ...(mentionsSelf ? { mentionsSelf } : {}),
          ...(fromAnchor ? { fromAnchor } : {}),
          ...(roomAnonymized() ? { anonymized: true } : {}),
          ...levelInfo(level, levelRange, fansLevel),
          ...(sentAt !== undefined ? { sentAt } : {})
        }
      })
    }

    /**
     * 同用户判定键：优先 userId（IM 通道）；DOM 兜底无 id 时回退昵称。
     * 本地缓存（去重）等内部逻辑一律用此键，同名用户不混淆；userId 不对外展示。
     */
    const userKey = (user: string, userId?: string): string => userId ?? user

    const publishEnter = (
      user: string,
      level?: number,
      levelRange?: [number, number],
      fansLevel?: number,
      userId?: string,
      sentAt?: number
    ): void => {
      if (isPreCapture(sentAt)) {
        return
      }
      warnDeliveryLag('enter', user, sentAt)
      if (!remember(`enter|${userKey(user, userId)}|${Math.floor(Date.now() / 2000)}`)) {
        return
      }
      emit({
        kind: 'viewer.joined',
        payload: {
          user,
          ...(userId ? { userId } : {}),
          ...(roomAnonymized() ? { anonymized: true } : {}),
          ...levelInfo(level, levelRange, fansLevel),
          ...(sentAt !== undefined ? { sentAt } : {})
        }
      })
    }

    /** 关注/分享事件（动作判别已在解码层按模板 key 完成，不按消息内容） */
    const publishSocial = (
      action: 'follow' | 'share',
      user: string,
      level?: number,
      levelRange?: [number, number],
      fansLevel?: number,
      userId?: string,
      sentAt?: number
    ): void => {
      if (isPreCapture(sentAt)) {
        return
      }
      warnDeliveryLag(action, user, sentAt)
      // 同一动作可能经 WS 与 fetch 重复到达，按 用户+动作+时间桶 去重
      if (!remember(`social|${action}|${userKey(user, userId)}|${Math.floor(Date.now() / 3000)}`)) {
        return
      }
      emit({
        kind: action === 'follow' ? 'follow.received' : 'share.received',
        payload: {
          user,
          ...(userId ? { userId } : {}),
          ...(roomAnonymized() ? { anonymized: true } : {}),
          ...levelInfo(level, levelRange, fansLevel),
          ...(sentAt !== undefined ? { sentAt } : {})
        }
      })
    }

    const publishLike = (
      user: string,
      count?: number,
      level?: number,
      levelRange?: [number, number],
      fansLevel?: number,
      userId?: string,
      sentAt?: number
    ): void => {
      if (isPreCapture(sentAt)) {
        return
      }
      warnDeliveryLag('like', user, sentAt)
      if (!remember(`like|${userKey(user, userId)}|${Math.floor(Date.now() / 2000)}`)) {
        return
      }
      emit({
        kind: 'like.received',
        payload: {
          user,
          ...(userId ? { userId } : {}),
          ...(roomAnonymized() ? { anonymized: true } : {}),
          ...(count !== undefined && count > 0 ? { count } : {}),
          ...levelInfo(level, levelRange, fansLevel),
          ...(sentAt !== undefined ? { sentAt } : {})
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
      fansLevel?: number,
      userId?: string,
      sentAt?: number
    ): void => {
      if (isPreCapture(sentAt)) {
        return
      }
      warnDeliveryLag('gift', user, sentAt)
      // 同一次送礼会先后到达两条相同的礼物消息（实测间隔约 2~3 秒），
      // 分桶去重会被时间边界漏过——改用滑动时间窗按 用户+礼物+数量 去重
      const key = `gift|${userKey(user, userId)}|${giftId ?? giftName}|${count}`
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
          ...(userId ? { userId } : {}),
          ...(roomAnonymized() ? { anonymized: true } : {}),
          giftName,
          count,
          ...(value !== undefined ? { value } : {}),
          ...(giftId !== undefined ? { giftId } : {}),
          ...levelInfo(level, levelRange, fansLevel),
          ...(sentAt !== undefined ? { sentAt } : {})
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
      // 跨房间消息（连线「对方直播间」用户，徽章标记判定）：不产出事件、不触发任何功能
      if (u.crossRoom) {
        crossRoomSkipped += 1
        if (crossRoomSkipped <= 3 || crossRoomSkipped % 50 === 0) {
          console.log(
            `[douyin] 跨房间消息忽略（不触发功能）: user=${u.nickname} type=${event.type} 累计=${crossRoomSkipped}`
          )
        }
        return
      }
      const uidKey = identityKeyOf(u)
      switch (event.type) {
        case 'chat': {
          // 主播消息识别（主播指令/主播消息控制用）：按主播 uid 判定（结构标记），不按消息内容
          const anchor = enterSignals.get(page)
          const anchorName = anchor?.anchorName
          const fromAnchor = Boolean(anchor?.anchorUid && u.id === anchor.anchorUid)
          if (fromAnchor) {
            console.log(
              `[douyin] 主播消息: uid=${u.id} user=${u.nickname}${anchorName ? ` 主播=${anchorName}` : ''} content=${JSON.stringify(event.content)}`
            )
          }
          // @ 提及用户与本机登录用户比对（ID 级匹配验证/对话触发判据）：
          // mentionsSelf 供对话处理器当触发判据（@ 本机才回复）
          const login = loginUserSignals.get(page)
          const mentionsSelf = event.mentions?.some((m) =>
            login?.userId ? m.id === login.userId : login?.nickname === m.nickname
          )
          if (event.mentions?.length) {
            const loginUid = login?.userId
            for (const m of event.mentions) {
              const verdict = loginUid
                ? m.id === loginUid
                  ? '与本机登录用户一致'
                  : `与本机登录用户不一致（本机登录 uid=${loginUid}）`
                : '本机登录 uid 未知（user-info 尚未到达）'
              console.log(
                `[douyin] @提及: 被@用户=uid:${m.id}/nick:${m.nickname}` +
                  `${m.displayId ? `/抖音号:${m.displayId}` : ''} 判定=${verdict}`
              )
            }
          } else if (/[@＠]/.test(event.content)) {
            console.warn(`[douyin] @消息未解析出被@用户结构: ${JSON.stringify(event.content)}`)
          }
          publishChat(
            u.nickname,
            event.content,
            u.level,
            u.levelRange,
            u.fanLevel,
            uidKey,
            event.sentAt,
            mentionsSelf ?? false,
            fromAnchor
          )
          break
        }
        case 'enter':
          // 普通进场与高等级进场合并为一条
          publishEnter(u.nickname, u.level, u.levelRange, u.fanLevel, uidKey, event.sentAt)
          break
        case 'social':
          // 关注/分享（模板 key 结构标记已在解码层判别）
          publishSocial(
            event.action,
            u.nickname,
            u.level,
            u.levelRange,
            u.fanLevel,
            uidKey,
            event.sentAt
          )
          break
        case 'like':
          publishLike(
            u.nickname,
            event.count,
            u.level,
            u.levelRange,
            u.fanLevel,
            uidKey,
            event.sentAt
          )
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
            u.fanLevel,
            uidKey,
            event.sentAt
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
