import type { LiveEvent, LiveEventKind } from '@livebuddy/shared'

/**
 * 自动化处理器契约。
 * 欢迎观众、感谢礼物、轮播消息、AI 回复等能力各自实现该接口，
 * 由注册表把统一事件分发给感兴趣的处理器。
 */
export interface AutomationHandler {
  readonly name: string
  /** 该处理器关心的事件类型 */
  readonly interestedKinds: readonly LiveEventKind[]
  handle(event: LiveEvent): Promise<void> | void
}

export class AutomationRegistry {
  private handlers: AutomationHandler[] = []

  register(handler: AutomationHandler): void {
    if (this.handlers.some((h) => h.name === handler.name)) {
      throw new Error(`自动化处理器已存在: ${handler.name}`)
    }
    this.handlers.push(handler)
  }

  list(): AutomationHandler[] {
    return [...this.handlers]
  }

  async dispatch(event: LiveEvent): Promise<void> {
    for (const handler of this.handlers) {
      if (handler.interestedKinds.includes(event.kind)) {
        await handler.handle(event)
      }
    }
  }
}
