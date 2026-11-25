import { createHash } from 'node:crypto'
import type { Frame, Page, Response } from 'playwright'
import { hook } from './hook'
import type {
  LoginCheckResult,
  LoginScanResult,
  PlatformEventEmitter,
  PlatformLoginScript,
  QrCodeSnapshot
} from '../types'

/**
 * 抖音直播登录脚本（https://live.douyin.com/）。
 *
 * 页面结构（2026-11 实测）：
 * - 登录入口页为**直播间 URL**：页面不主动拉起登录，点击登录节点触发
 *   （聊天区「需先登录…」提示优先，站内通用「登录」按钮兜底）；登录同时可观测主播头像
 * - 「登录」按钮（Semi Design）唤起 passport 扫码弹层，passport SDK 异步渲染，可能需要重试点击
 * - 二维码是弹层内 `img[src^="data:image"]`（约 178×178）；弹层标题 `#douyin_login_comp_scan_title`「扫码登录」
 * - 页面自身轮询 `GET /passport/web/check_qrconnect`，data.status: new → scanned → confirmed / expired
 * - 二维码过期后页面出现「点击刷新」类入口
 *
 * 说明：选择器锚定 id 与结构特征（data:image + 方形尺寸），不依赖混淆后的 class 名。
 * 只驱动真实页面、观察页面自身请求，不伪造平台接口。
 */
const LOGIN_URL = 'https://live.douyin.com/'

const QR_MIN_SIZE = 100

/** 携带登录用户信息的接口（实测：profile/self 提供 user.nickname） */
const USER_INFO_URL_RE =
  /\/webcast\/user\/me\/|\/web\/query\/user\/|\/user\/profile\/self\/|\/im\/user\/info\/|\/user_info|\/login_status/

async function isLoginPanelOpen(page: Page): Promise<boolean> {
  return (
    (await page.locator('#douyin_login_comp_scan_title').count()) > 0 ||
    (await page.getByText('扫码登录').count()) > 0
  )
}

/** 二维码过期后点击页面的刷新入口（仅精确匹配，避免误点直播列表等无关「刷新」按钮） */
async function tryRefreshQr(page: Page): Promise<void> {
  await page
    .getByText('点击刷新', { exact: false })
    .first()
    .click({ timeout: 2000 })
    .catch(() => undefined)
}

/** 登录入口点击（直播间页不主动拉起登录）：DOM 级触发优先（下播页 header 岛布局折叠 0×0，
 *  Playwright 可见性点击会被拦，实测 DOM 级 click 可拉起扫码面板），可见节点真实点击兜底 */
async function tryOpenLoginEntry(page: Page): Promise<void> {
  const domClicked = await page
    .evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(
        (b) => (b.textContent || '').trim() === '登录'
      )
      if (!btn) {
        return false
      }
      btn.click()
      return true
    })
    .catch(() => false)
  if (domClicked && (await isLoginPanelOpen(page))) {
    return
  }
  const candidates: Array<() => Promise<unknown>> = [
    () => page.getByText('需先登录').first().click({ timeout: 2000 }),
    () => page.click('button.semi-button-primary:has-text("登录")', { timeout: 2000 }),
    () => page.getByText('登录', { exact: true }).first().click({ timeout: 2000 })
  ]
  for (const click of candidates) {
    await click().catch(() => undefined)
    if (await isLoginPanelOpen(page)) {
      return
    }
    await page.waitForTimeout(600)
  }
}

async function findQrSrc(page: Page): Promise<string | null> {
  // 只认登录弹层内的二维码：弹层未开则不捕获，避免拍到页面上其他二维码
  if (!(await isLoginPanelOpen(page))) {
    return null
  }
  const anchorBox =
    (await page
      .locator('#douyin_login_comp_scan_title')
      .first()
      .boundingBox()
      .catch(() => null)) ??
    (await page
      .getByText('扫码登录')
      .first()
      .boundingBox()
      .catch(() => null))

  const images = page.locator('img[src^="data:image"]')
  const count = await images.count()
  let best: { src: string; dist: number } | null = null
  for (let i = 0; i < count; i++) {
    const image = images.nth(i)
    const box = await image.boundingBox().catch(() => null)
    if (!box || box.width < QR_MIN_SIZE || box.height < QR_MIN_SIZE) {
      continue
    }
    if (Math.abs(box.width - box.height) > 30) {
      continue
    }
    let dist = 0
    if (anchorBox) {
      const dx = box.x + box.width / 2 - (anchorBox.x + anchorBox.width / 2)
      const dy = box.y + box.height / 2 - (anchorBox.y + anchorBox.height / 2)
      dist = Math.hypot(dx, dy)
      // 距登录弹层标题过远的（如侧栏/页脚二维码）一律不要
      if (dist > 600) {
        continue
      }
    }
    const src = await image.getAttribute('src')
    if (src && (!best || dist < best.dist)) {
      best = { src, dist }
    }
  }
  return best ? best.src : null
}

export const login: PlatformLoginScript = {
  async openLogin(page: Page): Promise<void> {
    // passport 弹层异步渲染，实测可达 20 秒以上：多候选点击 + 宽限等待
    for (let attempt = 0; attempt < 6; attempt++) {
      if (await isLoginPanelOpen(page)) {
        return
      }
      await tryOpenLoginEntry(page)
      await page.waitForTimeout(3500)
    }
    await page.waitForTimeout(5000)
    if (!(await isLoginPanelOpen(page))) {
      throw new Error('超时')
    }
  },

  async captureQrCode(page: Page): Promise<QrCodeSnapshot | null> {
    // 只负责「拍下当前码」；过期刷新由 waitScanResult 依据 check_qrconnect 状态触发
    const src = await findQrSrc(page)
    if (src) {
      return {
        image: src,
        fingerprint: createHash('sha1').update(src).digest('hex'),
        capturedAt: Date.now()
      }
    }
    return null
  },

  async waitScanResult(page: Page, emit: PlatformEventEmitter): Promise<LoginScanResult> {
    return new Promise<LoginScanResult>((resolve) => {
      let settled = false
      let sawScanPoll = false
      let reportedScanned = false
      const usernameResponses: Response[] = []

      const finish = (result: LoginScanResult): void => {
        if (settled) {
          return
        }
        settled = true
        page.off('response', onResponse)
        page.off('framenavigated', onFrameNavigated)
        clearInterval(panelWatcher)
        resolve(result)
      }

      /** 成功收尾：尽力提取用户名后结束 */
      let finishing = false
      const tryFinishSuccess = (): void => {
        if (settled || finishing) {
          return
        }
        finishing = true
        void readUsername(page, usernameResponses).then((username) =>
          finish({ ok: true, username })
        )
      }

      const onResponse = (response: Response): void => {
        const url = response.url()
        if (url.includes('check_qrconnect')) {
          sawScanPoll = true
          void response
            .json()
            .then((body: unknown) => {
              const status = (body as { data?: { status?: string } })?.data?.status
              if (status === 'scanned' && !reportedScanned) {
                reportedScanned = true
                emit({ kind: 'login.scanned', payload: {} })
              }
              if (status === 'confirmed' || status === 'success') {
                tryFinishSuccess()
              } else if (status === 'expired') {
                // 二维码过期不是终态：刷新二维码继续等待扫码（新码经轮询发出 qr_refreshed）
                reportedScanned = false
                void tryRefreshQr(page)
              } else if (status === 'error' || status === 'denied') {
                finish({ ok: false, reason: '扫码登录被拒绝' })
              }
            })
            .catch(() => undefined)
        }
        if (sawScanPoll && USER_INFO_URL_RE.test(url)) {
          usernameResponses.push(response)
        }
      }

      /**
       * 成功兜底：扫码确认后页面自动跳转（用户规范），
       * 此时 check_qrconnect 的 confirmed 往往来不及返回，以主框架跳转判定成功。
       */
      const onFrameNavigated = (frame: Frame): void => {
        if (frame === page.mainFrame() && sawScanPoll) {
          tryFinishSuccess()
        }
      }

      /** SPA 场景兜底：页面出现「扫码成功」视为已扫码；扫码后登录弹层消失视为成功 */
      const panelWatcher = setInterval(() => {
        if (settled) {
          return
        }
        void (async () => {
          try {
            if (!reportedScanned && (await page.getByText('扫码成功').count()) > 0) {
              reportedScanned = true
              emit({ kind: 'login.scanned', payload: {} })
            }
            if (reportedScanned && !(await isLoginPanelOpen(page))) {
              tryFinishSuccess()
            }
          } catch {
            // 页面跳转/加载中本轮忽略
          }
        })()
      }, 2000)

      // 等待超时由登录流程编排层统一控制
      page.on('response', onResponse)
      page.on('framenavigated', onFrameNavigated)
    })
  },

  async isLoginExpired(page: Page): Promise<boolean> {
    // 登录失效识别走 request 数据（user-info 响应形态），观测缓存在 hook 的 pageFacts 中
    return hook.pageFacts(page).loginExpired ?? false
  },

  async checkLoginStatus(page: Page): Promise<LoginCheckResult> {
    // 取消登录兜底：导航站点（登录页即站点首页），从用户信息响应判定登录状态（只读观测）
    const collected: Response[] = []
    const onResponse = (response: Response): void => {
      if (USER_INFO_URL_RE.test(response.url())) {
        collected.push(response)
      }
    }
    page.on('response', onResponse)
    try {
      await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
      const username = await Promise.race([
        readUsername(page, collected),
        new Promise<string>((resolve) => setTimeout(() => resolve(''), 8000))
      ])
      if (username) {
        return { loggedIn: true, username }
      }
      // 昵称未取到时以会话 Cookie 兜底判定
      const cookies = await page.context().cookies()
      const loggedIn = cookies.some(
        (cookie) => (cookie.name === 'sessionid' || cookie.name === 'sessionid_ss0') && cookie.value
      )
      return { loggedIn }
    } finally {
      page.off('response', onResponse)
    }
  }
}

/**
 * 用户名提取（节点判定，不做时间窗判断）：
 * - 成功节点：任一用户信息响应解析出昵称 → 立即返回；
 * - 穷尽节点：已解析 3 个不同用户信息源仍无昵称 → 返回空串。
 * 网络慢只会推迟节点到达，不会误判；整体安全边界由登录流程的总超时兜底。
 */
async function readUsername(page: Page, collected: Response[]): Promise<string> {
  const parsedUrls = new Set<string>()

  const tryParse = async (response: Response): Promise<string> => {
    parsedUrls.add(response.url().split('?')[0])
    try {
      const body = await response.json()
      return pickUsername(body)
    } catch {
      return ''
    }
  }

  for (const response of collected) {
    const name = await tryParse(response)
    if (name) {
      return name
    }
  }

  return new Promise((resolve) => {
    const onResponse = (response: Response): void => {
      if (!USER_INFO_URL_RE.test(response.url())) {
        return
      }
      void tryParse(response).then((name) => {
        if (name) {
          cleanup()
          resolve(name)
          return
        }
        if (parsedUrls.size >= 3) {
          cleanup()
          resolve('')
        }
      })
    }
    const cleanup = (): void => {
      page.off('response', onResponse)
    }
    page.on('response', onResponse)
  })
}

function pickUsername(node: unknown, depth = 0): string {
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
    const found = pickUsername(value, depth + 1)
    if (found) {
      return found
    }
  }
  return ''
}
