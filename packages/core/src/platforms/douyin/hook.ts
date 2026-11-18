import type { Page, Response } from 'playwright'
import type { LiveStatus } from '@livebuddy/shared'
import type { PlatformEvent, PlatformEventEmitter, PlatformHookScript } from '../types'
import { GiftCatalog, type GiftResolution } from './gift-catalog'
import { installDouyinCapture, type RawCapture } from './inject'

/**
 * 抖音直播 hook：直播间消息/事件的捕获与解析（监听页面 DOM 与页面自身请求）。
 *
 * - 注入采集脚本（结构+文本+徽章解析，稳定锚点优先）→ 原始事件回传
 * - 礼物名称与钻石价值：监听页面自身的 `/webcast/gift/list/`、`gift/exhibition`
 *   响应构建礼物图鉴，按图片标识/名称解析（兜底保留 DOM 文本名）
 * - 进场事件：普通/高等级进场合并为 viewer.joined，level 供等级判断
 * - 只读监听：不点击、不发送、不模拟任何用户操作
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

    const publish = (event: PlatformEvent): void => {
      emit(event)
    }

    const onRaw = (raw: RawCapture): void => {
      const now = Date.now()
      switch (raw.type) {
        case 'chat': {
          if (!remember(`chat|${raw.user}|${raw.content}|${Math.floor(now / 3000)}`)) {
            return
          }
          publish({
            kind: 'chat.message',
            payload: {
              user: raw.user,
              content: raw.content ?? '',
              ...(raw.level !== undefined ? { level: raw.level } : {})
            }
          })
          break
        }
        case 'enter': {
          // 普通进场与高等级进场合并为一条；冷却聚合由自动化层负责
          if (!remember(`enter|${raw.user}|${Math.floor(now / 2000)}`)) {
            return
          }
          publish({
            kind: 'viewer.joined',
            payload: {
              user: raw.user,
              ...(raw.level !== undefined ? { level: raw.level } : {})
            }
          })
          break
        }
        case 'like': {
          if (!remember(`like|${raw.user}|${Math.floor(now / 2000)}`)) {
            return
          }
          publish({
            kind: 'like.received',
            payload: {
              user: raw.user,
              ...(raw.count !== undefined ? { count: raw.count } : {})
            }
          })
          break
        }
        case 'gift': {
          const count = raw.count ?? 1
          if (
            !remember(`gift|${raw.user}|${raw.giftName ?? ''}|${count}|${Math.floor(now / 3000)}`)
          ) {
            return
          }
          void resolveGift(catalog, {
            imageUrls: raw.imageUrls ?? [],
            name: raw.giftName
          }).then((resolved) => {
            publish({
              kind: 'gift.received',
              payload: {
                user: raw.user,
                giftName: resolved.name ?? raw.giftName ?? '礼物',
                count,
                ...(resolved.value !== undefined ? { value: resolved.value } : {}),
                ...(resolved.giftId !== undefined ? { giftId: resolved.giftId } : {})
              }
            })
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

    return () => {
      page
        .evaluate(() => {
          const w = window as unknown as { __livebuddyStop?: () => void }
          w.__livebuddyStop?.()
        })
        .catch(() => undefined)
    }
  }
}
