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
  private readonly byName = new Map<string, GiftInfo>()

  get size(): number {
    return this.byName.size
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
   * 解析礼物：优先按图片标识匹配图鉴，其次按名称；
   * 图片命中多条时优先取名称一致者，否则取第一条。
   */
  resolve(input: { imageUrls?: string[]; name?: string }): GiftResolution {
    const candidates: GiftInfo[] = []
    for (const url of input.imageUrls ?? []) {
      const key = normalizeImageKey(url)
      const found = this.byImageKey.get(key)
      if (found) {
        candidates.push(...found)
      }
    }
    const named = input.name ? this.byName.get(input.name) : undefined
    if (named) {
      const matched = candidates.find((c) => c.id === named.id) ?? named
      return { giftId: matched.id, name: matched.name, value: matched.value }
    }
    const first = candidates[0]
    if (first) {
      return { giftId: first.id, name: first.name, value: first.value }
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
    if (!this.byName.has(name)) {
      this.byName.set(name, info)
    }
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
