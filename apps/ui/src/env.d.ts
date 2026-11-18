/// <reference types="vite/client" />

/** 桌面端（Electron preload）注入的最小桥；Web 端不存在 */
interface LiveBuddyBridge {
  platform: string
  versions: { electron: string; node: string }
  /** 在系统默认浏览器中打开链接 */
  openExternal: (url: string) => Promise<void>
}

interface Window {
  livebuddy?: LiveBuddyBridge
}
