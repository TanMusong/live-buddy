import { contextBridge, ipcRenderer } from 'electron'

/**
 * 渲染进程预加载：只暴露最小、白名单化的 API。
 * 业务数据一律走 Fastify REST/WebSocket，不通过 IPC 直连。
 */
contextBridge.exposeInMainWorld('livebuddy', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    node: process.versions.node
  },
  /** 在系统默认浏览器中打开链接 */
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url)
})
