/**
 * 抖音直播页注入采集脚本（浏览器侧，经 addInitScript 注入）。
 *
 * 原则：优先稳定锚点（webcast-chatroom___* 类名、文本关键词、DOM 结构关系、
 * 徽章 URL 模式），不依赖混淆 class；只读监听，不进行任何点击或用户操作模拟。
 *
 * 原始事件经 window.__livebuddyEmit 回传 Node 侧富化（礼物图鉴解析等）。
 */

export interface RawCapture {
  type: 'chat' | 'enter' | 'like' | 'gift'
  user: string
  content?: string
  level?: number
  /** 等级段（等级被隐藏时的区间艺术图 aweme_pay_grade_2x_X_Y） */
  levelRange?: [number, number]
  /** 粉丝团等级（fansclub_level 徽章解析） */
  fanLevel?: number
  count?: number
  giftName?: string
  imageUrls?: string[]
  /** 疑似徽章图 URL（未识别的由 Node 侧告警，供补充匹配规则） */
  badges?: string[]
}

interface EmitWindow {
  __livebuddyEmit?: (event: RawCapture) => void
  __livebuddyStop?: () => void
  __livebuddyInstalled?: boolean
}

export function installDouyinCapture(): void {
  // 注意：本函数会被序列化注入页面，内部不得引用模块作用域的变量/常量
  const ENTER_PATTERNS = ['闪亮登场', '加入了直播间', '进入了直播间', '来了']
  const LIKE_PATTERN = '为主播点赞了'

  const w = window as unknown as EmitWindow
  if (w.__livebuddyInstalled) {
    return
  }
  w.__livebuddyInstalled = true

  const emit = (event: RawCapture): void => {
    if (event.user) {
      w.__livebuddyEmit?.(event)
    }
  }

  /** 解析用户等级徽章（未识别的徽章 URL 一并上报，供补充匹配规则） */
  const parseBadges = (
    root: Element
  ): {
    level?: number
    levelRange?: [number, number]
    fanLevel?: number
    badges: string[]
  } => {
    const BADGEISH = /level|badge|fansc|grade|guard|vip/i
    const badges: string[] = []
    let level: number | undefined
    let levelRange: [number, number] | undefined
    let fanLevel: number | undefined
    for (const img of Array.from(root.querySelectorAll('img'))) {
      const src = img.getAttribute('src') ?? ''
      if (!src || !BADGEISH.test(src)) {
        continue
      }
      badges.push(src)
      const m =
        /user_grade_level[^/]*?_(\d+)\./i.exec(src) ?? /league_icon_level_(\d+)\./i.exec(src)
      if (m) {
        const n = Number.parseInt(m[1], 10)
        if (Number.isFinite(n) && (level === undefined || n > level)) {
          level = n
        }
      }
      const range = /aweme_pay_grade[^/]*?_(\d+)_(\d+)\./i.exec(src)
      if (range) {
        const min = Number.parseInt(range[1], 10)
        const max = Number.parseInt(range[2], 10)
        if (Number.isFinite(min) && Number.isFinite(max) && min <= max) {
          levelRange = [min, max]
        }
      }
      const fan = /fansclub_level[^/]*?_(\d+)\./i.exec(src)
      if (fan) {
        const n = Number.parseInt(fan[1], 10)
        if (Number.isFinite(n) && (fanLevel === undefined || n > fanLevel)) {
          fanLevel = n
        }
      }
    }
    return { level, levelRange, fanLevel, badges }
  }

  /** 收集礼物图片（排除头像） */
  const collectImages = (root: Element): string[] => {
    const urls: string[] = []
    for (const el of Array.from(root.querySelectorAll('*'))) {
      const style = el.getAttribute('style') ?? ''
      const bg = /background-image:\s*url\(["']?([^"')]+)["']?\)/i.exec(style)
      if (bg && !/aweme-avatar|aweme\/100x100/i.test(bg[1])) {
        urls.push(bg[1])
      }
      if (el.tagName === 'IMG') {
        const src = el.getAttribute('src') ?? ''
        if (src && !/aweme-avatar|aweme\/100x100|avatar/i.test(src)) {
          urls.push(src)
        }
      }
    }
    return urls
  }

  const stripTail = (text: string): string => text.replace(/[：:，,。\s]+$/, '').trim()

  /** 聊天行：消息体 + 用户名（结构：用户名 span 紧邻消息容器） */
  const parseChat = (row: Element): void => {
    const messageEl =
      row.querySelector('[class*="webcast-chatroom___content"]') ??
      row.querySelector('[class*="cL385mHb"]')
    if (!messageEl) {
      return
    }
    const content = (messageEl.textContent ?? '').trim()
    if (!content) {
      return
    }
    let user = ''
    const sibling = messageEl.previousElementSibling
    if (sibling) {
      user = stripTail(sibling.textContent ?? '')
    }
    if (!user) {
      user = stripTail(
        (row.querySelector('[class*="v8LY0gZF"]')?.textContent ?? '').replace(/[：:]\s*$/, '')
      )
    }
    if (!user) {
      return
    }
    const { level, levelRange, fanLevel, badges } = parseBadges(row)
    emit({ type: 'chat', user, content, level, levelRange, fanLevel, badges })
  }

  /** 系统行：进场（普通/高等级合并）、点赞 */
  const parseSystemRow = (row: Element): void => {
    const text = (row.textContent ?? '').trim()
    if (!text) {
      return
    }
    const { level, levelRange, fanLevel, badges } = parseBadges(row)

    if (text.includes(LIKE_PATTERN)) {
      const spans = Array.from(row.querySelectorAll('span'))
      let user = ''
      for (const span of spans) {
        if ((span.textContent ?? '').includes(LIKE_PATTERN) && span.previousElementSibling) {
          user = stripTail(span.previousElementSibling.textContent ?? '')
          break
        }
      }
      if (!user) {
        user = stripTail(text.split(LIKE_PATTERN)[0])
      }
      emit({ type: 'like', user, level, levelRange, fanLevel, badges })
      return
    }

    for (const pattern of ENTER_PATTERNS) {
      if (!text.includes(pattern)) {
        continue
      }
      let user = ''
      if (pattern === '来了') {
        for (const span of Array.from(row.querySelectorAll('span'))) {
          if ((span.textContent ?? '').includes('来了') && span.previousElementSibling) {
            user = stripTail(span.previousElementSibling.textContent ?? '')
            break
          }
        }
      }
      if (!user) {
        user = stripTail(text.replace(pattern, ''))
      }
      if (user) {
        emit({ type: 'enter', user, level, levelRange, fanLevel, badges })
      }
      return
    }

    // 礼物系统行兜底（礼物挂件未覆盖时）：`xx 送出 yy` 形态且带 webcast 图片
    if (/送[出了一]/.test(text) && /img\/webcast|obj\/webcast/.test(row.innerHTML)) {
      const m = /^(.{1,24}?)\s*送[出了]?\s*(?:<[^>]+>)*([^x×X\d]{1,16}?)(?:\s*[x×X]\s*(\d+))?/.exec(
        text.replace(/\s+/g, ' ')
      )
      if (m) {
        emit({
          type: 'gift',
          user: stripTail(m[1]),
          giftName: m[2]?.trim() || undefined,
          count: m[3] ? Number.parseInt(m[3], 10) : 1,
          imageUrls: collectImages(row),
          level,
          levelRange,
          fanLevel,
          badges
        })
      }
    }
  }

  const processRow = (row: Element): void => {
    const messageEl = row.querySelector(
      '[class*="webcast-chatroom___content"], [class*="cL385mHb"]'
    )
    if (messageEl) {
      parseChat(row)
    } else {
      parseSystemRow(row)
    }
  }

  const processed = new WeakSet<Element>()

  const scanRows = (root: Element | Document): void => {
    const rows = Array.from(
      root.querySelectorAll(
        '[class*="webcast-chatroom___item"], [class*="webcast-chatroom___item-wrapper"]'
      )
    )
    for (const row of rows) {
      const target = row.classList.contains('webcast-chatroom___item-wrapper')
        ? (row.closest('[class*="webcast-chatroom___item"]') ?? row)
        : row
      if (!processed.has(target)) {
        processed.add(target)
        processRow(target)
      }
    }
  }

  // ===== 礼物挂件（图片 + 数量卡片）=====
  const giftProcessed = new WeakSet<Element>()
  const parseGiftCard = (card: Element): void => {
    if (giftProcessed.has(card)) {
      return
    }
    giftProcessed.add(card)
    const text = (card.textContent ?? '').replace(/\s+/g, ' ').trim()
    const countMatch = /[x×X]\s*(\d+)/.exec(text)
    const sendEl = Array.from(card.querySelectorAll('div,span')).find((el) =>
      /^送/.test((el.textContent ?? '').trim())
    )
    let giftName: string | undefined
    let user = ''
    if (sendEl) {
      const inner = sendEl.querySelector('span')
      giftName = (inner?.textContent ?? sendEl.textContent ?? '').replace(/^送\s*/, '').trim()
      const parent = sendEl.parentElement
      if (parent) {
        for (const child of Array.from(parent.children)) {
          if (child === sendEl) {
            break
          }
          const t = (child.textContent ?? '').trim()
          if (t && t !== sendEl.textContent?.trim()) {
            user = stripTail(t)
          }
        }
      }
      if (!user && sendEl.previousElementSibling) {
        user = stripTail(sendEl.previousElementSibling.textContent ?? '')
      }
    }
    if (!user) {
      user = stripTail(text.split(/送[出了]?/)[0])
    }
    emit({
      type: 'gift',
      user,
      giftName,
      count: countMatch ? Number.parseInt(countMatch[1], 10) : 1,
      imageUrls: collectImages(card)
    })
  }

  const watchGiftTray = (): (() => void) | null => {
    const tray = document.querySelector('.GiftTrayPlugin')
    if (!tray) {
      return null
    }
    const scanCards = (): void => {
      for (const child of Array.from(tray.children)) {
        if (child instanceof HTMLElement) {
          parseGiftCard(child)
        }
      }
    }
    scanCards()
    const observer = new MutationObserver(scanCards)
    observer.observe(tray, { childList: true, subtree: true, characterData: true })
    return () => observer.disconnect()
  }

  // ===== 启动：等待聊天列表就绪后接入观察器 =====
  let listObserver: MutationObserver | null = null
  let observedList: Element | null = null
  let giftDisconnect: (() => void) | null = null
  const stopHandles: Array<() => void> = []

  const tryConnect = (): void => {
    // 列表可能晚于页面就绪才渲染，或被重新挂载：分别挂载、断线重挂
    if (listObserver && !observedList?.isConnected) {
      listObserver.disconnect()
      listObserver = null
      observedList = null
    }
    if (!listObserver) {
      const list = document.querySelector('[class*="webcast-chatroom___list"]')
      if (list) {
        observedList = list
        scanRows(list)
        listObserver = new MutationObserver(() => scanRows(list))
        listObserver.observe(list, { childList: true, subtree: true, characterData: true })
      }
    }
    if (!giftDisconnect) {
      giftDisconnect = watchGiftTray()
    }
  }

  let tries = 0
  const retryTimer = window.setInterval(() => {
    tries += 1
    tryConnect()
    if ((listObserver && giftDisconnect) || tries > 120) {
      window.clearInterval(retryTimer)
    }
  }, 1000)
  stopHandles.push(() => window.clearInterval(retryTimer))
  tryConnect()
  if (document.readyState === 'loading') {
    const onReady = (): void => tryConnect()
    document.addEventListener('DOMContentLoaded', onReady, { once: true })
    stopHandles.push(() => document.removeEventListener('DOMContentLoaded', onReady))
  }

  w.__livebuddyStop = () => {
    listObserver?.disconnect()
    giftDisconnect?.()
    for (const handle of stopHandles) {
      handle()
    }
    w.__livebuddyInstalled = false
    w.__livebuddyStop = undefined
  }
}
