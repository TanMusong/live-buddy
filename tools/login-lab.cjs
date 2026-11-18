#!/usr/bin/env node
/**
 * 登录实验室：常驻测试进程，用于人工扫码验证登录全流程。
 *
 * 用法：
 *   node tools/login-lab.cjs          复用已有 douyin 实例（已登录则直接报告）
 *   node tools/login-lab.cjs --fresh  强制创建全新实例（全新 Profile，完整首登流程）
 *
 * 行为：启动登录 → 二维码写入 .login-lab/qr.png，事件与状态写入 .login-lab/status.json；
 *      扫码成功后打印用户名与实例状态；进程保持运行便于事后检查。
 */
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const labDir = path.join(root, '.login-lab')
fs.mkdirSync(labDir, { recursive: true })

process.env.LB_DATA_DIR = path.join(labDir, 'data')

const { createCore } = require(path.join(root, 'packages', 'core', 'dist', 'index.js'))

const core = createCore()
const PLATFORM = 'douyin'
const FRESH = process.argv.includes('--fresh')

/** 本次登录的目标实例（--fresh 时新建） */
let activeInstance = null

function writeStatus(phase, extra = {}) {
  const instance = activeInstance
  const payload = {
    phase,
    instanceId: instance?.id ?? null,
    runStatus: instance ? core.instances.get(instance.id)?.runStatus : null,
    liveStatus: instance ? core.instances.get(instance.id)?.liveStatus : null,
    loginUsername: instance ? core.instances.get(instance.id)?.loginUsername : null,
    updatedAt: new Date().toISOString(),
    ...extra
  }
  fs.writeFileSync(path.join(labDir, 'status.json'), JSON.stringify(payload, null, 2))
}

function saveQr(dataUrl) {
  const base64 = String(dataUrl).replace(/^data:image\/\w+;base64,/, '')
  fs.writeFileSync(path.join(labDir, 'qr.png'), Buffer.from(base64, 'base64'))
}

async function attachDebugHooks() {
  const ctx = core.browsers.get(activeInstance?.id ?? '')
  const page = ctx?.pages()[0]
  if (!page || page.__labHooked) {
    return
  }
  page.__labHooked = true
  page.on('response', (r) => {
    if (r.url().includes('check_qrconnect')) {
      r.json()
        .then((b) => console.log('[lab] QRSTATUS', b?.data?.status))
        .catch(() => {})
    }
  })
  console.log('[lab] debug hooks attached')
}

let attempts = 0
const MAX_ATTEMPTS = 5

async function maybeRestartLogin() {
  const instance = activeInstance && core.instances.get(activeInstance.id)
  if (!instance || instance.runStatus === 'running' || attempts >= MAX_ATTEMPTS) {
    return
  }
  attempts += 1
  console.log(`[lab] 第 ${attempts} 次重试登录…`)
  await new Promise((r) => setTimeout(r, 2000))
  try {
    await core.login.startLogin(instance.id, { waitTimeoutMs: 30 * 60 * 1000 })
    await attachDebugHooks()
    console.log('[lab] 登录流程已（重新）启动')
  } catch (error) {
    console.error('[lab] 重启登录失败', error)
    writeStatus('failed', { reason: error instanceof Error ? error.message : String(error) })
  }
}

core.events.on('*', (event) => {
  if (!activeInstance || event.instanceId !== activeInstance.id) {
    return
  }
  const p = event.payload
  switch (event.kind) {
    case 'login.qr_ready':
    case 'login.qr_refreshed':
      saveQr(p.image)
      console.log(`[lab] ${event.kind} → .login-lab/qr.png (dataUrl length=${p.image.length})`)
      writeStatus('waiting_scan', { qrEvent: event.kind })
      break
    case 'login.scanned':
      console.log('[lab] login.scanned 已扫码，等待手机确认…')
      writeStatus('scanned')
      break
    case 'login.succeeded':
      console.log(`[lab] login.succeeded username=${JSON.stringify(p.username)}`)
      writeStatus('succeeded', { username: p.username })
      break
    case 'login.failed':
      console.log(`[lab] login.failed reason=${JSON.stringify(p.reason)}`)
      writeStatus('failed', { reason: p.reason })
      void maybeRestartLogin()
      break
    default:
      console.log('[lab] EVENT', event.kind, JSON.stringify(p))
      break
  }
})

async function main() {
  if (FRESH) {
    activeInstance = core.instances.create({
      name: '抖音登录实验室-' + new Date().toISOString().slice(11, 19),
      platform: PLATFORM,
      roomUrl: 'https://live.douyin.com/',
      refreshIntervalSec: 30
    })
    console.log('[lab] --fresh 新建实例', activeInstance.id)
  } else {
    activeInstance = core.instances.list().find((i) => i.platform === PLATFORM) ?? null
    if (!activeInstance) {
      activeInstance = core.instances.create({
        name: '抖音登录实验室',
        platform: PLATFORM,
        roomUrl: 'https://live.douyin.com/',
        refreshIntervalSec: 30
      })
      console.log('[lab] created instance', activeInstance.id)
    } else {
      console.log(
        '[lab] reuse instance',
        activeInstance.id,
        'runStatus=' + activeInstance.runStatus,
        'loginUsername=' + JSON.stringify(activeInstance.loginUsername)
      )
    }
  }

  if (activeInstance.runStatus === 'running') {
    console.log('[lab] 实例已是登录运行态；完整重测请加 --fresh')
    writeStatus('succeeded', { username: activeInstance.loginUsername })
    return
  }

  writeStatus('starting')
  console.log('[lab] startLogin…')
  await core.login.startLogin(activeInstance.id, { waitTimeoutMs: 30 * 60 * 1000 })
  await attachDebugHooks()
  console.log('[lab] 登录流程已启动，等待二维码与扫码结果…')

  // 保持进程驻留，便于扫码后检查
  setInterval(() => {
    // keep-alive
  }, 60 * 1000)
}

process.on('SIGINT', () => {
  console.log('\n[lab] 收到退出信号，清理中…')
  void core.dispose().finally(() => process.exit(0))
})

main().catch((error) => {
  console.error('[lab] FATAL', error)
  writeStatus('failed', { reason: error instanceof Error ? error.message : String(error) })
  process.exit(1)
})
