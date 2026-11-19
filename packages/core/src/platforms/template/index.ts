import type { PlatformScriptPack } from '../types'
import { hook } from './hook'
import { login } from './login'
import { reply } from './reply'

/**
 * 平台脚本包模板。新平台 = 复制本目录 → 改 id/displayName → 实现三份脚本 → 注册到 PlatformRegistry。
 * 本模板不注册、不实现任何网页处理逻辑。
 */
export const templatePack: PlatformScriptPack = {
  id: 'template',
  displayName: '模板平台（仅结构，未实现）',
  /** 房间号 → 直播间链接（各平台按自己的链接规则实现） */
  roomUrl: (roomId) => `https://example.com/live/${roomId}`,
  login,
  hook,
  reply
}

export { hook, login, reply }
