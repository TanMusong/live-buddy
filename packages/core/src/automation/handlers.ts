/**
 * 发送类自动化处理器（欢迎 / 点赞 / 感谢礼物 / 感谢关注 / 感谢分享 / 轮播 / 对话），
 * 另有主播指令处理（/stop 暂停实例）。
 *
 * 通用流程：功能开关 → 门槛/触发判据 → 同用户冷却 → 模板或 AI 生成 → 发送队列。
 * - 消息模板与用户提示词同套 `{key}` 占位符（D23），`fillPromptTemplate` 统一填充；
 *   模板全空时跳过发送（事件日志照常记录）。
 * - AI 生成受全局 AI 开关约束（guardAiMessage：关闭则本次跳过并留痕）。
 * - 进房历史批（im/fetch）不产出事件：hook 按「消息时间早于本次处理起点」过滤（见 hook）。
 * - 对话触发判据 = 消息 @ 本机登录用户（平台脚本按 uid ID 级比对，payload.mentionsSelf）。
 * - 冷却/序号按 userId（DOM 通道回退昵称）；userId 仅作内部同用户判定，不进消息正文。
 */
import type {
  DouyinPlatformConfig,
  LiveEvent,
  LiveEventKind,
  MessagePickMode
} from '@livebuddy/shared'
import { maskUserName } from '@livebuddy/shared'
import type { AiClient, ChatMessage } from '../ai/client'
import { trimChatHistory } from '../ai/client'
import { publicErrorText } from '../errors'
import {
  buildFollowMessage,
  buildGiftMessage,
  buildLikeMessage,
  buildReplyMessage,
  buildShareMessage,
  buildWelcomeMessage
} from '../ai/event-message'
import type { LiveEventBus } from '../events/bus'
import type { MonitorInstanceManager } from '../instances/manager'
import type { LogRecorder } from '../logs/recorder'
import type { RuntimeConfigCache } from '../runtime/config-cache'
import { guardAiMessage } from './ai-gate'
import type { AutomationHandler } from './registry'

export interface AutomationDeps {
  events: LiveEventBus
  instances: MonitorInstanceManager
  runtimeConfig: RuntimeConfigCache
  ai: AiClient
  logs: LogRecorder
  /** 发送弹幕到实例直播间（发送队列串行节流）；会话未就绪时抛错 */
  send: (instanceId: string, content: string) => Promise<void>
}

/** 消息组功能（欢迎 / 点赞 / 感谢礼物 / 感谢关注 / 感谢分享）：共用开关 / 冷却 / 模板 / AI 流程 */
type GroupFeature = 'welcome' | 'like' | 'giftThanks' | 'followThanks' | 'shareThanks'
type GroupConfig = DouyinPlatformConfig['like']

const GROUP_LABEL: Record<GroupFeature, string> = {
  welcome: '欢迎消息',
  like: '点赞消息',
  giftThanks: '感谢礼物消息',
  followThanks: '感谢关注消息',
  shareThanks: '感谢分享消息'
}

function errText(e: unknown): string {
  return publicErrorText(e)
}

function clip(text: string): string {
  return text.length > 40 ? `${text.slice(0, 40)}…` : text
}

/** 同用户判定键：优先 userId（IM 通道），DOM 通道回退昵称（与 hook 的 userKey 同规则） */
function userKeyOf(user: string, userId: string | undefined): string {
  return userId ?? user
}

/**
 * 发送称呼：匿名房间（事件带 anonymized）脱敏为首字符+***（D26）；
 * 非匿名房间原名。仅用于消息正文/提示词，去重键仍用 userKeyOf。
 */
function displayNameOf(user: string, anonymized: boolean | undefined): string {
  return anonymized ? maskUserName(user) : user
}

/** 按选取方式取一条模板；顺序模式按调用方序号轮转 */
function pickTemplate(templates: string[], mode: MessagePickMode, seq: number): string {
  if (mode === 'sequential') {
    return templates[seq % templates.length]
  }
  return templates[Math.floor(Math.random() * templates.length)]
}

/** 发送并留痕（事件通道）；失败仅告警，不打断其他处理器 */
async function deliver(
  deps: AutomationDeps,
  label: string,
  handler: string,
  instanceId: string,
  content: string
): Promise<void> {
  try {
    await deps.send(instanceId, content)
  } catch (e) {
    deps.logs.append(instanceId, `【${label}】发送失败：${errText(e)}`, 'warn', 'event')
    return
  }
  deps.events.emit({
    kind: 'automation.executed',
    instanceId,
    timestamp: Date.now(),
    payload: { handler, action: 'sent' }
  })
  deps.logs.append(instanceId, `【${label}】已发送：${clip(content)}`, 'info', 'event')
}

/** 消息组状态（同用户冷却 + 模板顺序序号），进程内随处理器存活 */
interface GroupState {
  lastSentAt: Map<string, number>
  templateSeq: Map<string, number>
}

function createGroupState(): GroupState {
  return { lastSentAt: new Map(), templateSeq: new Map() }
}

/**
 * 消息组公共流程：功能开关 → 门槛 → 同用户冷却 → AI/模板生成 → 发送。
 * @param gate 功能专属门槛（如欢迎的等级门槛）；返回 false 时本次不发送
 * @param build 把模板填成最终消息（与用户提示词同一套占位符，D23）
 */
async function runMessageGroup(params: {
  deps: AutomationDeps
  state: GroupState
  feature: GroupFeature
  instanceId: string
  userKey: string
  build: (template: string) => string
  gate?: (config: DouyinPlatformConfig) => boolean
}): Promise<void> {
  const { deps, state, feature, instanceId, userKey, build } = params
  const config = deps.runtimeConfig.getInstanceConfig(instanceId)
  const group: GroupConfig | undefined = config ? config[feature] : undefined
  if (!config || !group?.enabled || (params.gate && !params.gate(config))) {
    return
  }
  const now = Date.now()
  const cooldownKey = `${instanceId}|${feature}|${userKey}`
  if (
    group.cooldownSec > 0 &&
    now - (state.lastSentAt.get(cooldownKey) ?? 0) < group.cooldownSec * 1000
  ) {
    return
  }
  // 冷却在尝试发送时即计入：一次事件只发一条，失败也不在同一冷却窗口内重试
  state.lastSentAt.set(cooldownKey, now)
  const label = GROUP_LABEL[feature]
  let content: string
  if (group.aiEnabled) {
    if (
      !guardAiMessage({
        logs: deps.logs,
        instanceId,
        app: deps.runtimeConfig.getAppSettings(),
        config,
        feature
      })
    ) {
      return
    }
    const userText = build(group.userPrompt)
    if (!userText.trim()) {
      return
    }
    try {
      content = (
        await deps.ai.chat([
          { role: 'system', content: group.systemPrompt },
          { role: 'user', content: userText }
        ])
      ).trim()
    } catch (e) {
      deps.logs.append(instanceId, `【${label}】AI 生成失败：${errText(e)}`, 'warn', 'event')
      return
    }
    if (!content) {
      return
    }
  } else {
    if (group.templates.length === 0) {
      return
    }
    const seqKey = `${instanceId}|${feature}`
    const seq = state.templateSeq.get(seqKey) ?? 0
    state.templateSeq.set(seqKey, seq + 1)
    content = build(pickTemplate(group.templates, group.pickMode, seq))
    if (!content.trim()) {
      return
    }
  }
  await deliver(deps, label, feature, instanceId, content)
}

/**
 * 欢迎等级门槛：粉丝团用户（勾选忽略门槛时）直接放行；
 * 否则按 minLevel 判定——隐藏等级取区间下界（达到门槛才欢迎，缺等级不放行）。
 */
function passWelcomeGate(
  config: DouyinPlatformConfig,
  p: { level?: number; levelRange?: [number, number]; fansLevel?: number }
): boolean {
  const group = config.welcome
  if (group.fansIgnoreLevelThreshold && (p.fansLevel ?? 0) >= 1) {
    return true
  }
  const level = p.level ?? p.levelRange?.[0]
  return level !== undefined && level >= group.minLevel
}

function createStandardHandlers(deps: AutomationDeps): AutomationHandler[] {
  const groupState = createGroupState()

  const welcome: AutomationHandler = {
    name: 'welcome',
    interestedKinds: ['viewer.joined'],
    handle(event: LiveEvent): Promise<void> {
      if (event.kind !== 'viewer.joined') {
        return Promise.resolve()
      }
      const p = event.payload
      return runMessageGroup({
        deps,
        state: groupState,
        feature: 'welcome',
        instanceId: event.instanceId,
        userKey: userKeyOf(p.user, p.userId),
        build: (t) =>
          buildWelcomeMessage(
            { user: displayNameOf(p.user, p.anonymized), level: p.level, fansLevel: p.fansLevel },
            t
          ),
        gate: (config) => passWelcomeGate(config, p)
      })
    }
  }

  const like: AutomationHandler = {
    name: 'like',
    interestedKinds: ['like.received'],
    handle(event: LiveEvent): Promise<void> {
      if (event.kind !== 'like.received') {
        return Promise.resolve()
      }
      const p = event.payload
      return runMessageGroup({
        deps,
        state: groupState,
        feature: 'like',
        instanceId: event.instanceId,
        userKey: userKeyOf(p.user, p.userId),
        build: (t) =>
          buildLikeMessage(
            {
              user: displayNameOf(p.user, p.anonymized),
              level: p.level,
              fansLevel: p.fansLevel,
              count: p.count
            },
            t
          )
      })
    }
  }

  const giftThanks: AutomationHandler = {
    name: 'giftThanks',
    interestedKinds: ['gift.received'],
    handle(event: LiveEvent): Promise<void> {
      if (event.kind !== 'gift.received') {
        return Promise.resolve()
      }
      const p = event.payload
      return runMessageGroup({
        deps,
        state: groupState,
        feature: 'giftThanks',
        instanceId: event.instanceId,
        userKey: userKeyOf(p.user, p.userId),
        build: (t) =>
          buildGiftMessage(
            {
              user: displayNameOf(p.user, p.anonymized),
              giftName: p.giftName,
              count: p.count,
              value: p.value,
              fansLevel: p.fansLevel
            },
            t
          )
      })
    }
  }

  const followThanks: AutomationHandler = {
    name: 'followThanks',
    interestedKinds: ['follow.received'],
    handle(event: LiveEvent): Promise<void> {
      if (event.kind !== 'follow.received') {
        return Promise.resolve()
      }
      const p = event.payload
      return runMessageGroup({
        deps,
        state: groupState,
        feature: 'followThanks',
        instanceId: event.instanceId,
        userKey: userKeyOf(p.user, p.userId),
        build: (t) =>
          buildFollowMessage(
            { user: displayNameOf(p.user, p.anonymized), level: p.level, fansLevel: p.fansLevel },
            t
          )
      })
    }
  }

  const shareThanks: AutomationHandler = {
    name: 'shareThanks',
    interestedKinds: ['share.received'],
    handle(event: LiveEvent): Promise<void> {
      if (event.kind !== 'share.received') {
        return Promise.resolve()
      }
      const p = event.payload
      return runMessageGroup({
        deps,
        state: groupState,
        feature: 'shareThanks',
        instanceId: event.instanceId,
        userKey: userKeyOf(p.user, p.userId),
        build: (t) =>
          buildShareMessage(
            { user: displayNameOf(p.user, p.anonymized), level: p.level, fansLevel: p.fansLevel },
            t
          )
      })
    }
  }

  return [
    welcome,
    like,
    giftThanks,
    followThanks,
    shareThanks,
    new RotationHandler(deps),
    new DialogueHandler(deps),
    createHostControlHandler(deps)
  ]
}

/**
 * 主播对实例的控制指令（用户规范 2026-11）：直播间主播发送 `/stop` → 实例置为暂停，
 * 运行日志注明「由主播暂停」。
 * - 「是否主播」按 uid 判定（平台脚本给 chat.message 附 fromAnchor，与进房 data.user 的
 *   主播 uid 比对），不按昵称/内容；指令关键字 `/stop` 为用户指定的固定命令，精确匹配
 *   （去首尾空白后全等），不做前缀/模糊匹配。
 * - 仅对「运行中」实例生效；其余状态忽略（状态流转本身会停循环释放会话）。
 */
function createHostControlHandler(deps: AutomationDeps): AutomationHandler {
  return {
    name: 'hostControl',
    interestedKinds: ['chat.message'],
    handle(event: LiveEvent): void {
      if (event.kind !== 'chat.message') {
        return
      }
      const p = event.payload
      if (!p.fromAnchor || p.content.trim() !== '/stop') {
        return
      }
      const instance = deps.instances.get(event.instanceId)
      if (!instance || instance.runStatus !== 'running') {
        return
      }
      try {
        deps.instances.setRunStatus(event.instanceId, 'paused', { pausedBy: 'host' })
        deps.logs.append(
          event.instanceId,
          '收到主播指令 /stop，实例已由主播暂停',
          'info',
          'lifecycle'
        )
      } catch (e) {
        deps.logs.append(
          event.instanceId,
          `主播指令 /stop 执行失败：${errText(e)}`,
          'warn',
          'lifecycle'
        )
      }
    }
  }
}

interface RotationState {
  /** 上次轮播发送时刻（按它计「最少间隔时间」） */
  lastSentAt: number
  /** 上次轮播以来的用户消息数（按它计「最少用户消息数」） */
  msgCount: number
  /** 模板顺序轮转序号 */
  seq: number
  timer?: ReturnType<typeof setTimeout>
}

/**
 * 轮播消息：时间/消息数条件同选时需同时满足（与配置页文案一致）。
 * 定时器只在「运行中且开播」时挂——下播/暂停即重置计时与计数。
 */
class RotationHandler implements AutomationHandler {
  readonly name = 'rotation'
  readonly interestedKinds: readonly LiveEventKind[] = [
    'chat.message',
    'live.status_changed',
    'instance.status_changed'
  ]
  private readonly states = new Map<string, RotationState>()

  constructor(private readonly deps: AutomationDeps) {}

  handle(event: LiveEvent): void {
    const { instanceId } = event
    if (event.kind === 'chat.message') {
      const state = this.stateFor(instanceId)
      if (state) {
        state.msgCount += 1
        this.evaluate(instanceId)
      }
      return
    }
    this.sync(instanceId)
  }

  private active(instanceId: string): boolean {
    const instance = this.deps.instances.get(instanceId)
    return instance?.runStatus === 'running' && instance.liveStatus === 'live'
  }

  private configOf(instanceId: string): DouyinPlatformConfig['rotation'] | undefined {
    return this.deps.runtimeConfig.getInstanceConfig(instanceId)?.rotation
  }

  private stateFor(instanceId: string): RotationState | undefined {
    if (!this.active(instanceId)) {
      return undefined
    }
    let state = this.states.get(instanceId)
    if (!state) {
      state = { lastSentAt: Date.now(), msgCount: 0, seq: 0 }
      this.states.set(instanceId, state)
    }
    return state
  }

  /** 状态变化：开播中挂定时器（按时间条件），否则清掉并重置计数 */
  private sync(instanceId: string): void {
    const cfg = this.configOf(instanceId)
    if (!cfg?.enabled || !this.active(instanceId)) {
      const state = this.states.get(instanceId)
      if (state?.timer) {
        clearTimeout(state.timer)
      }
      this.states.delete(instanceId)
      return
    }
    this.stateFor(instanceId)
    this.schedule(instanceId)
  }

  /** 按「最少间隔时间」挂下一次评估；仅消息数条件时不挂定时器（随消息触发） */
  private schedule(instanceId: string): void {
    const state = this.states.get(instanceId)
    const cfg = this.configOf(instanceId)
    if (!state || !cfg?.enabled || !cfg.byTime || !this.active(instanceId)) {
      return
    }
    if (state.timer) {
      clearTimeout(state.timer)
    }
    const delay = Math.max(1_000, state.lastSentAt + cfg.intervalSec * 1000 - Date.now() + 200)
    state.timer = setTimeout(() => {
      this.evaluate(instanceId)
      this.schedule(instanceId)
    }, delay)
    state.timer.unref?.()
  }

  /** 条件（时间 / 消息数，同选需同时满足）达成即取模板发送 */
  private evaluate(instanceId: string): void {
    const state = this.states.get(instanceId)
    const cfg = this.configOf(instanceId)
    if (!state || !cfg?.enabled || !this.active(instanceId) || cfg.templates.length === 0) {
      return
    }
    const now = Date.now()
    const timeOk = !cfg.byTime || now - state.lastSentAt >= cfg.intervalSec * 1000
    const countOk = !cfg.byMessageCount || state.msgCount >= cfg.messageCount
    if (!timeOk || !countOk) {
      return
    }
    const content = pickTemplate(cfg.templates, cfg.pickMode, state.seq)
    state.lastSentAt = now
    state.msgCount = 0
    state.seq += 1
    if (!content.trim()) {
      return
    }
    void deliver(this.deps, '轮播消息', this.name, instanceId, content)
  }
}

/**
 * 对话（AI 触发）：@ 本机的弹幕才回复；上下文按实例留存并按「最大历史消息数」
 * 裁剪后传入 AiClient（核心不裁剪，D18）。webhook 触发本版未支持（界面已标注）。
 */
class DialogueHandler implements AutomationHandler {
  readonly name = 'dialogue'
  readonly interestedKinds: readonly LiveEventKind[] = ['chat.message']
  private readonly histories = new Map<string, ChatMessage[]>()

  constructor(private readonly deps: AutomationDeps) {}

  async handle(event: LiveEvent): Promise<void> {
    if (event.kind !== 'chat.message') {
      return
    }
    const p = event.payload
    if (!p.mentionsSelf) {
      return
    }
    const { instanceId } = event
    const config = this.deps.runtimeConfig.getInstanceConfig(instanceId)
    const group = config?.dialogue
    if (!config || !group?.enabled || group.trigger !== 'ai') {
      return
    }
    if (
      !guardAiMessage({
        logs: this.deps.logs,
        instanceId,
        app: this.deps.runtimeConfig.getAppSettings(),
        config,
        feature: 'dialogue'
      })
    ) {
      return
    }
    const history = this.histories.get(instanceId) ?? []
    history.push({
      role: 'user',
      content: buildReplyMessage(
        {
          user: displayNameOf(p.user, p.anonymized),
          content: p.content,
          level: p.level,
          fansLevel: p.fansLevel
        },
        group.userPrompt
      )
    })
    let reply: string
    try {
      reply = (
        await this.deps.ai.chat(
          trimChatHistory(
            [{ role: 'system', content: group.systemPrompt }, ...history],
            group.maxHistoryMessages
          )
        )
      ).trim()
    } catch (e) {
      this.deps.logs.append(instanceId, `【对话回复】AI 生成失败：${errText(e)}`, 'warn', 'event')
      return
    }
    if (!reply) {
      return
    }
    history.push({ role: 'assistant', content: reply })
    // 与读取时裁剪同一上限，控制内存
    if (history.length > group.maxHistoryMessages) {
      history.splice(0, history.length - group.maxHistoryMessages)
    }
    this.histories.set(instanceId, history)
    await deliver(this.deps, '对话回复', this.name, instanceId, reply)
  }
}

export { createStandardHandlers }
