import { createHash } from 'node:crypto'
import type { Page, Response } from 'playwright'
import type { LoginScanResult, PlatformLoginScript, QrCodeSnapshot } from '../types'

/**
 * 抖音直播登录脚本（https://live.douyin.com/）。
 *
 * 页面结构（2026-11 实测）：
 * - 顶部「登录」按钮（Semi Design）唤起 passport 扫码弹层，passport SDK 异步渲染，可能需要重试点击
 * - 二维码是弹层内 `img[src^="data:image"]`（约 178×178）；弹层标题 `#douyin_login_comp_scan_title`「扫码登录」
 * - 页面自身轮询 `GET /passport/web/check_qrconnect`，data.status: new → scanned → confirmed / expired
 * - 二维码过期后页面出现「点击刷新」类入口
 *
 * 说明：选择器锚定 id 与结构特征（data:image + 方形尺寸），不依赖混淆后的 class 名。
 * 只驱动真实页面、观察页面自身请求，不伪造平台接口。
 */
const LOGIN_URL = 'https://live.douyin.com/'

const QR_MIN_SIZE = 100

async function isLoginPanelOpen(page: Page): Promise<boolean> {
  return (
    (await page.locator('#douyin_login_comp_scan_title').count()) > 0 ||
    (await page.getByText('扫码登录').count()) > 0
  )
}

async function findQrSrc(page: Page): Promise<string | null> {
  const images = page.locator('img[src^="data:image"]')
  const count = await images.count()
  for (let i = 0; i < count; i++) {
    const image = images.nth(i)
    const box = await image.boundingBox().catch(() => null)
    if (!box || box.width < QR_MIN_SIZE || box.height < QR_MIN_SIZE) {
      continue
    }
    if (Math.abs(box.width - box.height) > 30) {
      continue
    }
    return image.getAttribute('src')
  }
  return null
}

export const login: PlatformLoginScript = {
  loginUrl: LOGIN_URL,

  async openLogin(page: Page): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (await isLoginPanelOpen(page)) {
        return
      }
      await page
        .click('button.semi-button-primary:has-text("登录")', { timeout: 5000 })
        .catch(() => undefined)
      await page.waitForTimeout(2500)
    }
    if (!(await isLoginPanelOpen(page))) {
      throw new Error('未能唤起抖音扫码登录弹层')
    }
  },

  async captureQrCode(page: Page): Promise<QrCodeSnapshot | null> {
    const src = await findQrSrc(page)
    if (src) {
      return {
        image: src,
        fingerprint: createHash('sha1').update(src).digest('hex'),
        capturedAt: Date.now()
      }
    }
    // 二维码过期后页面提供刷新入口时点一下，再由下一轮轮询捕获新码
    const expired = (await page.getByText('已过期').count()) > 0
    if (expired) {
      await page
        .getByText('刷新', { exact: false })
        .first()
        .click({ timeout: 2000 })
        .catch(() => undefined)
    }
    return null
  },

  async waitScanResult(page: Page): Promise<LoginScanResult> {
    return new Promise<LoginScanResult>((resolve) => {
      let settled = false
      let sawScanPoll = false
      const usernameResponses: Response[] = []

      const finish = (result: LoginScanResult): void => {
        if (settled) {
          return
        }
        settled = true
        clearTimeout(timer)
        page.off('response', onResponse)
        resolve(result)
      }

      const onResponse = (response: Response): void => {
        const url = response.url()
        if (url.includes('check_qrconnect')) {
          sawScanPoll = true
          void response
            .json()
            .then((body: unknown) => {
              const status = (body as { data?: { status?: string } })?.data?.status
              if (status === 'confirmed' || status === 'success') {
                void readUsername(page, usernameResponses).then((username) =>
                  finish({ ok: true, username })
                )
              } else if (status === 'expired') {
                finish({ ok: false, reason: '二维码已过期，请重新登录' })
              } else if (status === 'error' || status === 'denied') {
                finish({ ok: false, reason: '扫码登录被拒绝' })
              }
            })
            .catch(() => undefined)
        }
        if (
          sawScanPoll &&
          /\/webcast\/user\/me\/|\/web\/query\/user\/|\/user_info|\/login_status/.test(url)
        ) {
          usernameResponses.push(response)
        }
      }

      const timer = setTimeout(
        () => {
          finish({ ok: false, reason: '等待扫码超时' })
        },
        5 * 60 * 1000
      )

      page.on('response', onResponse)
    })
  },

  async isLoginExpired(_page: Page): Promise<boolean> {
    // 直播间页面的登录失效识别属于直播间网页处理逻辑，待实现
    throw new Error('douyin 登录失效检测尚未实现（直播间网页处理待实现）')
  }
}

/** 登录成功后从页面用户信息接口里提取用户名（字段名不固定，递归找常见键） */
async function readUsername(page: Page, collected: Response[]): Promise<string> {
  const pending = [...collected]
  try {
    const response = await page.waitForResponse(
      (r) => /\/webcast\/user\/me\/|\/web\/query\/user\/|\/user_info|\/login_status/.test(r.url()),
      { timeout: 8000 }
    )
    pending.push(response)
  } catch {
    // 页面未再拉用户信息则退回已收集的响应
  }
  for (let i = pending.length - 1; i >= 0; i--) {
    try {
      const body = await pending[i].json()
      const username = pickUsername(body)
      if (username) {
        return username
      }
    } catch {
      // 忽略无法解析的响应
    }
  }
  return ''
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
