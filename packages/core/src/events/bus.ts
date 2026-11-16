import type { LiveEvent, LiveEventHandler, LiveEventKind } from '@livebuddy/shared'

type KindKey = LiveEventKind | '*'

/** 直播间统一事件总线：适配器发事件，自动化处理器收事件 */
export class LiveEventBus {
  private handlers = new Map<KindKey, Set<LiveEventHandler>>()

  /** 订阅事件；kind 为 '*' 时接收全部事件。返回取消订阅函数 */
  on(kind: KindKey, handler: LiveEventHandler): () => void {
    let set = this.handlers.get(kind)
    if (!set) {
      set = new Set()
      this.handlers.set(kind, set)
    }
    set.add(handler)
    return () => {
      set.delete(handler)
    }
  }

  emit(event: LiveEvent): void {
    for (const handler of this.handlers.get(event.kind) ?? []) {
      handler(event)
    }
    for (const handler of this.handlers.get('*') ?? []) {
      handler(event)
    }
  }
}
