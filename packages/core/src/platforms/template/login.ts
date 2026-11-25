import type { Page } from 'playwright'
import type {
  LoginCheckResult,
  LoginScanResult,
  PlatformEventEmitter,
  PlatformLoginScript,
  QrCodeSnapshot
} from '../types'

/**
 * 登录脚本模板。新平台复制本目录后实现以下能力：
 * 1. openLogin —— 在登录页唤起扫码登录入口（弹层/按钮）；登录页直接展示二维码则空实现
 * 2. captureQrCode —— 从登录页捕获当前登录二维码（注意页面可能自动刷新二维码）
 * 3. waitScanResult —— 等待扫码结果（成功自动跳转 / 失败给出提示），成功时返回用户名
 * 4. isLoginExpired —— 依据直播间页面 HTML 判断登录是否失效
 */
export const login: PlatformLoginScript = {
  async openLogin(_page: Page): Promise<void> {
    throw new Error('template 平台登录脚本未实现: openLogin')
  },

  async captureQrCode(_page: Page): Promise<QrCodeSnapshot | null> {
    throw new Error('template 平台登录脚本未实现: captureQrCode')
  },

  async waitScanResult(_page: Page, _emit: PlatformEventEmitter): Promise<LoginScanResult> {
    throw new Error('template 平台登录脚本未实现: waitScanResult')
  },

  async isLoginExpired(_page: Page): Promise<boolean> {
    throw new Error('template 平台登录脚本未实现: isLoginExpired')
  },

  async checkLoginStatus(_page: Page): Promise<LoginCheckResult> {
    throw new Error('template 平台登录脚本未实现: checkLoginStatus')
  }
}
