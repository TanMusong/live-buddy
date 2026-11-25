import { createCore } from '@livebuddy/core'
import { resolveApiPort } from '@livebuddy/shared'
import { buildApp } from './app'

/**
 * 独立进程入口（Docker / 本地单独起后端）。
 * 桌面端不走这里，由 Electron 主进程内嵌 buildApp()。
 */
async function main(): Promise<void> {
  const core = createCore()
  const app = await buildApp({
    core,
    serveStatic: process.env.NODE_ENV === 'production'
  })

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info(`收到 ${signal}，正在退出…`)
    await app.close()
    await core.dispose()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))

  // 端口配置：固定值或区间随机；独立进程（Docker）默认固定 3789
  const port = resolveApiPort(core.env.LB_API_PORT, '3789')
  await app.listen({ port, host: core.env.LB_API_HOST })
  app.log.info(`LiveBuddy API 已启动: http://${core.env.LB_API_HOST}:${port}`)
}

main().catch((error) => {
  console.error('服务启动失败:', error)
  process.exit(1)
})
