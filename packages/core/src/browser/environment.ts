import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import type { EnvironmentStatus } from '@livebuddy/shared'

/** 失败后的备用下载镜像（换镜像重试，D7） */
const FALLBACK_DOWNLOAD_HOST = 'https://cdn.npmmirror.com/binaries/playwright'

type StatusListener = (status: EnvironmentStatus) => void

/** 安装器输出的 ANSI 样式控制符（ESC 控制字符经构造函数生成，避开 no-control-regex） */
const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

/** 安装器输出带 ANSI 样式控制符，展示前剥离 */
function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '')
}

/**
 * 环境组件服务（D7/D31）：检测 Playwright Chromium 是否可用，缺失时按需下载。
 *
 * - 就绪判据：`LB_CHROMIUM_EXECUTABLE` 覆盖路径（存在才算）或 Playwright 内置 Chromium 可执行文件存在
 * - 下载走 Playwright CLI（`cli.js install chromium --no-shell`）子进程，解析其进度输出；
 *   不直连 CDN、不复制其解压/标记逻辑，避免与 Playwright 内部实现耦合
 * - 子进程用 `ELECTRON_RUN_AS_NODE=1` 拉起 `process.execPath`：桌面（Electron）与
 *   Docker（Node）同一条路径，不依赖系统是否预装 Node
 * - 默认镜像失败后自动换 `PLAYWRIGHT_DOWNLOAD_HOST` 备用镜像重试一次
 */
export class EnvironmentService {
  private status: EnvironmentStatus
  private child?: ChildProcess
  private readonly listeners = new Set<StatusListener>()

  constructor(private readonly overrideExecutablePath?: string) {
    this.status = this.computeStatus()
  }

  getStatus(): EnvironmentStatus {
    // 下载中不重算；失败态保留错误信息（除非环境已就绪，如用户手动放置浏览器后恢复）
    if (this.status.state === 'downloading') {
      return this.status
    }
    const status = this.computeStatus()
    if (status.ready || this.status.state !== 'failed') {
      this.status = status
    }
    return this.status
  }

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 启动下载（幂等：已在下载中则直接返回当前状态） */
  startDownload(): EnvironmentStatus {
    if (this.status.state === 'downloading') {
      return this.status
    }
    void this.runDownload()
    return this.status
  }

  private computeStatus(): EnvironmentStatus {
    if (this.overrideExecutablePath) {
      if (existsSync(this.overrideExecutablePath)) {
        return {
          ready: true,
          state: 'ready',
          executablePath: this.overrideExecutablePath
        }
      }
      return {
        ready: false,
        state: 'override_missing',
        message: `LB_CHROMIUM_EXECUTABLE 指向的浏览器不存在：${this.overrideExecutablePath}`
      }
    }
    let executablePath: string
    try {
      executablePath = chromium.executablePath()
    } catch (error) {
      return {
        ready: false,
        state: 'missing',
        message: error instanceof Error ? error.message : String(error)
      }
    }
    if (existsSync(executablePath)) {
      return { ready: true, state: 'ready', executablePath }
    }
    return { ready: false, state: 'missing' }
  }

  private update(status: EnvironmentStatus): void {
    this.status = status
    for (const listener of [...this.listeners]) {
      listener(status)
    }
  }

  private async runDownload(): Promise<void> {
    this.update({
      ready: false,
      state: 'downloading',
      progress: { percent: 0 },
      message: '正在准备下载…'
    })
    // 第一轮走默认镜像（Playwright 自带多镜像回退）；失败后换备用镜像再试一次
    for (const downloadHost of [undefined, FALLBACK_DOWNLOAD_HOST]) {
      try {
        await this.runInstaller(downloadHost)
        const status = this.computeStatus()
        if (status.ready) {
          this.update(status)
          return
        }
      } catch (error) {
        if (downloadHost === undefined) {
          this.update({
            ready: false,
            state: 'downloading',
            progress: { percent: 0 },
            message: '默认镜像下载失败，正在切换镜像重试…'
          })
          continue
        }
        this.update({
          ready: false,
          state: 'failed',
          message: error instanceof Error ? error.message : String(error)
        })
        return
      }
    }
    this.update({
      ready: false,
      state: 'failed',
      message: '下载完成但未检测到浏览器可执行文件'
    })
  }

  /** 拉起 Playwright CLI 安装 Chromium，解析进度输出 */
  private runInstaller(downloadHost?: string): Promise<void> {
    const cliPath = path.join(path.dirname(require.resolve('playwright')), 'cli.js')
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      // Electron 进程以纯 Node 身份运行 CLI（Docker 端本就是 Node，此变量无副作用）
      ELECTRON_RUN_AS_NODE: '1'
    }
    if (downloadHost) {
      env.PLAYWRIGHT_DOWNLOAD_HOST = downloadHost
    }
    const child = spawn(process.execPath, [cliPath, 'install', 'chromium', '--no-shell'], {
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.child = child
    let stderrTail = ''
    child.stdout?.on('data', (chunk: Buffer) => this.parseProgress(chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      stderrTail = (stderrTail + text).slice(-2000)
      this.parseProgress(text)
    })
    return new Promise<void>((resolve, reject) => {
      child.on('error', (error) => {
        this.child = undefined
        reject(error)
      })
      child.on('exit', (code) => {
        this.child = undefined
        if (code === 0) {
          resolve()
          return
        }
        reject(
          new Error(
            `环境组件下载失败（退出码 ${code}）：${stripAnsi(stderrTail).trim().split('\n').pop() ?? ''}`
          )
        )
      })
    })
  }

  /** 解析 Playwright 安装器输出（非 TTY 为 `|xxx| 30% of 95.4 MiB` 形态） */
  private parseProgress(text: string): void {
    for (const line of text.split(/\r?\n/)) {
      const labelMatch = line.match(/Downloading\s+(.+?)\s+from\s/i)
      if (labelMatch) {
        // 组件名去掉 ANSI 样式、括号注记与版本号，如 "FFmpeg (playwright ffmpeg v1013)" → "FFmpeg"
        const label = stripAnsi(labelMatch[1])
          .replace(/\s+\(.*$/, '')
          .replace(/\s+\d.*$/, '')
          .trim()
        this.update({
          ready: false,
          state: 'downloading',
          progress: { percent: 0, label },
          message: '正在下载环境组件…'
        })
        continue
      }
      const progressMatch = line.match(/\|\s*(\d+)% of ([\d.]+) MiB/) ?? line.match(/\b(\d+)%/)
      if (progressMatch) {
        const percent = Math.min(100, Math.max(0, Number.parseInt(progressMatch[1], 10)))
        const totalMb = progressMatch[2] ? Number.parseFloat(progressMatch[2]) : undefined
        this.update({
          ready: false,
          state: 'downloading',
          progress: { percent, label: this.status.progress?.label, totalMb },
          message: '正在下载环境组件…'
        })
      }
    }
  }

  /** 释放：下载子进程随主进程退出而终止 */
  dispose(): void {
    this.child?.kill()
    this.child = undefined
  }
}
