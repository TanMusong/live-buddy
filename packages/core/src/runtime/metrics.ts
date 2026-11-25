import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import type { CDPSession, Page } from 'playwright'
import type { ContextMetrics, MetricSample, MetricsSnapshot, PageMetrics } from '@livebuddy/shared'
import type { BrowserInstanceManager } from '../browser/manager'

export type { ContextMetrics, MetricSample, MetricsSnapshot, PageMetrics }

const SERIES_LENGTH = 120

/**
 * Chromium 占用采样器（状态页数据源，每秒一点）：
 *
 * - CPU：CDP `SystemInfo.getProcessInfo` 的各进程累计 CPU 时间差分（跨 Windows / macOS / Linux）
 * - 内存：按 CDP 给出的进程 PID 集做系统级查询（win=tasklist / mac=ps / linux=/proc），
 *   CDP 本身不提供内存字段；均无子进程常驻（windowsHide 下不闪窗）
 * - BrowserContext 侧（只统计 Context，不归属实例）：页面粒度可归因的
 *   JS 堆 / DOM 节点 / 任务 CPU（TaskDuration 差分）；进程级 CPU/内存是整树共享值，
 *   CDP 无 Context→进程 映射，无法按 Context 拆分
 */
export class BrowserMetricsSampler {
  private running = false
  private timer?: ReturnType<typeof setInterval>
  /** 各进程累计 CPU 时间（毫秒）的上次采样值 */
  private readonly lastCpuMs = new Map<number, number>()
  private lastTickAt = 0
  private memoryBytes = 0
  private readonly series: MetricSample[] = []
  /** 各页面 TaskDuration 上次采样（算页面 CPU% 用；页面消亡随 GC 释放） */
  private readonly lastTask = new WeakMap<Page, { taskDurationSec: number; at: number }>()
  /**
   * 各页面的 Performance CDP 会话：TaskDuration 计数**按会话**累计
   * （detach 重连即归零，实测），会话须持久持有；页面关闭随会话消亡
   */
  private readonly sessions = new WeakMap<Page, CDPSession>()
  /** 最近一轮采到的 BrowserContext 列表（每轮刷新） */
  private contexts: ContextMetrics[] = []

  constructor(private readonly browsers: BrowserInstanceManager) {}

  start(): void {
    if (this.running) {
      return
    }
    this.running = true
    this.timer = setInterval(() => {
      void this.sample()
    }, 1000)
    this.timer.unref?.()
    void this.sample()
  }

  stop(): void {
    this.running = false
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }

  snapshot(): MetricsSnapshot {
    const now = Date.now()
    const latest = this.series[this.series.length - 1] ?? { at: now, cpuPercent: 0, memoryBytes: 0 }
    return {
      at: now,
      totalCpuPercent: latest.cpuPercent,
      totalMemoryBytes: latest.memoryBytes,
      series: [...this.series],
      contexts: this.contexts
    }
  }

  private async sample(): Promise<void> {
    try {
      const cdp = await this.browsers.cdpSession()
      if (!cdp) {
        // Chromium 未运行（无活跃 BrowserContext）：占用归零
        this.lastCpuMs.clear()
        this.lastTickAt = 0
        this.memoryBytes = 0
        this.contexts = []
        this.pushSample(Date.now(), 0, 0)
        return
      }
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
      const now = Date.now()
      const cores = Math.max(1, os.cpus().length)
      const seen = new Set<number>()
      let cpuRatio = 0
      for (const info of processInfo) {
        seen.add(info.id)
        // CDP cpuTime：进程启动以来全部线程的累计 CPU 时间（秒）
        const cpuMs = info.cpuTime * 1000
        const last = this.lastCpuMs.get(info.id)
        this.lastCpuMs.set(info.id, cpuMs)
        if (last !== undefined && this.lastTickAt > 0 && now > this.lastTickAt) {
          // busyMs / 距上次采样间隔 = 单核占用比例；除以核数换算为整机占比
          cpuRatio += Math.max(0, cpuMs - last) / (now - this.lastTickAt)
        }
      }
      for (const pid of [...this.lastCpuMs.keys()]) {
        if (!seen.has(pid)) {
          this.lastCpuMs.delete(pid)
        }
      }
      this.lastTickAt = now
      this.memoryBytes = await readProcessesMemory([...seen]).catch(() => this.memoryBytes)
      this.contexts = await this.collectContexts().catch(() => this.contexts)
      this.pushSample(now, round2((cpuRatio / cores) * 100), this.memoryBytes)
    } catch {
      // 采样失败不打断下一轮
    }
  }

  /** BrowserContext 列表：页面指标可归因到会话（进程级 CPU/内存不做拆分） */
  private async collectContexts(): Promise<ContextMetrics[]> {
    const out: ContextMetrics[] = []
    for (const { context, uptimeMs } of this.browsers.listContexts()) {
      const pages: PageMetrics[] = []
      for (const page of context.pages()) {
        const metric = await this.collectPage(page)
        if (metric) {
          pages.push(metric)
        }
      }
      out.push({
        uptimeMs,
        pages,
        jsHeapUsedBytes: pages.reduce((sum, p) => sum + p.jsHeapUsedBytes, 0),
        cpuPercent: round2(pages.reduce((sum, p) => sum + p.cpuPercent, 0))
      })
    }
    return out
  }

  /** 页面的 Performance 会话（每页一个，持久持有使 TaskDuration 跨轮累计） */
  private async performanceSession(page: Page): Promise<CDPSession | null> {
    const cached = this.sessions.get(page)
    if (cached) {
      return cached
    }
    const session = await page
      .context()
      .newCDPSession(page)
      .catch(() => null)
    if (!session) {
      return null
    }
    await session.send('Performance.enable').catch(() => undefined)
    this.sessions.set(page, session)
    return session
  }

  private async collectPage(page: Page): Promise<PageMetrics | null> {
    if (page.isClosed()) {
      return null
    }
    const session = await this.performanceSession(page)
    if (!session) {
      return null
    }
    try {
      const [{ metrics }, title] = await Promise.all([
        session.send('Performance.getMetrics'),
        page.title().catch(() => '')
      ])
      const value = (name: string): number => {
        const found = metrics.find((m) => m.name === name)
        return typeof found?.value === 'number' ? found.value : 0
      }
      const taskDurationSec = value('TaskDuration')
      const now = Date.now()
      const prev = this.lastTask.get(page)
      // TaskDuration 是页面任务累计 CPU 时间（秒，实测 2 秒忙等 Δ≈2.0）；
      // 差分/间隔 = 单核占用比例，与整机口径一致再除以核数（全部核心合计 100%）
      let cpuPercent = 0
      if (prev && now > prev.at) {
        const cores = Math.max(1, os.cpus().length)
        const busyRatio =
          Math.max(0, taskDurationSec - prev.taskDurationSec) / ((now - prev.at) / 1000)
        cpuPercent = round2((busyRatio / cores) * 100)
      }
      this.lastTask.set(page, { taskDurationSec, at: now })
      return {
        url: page.url(),
        title,
        jsHeapUsedBytes: value('JSHeapUsedSize'),
        jsHeapTotalBytes: value('JSHeapTotalSize'),
        domNodes: value('Nodes'),
        documents: value('Documents'),
        taskDurationSec,
        cpuPercent
      }
    } catch {
      // 页面已关闭/会话消亡：清掉缓存，下轮重建
      this.sessions.delete(page)
      return null
    }
  }

  private pushSample(at: number, cpuPercent: number, memoryBytes: number): void {
    this.series.push({ at, cpuPercent, memoryBytes })
    if (this.series.length > SERIES_LENGTH) {
      this.series.splice(0, this.series.length - SERIES_LENGTH)
    }
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** 一组 PID 的物理内存占用之和（字节）；按平台查询，失败返回 0 */
function readProcessesMemory(pids: number[]): Promise<number> {
  if (pids.length === 0) {
    return Promise.resolve(0)
  }
  if (process.platform === 'win32') {
    return readWindowsMemory(pids)
  }
  if (process.platform === 'darwin') {
    return readDarwinMemory(pids)
  }
  return readLinuxMemory(pids)
}

function readWindowsMemory(pids: number[]): Promise<number> {
  return new Promise((resolve) => {
    // tasklist 为 console 子系统程序：必须 windowsHide，否则每次采样闪命令行窗口
    execFile(
      'tasklist',
      ['/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 5000 },
      (error, stdout) => {
        if (error) {
          resolve(0)
          return
        }
        const wanted = new Set(pids)
        let totalBytes = 0
        for (const line of stdout.split('\n')) {
          // "chrome.exe","1234","Console","1","123,456 K"
          const matched = /^"([^"]*)","(\d+)","([^"]*)","([^"]*)","([^"]*)"/.exec(line.trim())
          if (!matched || !wanted.has(Number(matched[2]))) {
            continue
          }
          const kb = Number.parseInt(matched[5].replace(/[^\d]/g, ''), 10)
          if (Number.isFinite(kb)) {
            totalBytes += kb * 1024
          }
        }
        resolve(totalBytes)
      }
    )
  })
}

function readDarwinMemory(pids: number[]): Promise<number> {
  return new Promise((resolve) => {
    execFile('ps', ['-axo', 'rss=,pid='], { windowsHide: true, timeout: 5000 }, (error, stdout) => {
      if (error) {
        resolve(0)
        return
      }
      const wanted = new Set(pids)
      let totalBytes = 0
      for (const line of stdout.split('\n')) {
        const parts = line.trim().split(/\s+/)
        const rssKb = Number(parts[0])
        const pid = Number(parts[1])
        if (wanted.has(pid) && Number.isFinite(rssKb)) {
          totalBytes += rssKb * 1024
        }
      }
      resolve(totalBytes)
    })
  })
}

function readLinuxMemory(pids: number[]): Promise<number> {
  let totalBytes = 0
  for (const pid of pids) {
    try {
      // /proc/<pid>/statm 第二列为常驻页数
      const statm = readFileSync(`/proc/${pid}/statm`, 'utf8').split(' ')
      totalBytes += Number(statm[1] ?? 0) * 4096
    } catch {
      // 进程可能已退出
    }
  }
  return Promise.resolve(totalBytes)
}
