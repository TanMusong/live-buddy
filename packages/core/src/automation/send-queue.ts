/**
 * 发送队列（用户规范）：同一发送通道**串行**发送、按间隔节流；
 * 待发送消息超过容量（实例配置「最大消息队列」）时**丢弃最早的一条**。
 *
 * 队列/节流是通用编排而非平台差异（参考 temp/live-bot 的队列与延迟概念，不照搬实现）：
 * 平台回复脚本只负责单条发送，本模块负责排队、节流与超限丢弃。
 */

/** 发送间隔（毫秒）：两次发送之间的最小间隔（防平台限流） */
export const SEND_INTERVAL_MS = 500

interface QueueItem {
  content: string
  send: (content: string) => Promise<void>
  resolve: () => void
  reject: (error: unknown) => void
}

export class SendQueue {
  private pending: QueueItem[] = []
  private draining = false

  /**
   * 入队一条消息：超出 maxQueued 时丢弃最早的一条（其调用方按已丢弃结算）。
   * 返回的 Promise 在消息**发送完成**时兑现、**被丢弃**时也兑现；
   * 发送本身失败时拒绝（队列继续处理后续消息）。
   */
  enqueue(
    content: string,
    maxQueued: number,
    send: (content: string) => Promise<void>
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const limit = Math.max(1, maxQueued)
      if (this.pending.length >= limit) {
        const dropped = this.pending.shift()
        console.warn(`[send-queue] 队列已满(${limit})，丢弃最早消息: ${dropped?.content ?? ''}`)
        dropped?.resolve()
      }
      this.pending.push({ content, send, resolve, reject })
      void this.drain()
    })
  }

  private async drain(): Promise<void> {
    if (this.draining) {
      return
    }
    this.draining = true
    try {
      while (this.pending.length > 0) {
        const item = this.pending.shift() as QueueItem
        try {
          await item.send(item.content)
          item.resolve()
        } catch (error) {
          item.reject(error)
        }
        if (this.pending.length > 0) {
          await new Promise((r) => setTimeout(r, SEND_INTERVAL_MS))
        }
      }
    } finally {
      this.draining = false
    }
  }
}
