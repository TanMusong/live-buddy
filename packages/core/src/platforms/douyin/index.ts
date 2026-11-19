import { douyinRoomUrl } from '@livebuddy/shared'
import type { PlatformScriptPack } from '../types'
import { hook } from './hook'
import { login } from './login'
import { reply } from './reply'

/** 抖音直播平台脚本包（登录已实现，直播间 hook/reply 待实现） */
export const douyinPack: PlatformScriptPack = {
  id: 'douyin',
  displayName: '抖音直播',
  roomUrl: (roomId) => douyinRoomUrl(roomId),
  login,
  hook,
  reply
}

export { hook, login, reply }
