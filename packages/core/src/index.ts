import { loadEnv, type AppEnv } from '@livebuddy/shared'
import { AiClient } from './ai/client'
import { AutomationRegistry } from './automation/registry'
import { AvatarService } from './avatars/service'
import { BrowserInstanceManager } from './browser/manager'
import { createDb, type Db } from './db'
import { LiveEventBus } from './events/bus'
import { MonitorInstanceManager } from './instances/manager'
import { LogRecorder } from './logs/recorder'
import { EventLogger } from './logs/event-logger'
import { LoginService } from './login/service'
import { ensureAppPaths, resolveAppPaths, type AppPaths } from './paths'
import { douyinPack } from './platforms/douyin'
import { PlatformRegistry } from './platforms/registry'
import { RuntimeConfigCache } from './runtime/config-cache'
import { InstanceRunner } from './runtime/instance-runner'
import { InstanceScriptRuntime } from './scripts/runtime'
import { SettingsManager } from './settings/manager'

export interface Core {
  env: AppEnv
  paths: AppPaths
  db: Db
  events: LiveEventBus
  platforms: PlatformRegistry
  browsers: BrowserInstanceManager
  instances: MonitorInstanceManager
  automations: AutomationRegistry
  scripts: InstanceScriptRuntime
  login: LoginService
  logs: LogRecorder
  /** 事件日志器：已开启功能的捕获事件落 event 日志通道 */
  eventLogger: EventLogger
  settings: SettingsManager
  ai: AiClient
  /** 运行时配置同步：执行过程读取最新配置的统一入口 */
  runtimeConfig: RuntimeConfigCache
  /** 实例运行时编排（浏览器常开、按间隔刷新、开播功能、暂停/登录失效语义） */
  runner: InstanceRunner
  /** 主播头像服务（服务端下载缓存，前端不直接请求平台 URL） */
  avatars: AvatarService
  /** 释放所有资源（关闭数据库、浏览器等） */
  dispose(): Promise<void>
}

export interface CreateCoreOptions {
  /** 覆盖环境变量（便于测试与嵌入方注入） */
  env?: AppEnv
}

/**
 * 业务核心组装入口。
 * 桌面端（Electron 内嵌）与 Docker 端（独立进程）都通过它获得同一套能力。
 */
export function createCore(options: CreateCoreOptions = {}): Core {
  const env = options.env ?? loadEnv()
  const paths = resolveAppPaths(env.LB_DATA_DIR)
  ensureAppPaths(paths)

  const db = createDb(paths)
  const events = new LiveEventBus()
  const platforms = new PlatformRegistry()
  platforms.register(douyinPack)
  const browsers = new BrowserInstanceManager(paths.profilesDir, env.LB_CHROMIUM_EXECUTABLE)
  const instances = new MonitorInstanceManager(db, events)
  const automations = new AutomationRegistry()
  const scripts = new InstanceScriptRuntime()
  const login = new LoginService({ instances, platforms, browsers, scripts, events })
  const logs = new LogRecorder(db)
  logs.attach(events)
  const settings = new SettingsManager(db, events)
  const runtimeConfig = new RuntimeConfigCache(instances, settings, events, env)
  // 执行过程统一经 RuntimeConfigCache 读最新配置（D14）：保存即生效，无需重启实例
  const ai = new AiClient(() => runtimeConfig.getAppSettings())
  const avatars = new AvatarService(instances, browsers, platforms, paths.avatarsDir, events)
  const runner = new InstanceRunner(instances, browsers, platforms, events, avatars, logs)
  const eventLogger = new EventLogger(logs, runtimeConfig, events)

  return {
    env,
    paths,
    db,
    events,
    platforms,
    browsers,
    instances,
    automations,
    scripts,
    login,
    logs,
    eventLogger,
    settings,
    ai,
    runtimeConfig,
    runner,
    avatars,
    async dispose() {
      runner.stopAll()
      await login.disposeAll()
      scripts.unbindAll()
      await browsers.stopAll()
    }
  }
}

export * from './errors'
export * from './paths'
export * from './db'
export * from './events/bus'
export * from './platforms/types'
export * from './platforms/registry'
export * from './browser/manager'
export * from './instances/manager'
export * from './automation/registry'
export * from './automation/ai-gate'
export * from './scripts/runtime'
export * from './login/flow'
export * from './login/service'
export * from './logs/recorder'
export * from './logs/event-logger'
export * from './settings/manager'
export * from './runtime/config-cache'
export * from './runtime/instance-runner'
export * from './ai/client'
export * from './ai/event-message'
export * from './platforms/douyin/gift-catalog'
export * from './avatars/service'
