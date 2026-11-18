import type { Page, Response } from 'playwright'
import type { LiveStatus } from '@livebuddy/shared'
import type { PlatformEventEmitter, PlatformHookScript } from '../types'
import { unmatchedBadges } from './badges'
import { GiftCatalog, type GiftResolution } from './gift-catalog'
import { parseImBatch, type ImEvent } from './im-protocol'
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

/** 每个页面的礼物图鉴（响应监听只挂一次） */
const catalogs = new WeakMap<Page, GiftCatalog>()

function getCatalog(page: Page): GiftCatalog {
  let catalog = catalogs.get(page)
  if (catalog) {
    return catalog
  }
  catalog = new GiftCatalog()
  catalogs.set(page, catalog)
  const onResponse = (response: Response): void => {
    const url = response.url()
    if (!/webcast\/gift\/(list|exhibition)/.test(url)) {
      return
    }
    void response
      .text()
      .then((body) => {
        if (url.includes('exhibition')) {
          catalog.loadFromExhibitionResponse(body)
        } else {
          catalog.loadFromGiftListResponse(body)
        }
      })
      .catch(() => undefined)
  }
  page.on('response', onResponse)
  return catalog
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
    // 先挂礼物图鉴监听，再导航（图鉴响应在页面加载期就会到达）
    getCatalog(page)
    await page.goto(roomUrl, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page
      .locator('[class*="webcast-chatroom___list"]')
      .first()
      .waitFor({ timeout: 30000 })
      .catch(() => undefined)
  },

  async detectLiveStatus(page: Page): Promise<LiveStatus> {
    const text = await page.evaluate(() => (document.body?.innerText ?? '').slice(0, 4000))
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

  async subscribeMessages(page: Page, emit: PlatformEventEmitter): Promise<() => void> {
    const catalog = getCatalog(page)
    const recentKeys = new Set<string>()
    const recentOrder: string[] = []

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

    const publishChat = (user: string, content: string, level?: number): void => {
      if (!remember(`chat|${user}|${content}|${Math.floor(Date.now() / 3000)}`)) {
        return
      }
      emit({
        kind: 'chat.message',
        payload: { user, content, ...(level !== undefined ? { level } : {}) }
      })
    }

    const publishEnter = (user: string, level?: number): void => {
      if (!remember(`enter|${user}|${Math.floor(Date.now() / 2000)}`)) {
        return
      }
      emit({
        kind: 'viewer.joined',
        payload: { user, ...(level !== undefined ? { level } : {}) }
      })
    }

    const publishLike = (user: string, count?: number): void => {
      if (!remember(`like|${user}|${Math.floor(Date.now() / 2000)}`)) {
        return
      }
      emit({
        kind: 'like.received',
        payload: { user, ...(count !== undefined && count > 0 ? { count } : {}) }
      })
    }

    const publishGift = (
      user: string,
      giftName: string,
      count: number,
      value?: number,
      giftId?: number
    ): void => {
      if (!remember(`gift|${user}|${giftName}|${count}|${Math.floor(Date.now() / 3000)}`)) {
        return
      }
      emit({
        kind: 'gift.received',
        payload: {
          user,
          giftName,
          count,
          ...(value !== undefined ? { value } : {}),
          ...(giftId !== undefined ? { giftId } : {})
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
      warnUnmatchedBadges('im', event.user.nickname, event.user.badges)
      switch (event.type) {
        case 'chat':
          publishChat(event.user.nickname, event.content, event.user.level)
          break
        case 'enter':
          // 普通进场与高等级进场合并为一条
          publishEnter(event.user.nickname, event.user.level)
          break
        case 'like':
          publishLike(event.user.nickname, event.count)
          break
        case 'gift': {
          // giftId 字段号尚待礼物样本校准：图鉴校验通过才采用，否则走 DOM 兜底
          const info = event.giftId !== undefined ? catalog.getById(event.giftId) : undefined
          if (info) {
            publishGift(event.user.nickname, info.name, event.count, info.value, info.id)
          }
          break
        }
      }
    }

    // ===== 兜底通道：DOM 注入采集 =====

    const onRaw = (raw: RawCapture): void => {
      warnUnmatchedBadges('dom', raw.user, raw.badges)
      switch (raw.type) {
        case 'chat':
          publishChat(raw.user, raw.content ?? '', raw.level)
          break
        case 'enter':
          publishEnter(raw.user, raw.level)
          break
        case 'like':
          publishLike(raw.user, raw.count)
          break
        case 'gift': {
          const count = raw.count ?? 1
          void resolveGift(catalog, {
            imageUrls: raw.imageUrls ?? [],
            name: raw.giftName
          }).then((resolved) => {
            publishGift(
              raw.user,
              resolved.name ?? raw.giftName ?? '礼物',
              count,
              resolved.value,
              resolved.giftId
            )
          })
          break
        }
      }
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

    return () => {
      page.off('response', onImResponse)
      page
        .evaluate(() => {
          const w = window as unknown as { __livebuddyStop?: () => void }
          w.__livebuddyStop?.()
        })
        .catch(() => undefined)
    }
  }
}
