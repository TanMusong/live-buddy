import type { EnvironmentStatus, LiveEvent } from '@livebuddy/shared'

export type WsStatus = 'connecting' | 'open' | 'closed'

type WsMessage =
  | { type: 'hello'; message: string }
  | { type: 'event'; event: LiveEvent }
  | { type: 'environment'; status: EnvironmentStatus }

const eventListeners = new Set<(event: LiveEvent) => void>()
const statusListeners = new Set<(status: WsStatus) => void>()
const environmentListeners = new Set<(status: EnvironmentStatus) => void>()

let socket: WebSocket | null = null
let status: WsStatus = 'closed'
let reconnectTimer: ReturnType<typeof setTimeout> | undefined

function setStatus(next: WsStatus): void {
  status = next
  for (const listener of statusListeners) {
    listener(next)
  }
}

/** 连接后端事件通道（开发态经 Vite 代理到 Fastify /ws），断线自动重连 */
export function connectWs(): void {
  if (
    socket &&
    (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
  ) {
    return
  }
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  socket = new WebSocket(`${protocol}//${location.host}/ws`)
  setStatus('connecting')

  socket.onopen = () => setStatus('open')
  socket.onerror = () => socket?.close()
  socket.onclose = () => {
    socket = null
    setStatus('closed')
    reconnectTimer = setTimeout(connectWs, 3000)
  }
  socket.onmessage = (message) => {
    try {
      const parsed = JSON.parse(message.data as string) as WsMessage
      if (parsed.type === 'event') {
        for (const listener of eventListeners) {
          listener(parsed.event)
        }
      } else if (parsed.type === 'environment') {
        for (const listener of environmentListeners) {
          listener(parsed.status)
        }
      }
    } catch {
      // 忽略无法解析的消息
    }
  }
}

export function disconnectWs(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
  }
  socket?.close()
}

export function onLiveEvent(listener: (event: LiveEvent) => void): () => void {
  eventListeners.add(listener)
  return () => eventListeners.delete(listener)
}

/** 环境组件（Chromium）状态推送（下载进度等） */
export function onEnvironmentStatus(listener: (status: EnvironmentStatus) => void): () => void {
  environmentListeners.add(listener)
  return () => environmentListeners.delete(listener)
}

export function onWsStatus(listener: (status: WsStatus) => void): () => void {
  statusListeners.add(listener)
  listener(status)
  return () => statusListeners.delete(listener)
}
