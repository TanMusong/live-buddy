import { app, BrowserWindow, ipcMain, Menu, shell, Tray, nativeImage } from 'electron'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { createCore, type Core } from '@livebuddy/core'
import { resolveApiPort } from '@livebuddy/shared'
import { buildApp } from '@livebuddy/server'

type Server = Awaited<ReturnType<typeof buildApp>>

const isDev = !app.isPackaged
const DEV_UI_URL = 'http://localhost:5173'
/** 桌面发布版默认端口区间：避开常用服务端口与系统临时端口区（49152+），每次启动随机取一 */
const DESKTOP_PORT_RANGE = '40000-40999'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let core: Core | null = null
let server: Server | null = null
let quitting = false
/** 实际监听端口（区间随机时供窗口加载用） */
let listenPort: number | undefined

/**
 * 后端服务管理：桌面端把 Fastify 内嵌在 Electron 主进程里，
 * 业务逻辑全部位于 @livebuddy/core 与 @livebuddy/server，这里只负责启停。
 */
async function startBackend(): Promise<void> {
  // 开发模式下 pnpm --filter 启动的 cwd 是 apps/desktop，`./data`（LB_DATA_DIR 默认值）
  // 会解析到 apps/desktop/data 而与 dev:server 的数据分家；默认统一指向仓库根 data/，
  // 显式设置 LB_DATA_DIR 时以显式为准（D28）。
  if (!process.env.LB_DATA_DIR && isDev) {
    process.env.LB_DATA_DIR = path.join(__dirname, '..', '..', '..', 'data')
  }
  // 发布版生成访问令牌：端口只允许桌面端访问，浏览器直接访问被拒（token 门禁见 buildApp）
  if (app.isPackaged && !process.env.LB_API_TOKEN) {
    process.env.LB_API_TOKEN = randomBytes(24).toString('hex')
  }
  core = createCore()
  server = await buildApp({
    core,
    serveStatic: !isDev,
    // 发布版前端产物随包分发在 ui/dist（打包时由 scripts/copy-ui.mjs 拷入），显式指定以免解析到依赖目录
    staticDir: isDev ? undefined : path.join(__dirname, '..', 'ui', 'dist')
  })
  const host = core.env.LB_API_HOST
  // 桌面发布版默认安全区间随机端口（可用 LB_API_PORT 覆盖为固定值/其他区间）；
  // 开发模式默认固定 3789（Vite 代理目标固定，区间随机会对不上）
  const fallback = app.isPackaged ? DESKTOP_PORT_RANGE : '3789'
  const portConfig = core.env.LB_API_PORT || fallback
  const listen = async (port: number): Promise<void> => {
    await server?.listen({ port, host })
    listenPort = port
  }
  if (!portConfig.includes('-')) {
    await listen(resolveApiPort(portConfig, fallback))
    return
  }
  // 区间随机：端口被占用则换号重试
  let lastError: unknown
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await listen(resolveApiPort(portConfig, fallback))
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') {
        throw error
      }
      lastError = error
    }
  }
  throw lastError
}

async function stopBackend(): Promise<void> {
  await server?.close().catch(() => undefined)
  await core?.dispose().catch(() => undefined)
  server = null
  core = null
}

/** 开发模式下等待 Vite 开发服务就绪，避免窗口加载失败 */
async function waitForDevServer(url: string, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) {
        return
      }
    } catch {
      // 开发服务尚未就绪
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`等待前端开发服务超时: ${url}`)
}

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    title: 'LiveBuddy 播伴',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  if (isDev) {
    await waitForDevServer(DEV_UI_URL)
    await mainWindow.loadURL(DEV_UI_URL)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    // 发布版经访问令牌进入（种子 HttpOnly Cookie），浏览器直接访问该端口被拒
    const port = listenPort ?? 3789
    const token = process.env.LB_API_TOKEN
    await mainWindow.loadURL(`http://127.0.0.1:${port}${token ? `/?token=${token}` : ''}`)
  }

  // 关闭窗口时隐藏到系统托盘，而不是退出应用
  mainWindow.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function createTray(): void {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray-icon.png'))
  tray = new Tray(icon)
  tray.setToolTip('LiveBuddy 播伴')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: '显示主窗口',
        click: () => {
          mainWindow?.show()
          mainWindow?.focus()
        }
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  )
  tray.on('click', () => {
    mainWindow?.show()
    mainWindow?.focus()
  })
}

app.whenReady().then(async () => {
  await startBackend()
  // 桌面端链接一律用系统默认浏览器打开（如直播间地址）
  ipcMain.handle('shell:openExternal', (_event, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      return shell.openExternal(url)
    }
  })
  createTray()
  await createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow()
    }
  })
})

// 所有窗口关闭后应用保活（托盘驻留）
app.on('window-all-closed', () => {
  // 不退出：由托盘菜单「退出」或 before-quit 收尾
})

app.on('before-quit', (event) => {
  if (quitting) {
    return
  }
  event.preventDefault()
  quitting = true
  void stopBackend().finally(() => app.quit())
})
