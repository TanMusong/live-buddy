import { app, BrowserWindow, ipcMain, Menu, shell, Tray, nativeImage } from 'electron'
import path from 'node:path'
import { createCore, type Core } from '@livebuddy/core'
import { buildApp } from '@livebuddy/server'

type Server = Awaited<ReturnType<typeof buildApp>>

const isDev = !app.isPackaged
const DEV_UI_URL = 'http://localhost:5173'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let core: Core | null = null
let server: Server | null = null
let quitting = false

/**
 * 后端服务管理：桌面端把 Fastify 内嵌在 Electron 主进程里，
 * 业务逻辑全部位于 @livebuddy/core 与 @livebuddy/server，这里只负责启停。
 */
async function startBackend(): Promise<void> {
  core = createCore()
  server = await buildApp({ core, serveStatic: !isDev })
  await server.listen({ port: core.env.LB_API_PORT, host: core.env.LB_API_HOST })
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
    const port = core?.env.LB_API_PORT ?? 3789
    await mainWindow.loadURL(`http://127.0.0.1:${port}`)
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
