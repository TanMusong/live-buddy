/**
 * 抖音礼物图鉴：来自页面自身请求的 `/webcast/gift/list/` 与 `gift/exhibition` 响应。
 * 用途：礼物图（URL/URI 哈希）或礼物名 → 名称与钻石价值（diamond_count）。
 */

export interface GiftInfo {
  id: number
  name: string
  /** 钻石价值 */
  value: number
  /** 图片稳定标识（如 webcast/<hash>.png） */
  imageUri: string | null
}

export interface GiftResolution {
  giftId?: number
  name?: string
  value?: number
}

/** 从任意图片 URL / URI 提取稳定标识（<hash>.png 或 <hash>） */
export function normalizeImageKey(urlOrUri: string): string {
  const cleaned = urlOrUri.split('?')[0].split('~')[0]
  const fileName = cleaned.slice(cleaned.lastIndexOf('/') + 1)
  return fileName.replace(/\.(png|webp|jpe?g|gif)$/i, '') || cleaned
}

export class GiftCatalog {
  private readonly byImageKey = new Map<string, GiftInfo[]>()
  /** 同名可能多条（换皮/场景版），保留全部候选 */
  private readonly byName = new Map<string, GiftInfo[]>()

  get size(): number {
    return this.byName.size
  }

  /** 按礼物 id 精确查询（消息流解码出的 giftId 即图鉴 id，可根治同名/换皮歧义） */
  getById(id: number): GiftInfo | undefined {
    for (const list of this.byName.values()) {
      const found = list.find((g) => g.id === id)
      if (found) {
        return found
      }
    }
    return undefined
  }

  /** 解析 /webcast/gift/list/ 响应（data.pages[].gifts[]） */
  loadFromGiftListResponse(body: string): number {
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      return 0
    }
    const data = (parsed as { data?: { pages?: { gifts?: unknown[] }[] } })?.data
    let added = 0
    for (const page of data?.pages ?? []) {
      for (const raw of page.gifts ?? []) {
        added += this.addRawGift(raw) ? 1 : 0
      }
    }
    return added
  }

  /** 解析 gift/exhibition 响应（lighted_items[].gift / all_normal_items[].gift） */
  loadFromExhibitionResponse(body: string): number {
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      return 0
    }
    const data = (parsed as { data?: Record<string, unknown> })?.data
    let added = 0
    for (const value of Object.values(data ?? {})) {
      if (!Array.isArray(value)) {
        continue
      }
      for (const item of value) {
        const gift = (item as { gift?: unknown })?.gift ?? item
        added += this.addRawGift(gift) ? 1 : 0
      }
    }
    return added
  }

  /**
   * 解析礼物：**图片优先、名称消歧、歧义不填价值**。
   *
   * 数据事实（实测 gift/list）：存在同名不同价（换皮/场景版）、同图不同价（连击特效包）、
   * 同名同图不同价（活动场景版，仅 gift_scene 可区分）等多类歧义；定制礼物（for_custom）
   * 的实际价格也可能偏离图鉴价。因此：
   * - 图片命中的候选中若有名称一致者 → 取该条（换皮条目自带图与价，通常正确）；
   * - 图片仅命中一条 → 取该条；
   * - 图片命中多条且无法用名称消歧 → 不返回 value/giftId（避免错价）；
   * - 无图片命中 → 按名称查：唯一或同价时采用，多价歧义时不填 value。
   */
  resolve(input: { imageUrls?: string[]; name?: string }): GiftResolution {
    const candidates: GiftInfo[] = []
    const seen = new Set<number>()
    for (const url of input.imageUrls ?? []) {
      const key = normalizeImageKey(url)
      for (const info of this.byImageKey.get(key) ?? []) {
        if (!seen.has(info.id)) {
          seen.add(info.id)
          candidates.push(info)
        }
      }
    }

    if (candidates.length === 1) {
      const only = candidates[0]
      return { giftId: only.id, name: input.name ?? only.name, value: only.value }
    }
    if (candidates.length > 1) {
      // 名称仅在唯一命中时用于消歧（同名多条时名称本身即歧义源）
      const named = input.name ? candidates.filter((c) => c.name === input.name) : []
      if (named.length === 1) {
        return { giftId: named[0].id, name: named[0].name, value: named[0].value }
      }
      // 多候选同价（如同图同价的重复条目）→ 价可信
      const prices = new Set(candidates.map((c) => c.value))
      if (prices.size === 1) {
        const first = candidates[0]
        return { giftId: first.id, name: input.name ?? first.name, value: first.value }
      }
      // 图片歧义且无法消歧：只保留展示名，不猜价格
      return input.name ? { name: input.name } : {}
    }

    // 无图片命中：按名称查（唯一或同价才采用）
    const named = input.name ? (this.byName.get(input.name) ?? []) : []
    if (named.length === 1) {
      return { giftId: named[0].id, name: named[0].name, value: named[0].value }
    }
    if (named.length > 1) {
      const prices = new Set(named.map((g) => g.value))
      if (prices.size === 1) {
        return { giftId: named[0].id, name: named[0].name, value: named[0].value }
      }
      return { name: input.name }
    }
    return input.name ? { name: input.name } : {}
  }

  private addRawGift(raw: unknown): boolean {
    const gift = raw as {
      id?: number
      gift_id?: number
      name?: string
      diamond_count?: number
      image?: { uri?: string; url_list?: string[] }
    }
    const id = gift?.id ?? gift?.gift_id
    const name = gift?.name
    if (typeof id !== 'number' || !name) {
      return false
    }
    const info: GiftInfo = {
      id,
      name,
      value: typeof gift.diamond_count === 'number' ? gift.diamond_count : 0,
      imageUri: gift.image?.uri ?? null
    }
    const named = this.byName.get(name) ?? []
    if (!named.some((g) => g.id === info.id)) {
      named.push(info)
    }
    this.byName.set(name, named)
    const keys = new Set<string>()
    if (info.imageUri) {
      keys.add(normalizeImageKey(info.imageUri))
    }
    for (const url of gift.image?.url_list ?? []) {
      keys.add(normalizeImageKey(url))
    }
    for (const key of keys) {
      const list = this.byImageKey.get(key) ?? []
      if (!list.some((g) => g.id === info.id)) {
        list.push(info)
      }
      this.byImageKey.set(key, list)
    }
    return true
  }
}
