/**
 * 抖音直播 IM 消息流（`/webcast/im/fetch/`，protobuf）解码器。
 *
 * 只读解码页面自身收到的消息流，不发请求、不伪造协议。结构经真实报文实测确认：
 *
 * - 外层：repeated field1 = 消息信封 { #1 type 字符串, #2 payload 字节, #3 msgId }
 * - Common(payload#1)：{ #1 method, #2 msgId, #3 roomId, ... }
 * - User(payload#2/#5)：{ #1 uid, #2 shortId, #3 昵称, #38 displayId, #46 secUid, ... }
 *   等级/粉丝团等级嵌在徽章图片 URL 中（new_user_grade_level_vN_X.png / fansclub_level_vN_X.png）
 * - WebcastChatMessage：Common#1 + User#2 + #3 消息内容
 * - WebcastMemberMessage：Common#1 + User#2（进场，含「来了/闪亮登场」文案模板）
 * - WebcastLikeMessage：Common#1 + #2 本次点赞数 + #3 总点赞数 + User#5（含昵称）
 * - WebcastGiftMessage：Common#1 + User#2 + 礼物字段（字段号按协议家族惯例，
 *   尚无真实样本校准——调用侧以图鉴校验 giftId，校验不过回退 DOM 解析）
 * - WebcastSocialMessage：Common#1 + User#2 + Common#8.1 动作模板 key
 *   （`room_follow_msg`=关注 / `room_share_msg`=分享，实测校准）
 */

import { gunzipSync } from 'node:zlib'
import { extractBadgeLevels } from './badges'

export interface ImUser {
  id: string
  nickname: string
  displayId?: string
  /** 匿名脱敏 id（#73）：匿名房实测每人唯一且跨消息稳定，作匿名房身份代理键 */
  maskedId?: string
  /** 真实 secUid（#46；匿名房不下发） */
  secUid?: string
  /** 跨房间用户（连线「对方直播间」来的消息；徽章标记判定，见 CROSS_ROOM_BADGE_NAME） */
  crossRoom?: boolean
  /** 用户等级（徽章 URL 解析的精确值） */
  level?: number
  /** 等级段（等级被隐藏时的区间艺术图，如 [45, 49]） */
  levelRange?: [number, number]
  /** 粉丝团等级 */
  fanLevel?: number
  /** 全部疑似徽章图 URL（未识别的由 hook 告警，供补充匹配规则） */
  badges: string[]
}

export type ImEvent =
  | {
      type: 'chat'
      msgId: string
      user: ImUser
      content: string
      mentions?: ImUser[]
      /** 消息时间（Unix 毫秒；协议未带时缺省） */
      sentAt?: number
    }
  | { type: 'enter'; msgId: string; user: ImUser; sentAt?: number }
  | { type: 'like'; msgId: string; user: ImUser; count: number; total?: number; sentAt?: number }
  | {
      type: 'gift'
      msgId: string
      user: ImUser
      giftId?: number
      /** 消息自带礼物名（图鉴未命中时的兜底展示名） */
      giftName?: string
      count: number
      sentAt?: number
    }
  /** 房间广播文本（欢迎/结束等通知） */
  | { type: 'roomNotice'; msgId: string; text: string }
  /**
   * 社交动作（WebcastSocialMessage）：关注/分享等。判定用消息内模板 key（结构标记，
   * 不按消息内容）：`room_follow_msg`=关注、`room_share_msg`=分享。
   */
  | {
      type: 'social'
      msgId: string
      user: ImUser
      action: 'follow' | 'share'
      sentAt?: number
    }

// ===== protobuf 线格式基础 =====

interface Field {
  field: number
  wire: number
  value: bigint | Buffer | number
}

function readVarint(buf: Buffer, pos: number): [bigint, number] {
  let val = 0n
  let shift = 0n
  while (pos < buf.length) {
    const byte = buf[pos++]
    val |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) {
      break
    }
    shift += 7n
  }
  return [val, pos]
}

function readFields(buf: Buffer): Field[] {
  const fields: Field[] = []
  let pos = 0
  while (pos < buf.length) {
    let tag: bigint
    ;[tag, pos] = readVarint(buf, pos)
    const field = Number(tag >> 3n)
    const wire = Number(tag & 7n)
    if (field === 0) {
      break
    }
    if (wire === 0) {
      let v: bigint
      ;[v, pos] = readVarint(buf, pos)
      fields.push({ field, wire, value: v })
    } else if (wire === 2) {
      let len: bigint
      ;[len, pos] = readVarint(buf, pos)
      const end = pos + Number(len)
      if (end > buf.length) {
        break
      }
      fields.push({ field, wire, value: buf.subarray(pos, end) })
      pos = end
    } else if (wire === 5) {
      if (pos + 4 > buf.length) {
        break
      }
      fields.push({ field, wire, value: buf.readUInt32LE(pos) })
      pos += 4
    } else if (wire === 1) {
      if (pos + 8 > buf.length) {
        break
      }
      fields.push({ field, wire, value: buf.readBigUInt64LE(pos) })
      pos += 8
    } else {
      break
    }
  }
  return fields
}

function bytesOf(field: Field | undefined): Buffer | undefined {
  return field && Buffer.isBuffer(field.value) ? field.value : undefined
}

function valueOf(field: Field | undefined): number | undefined {
  return field && typeof field.value === 'bigint' ? Number(field.value) : undefined
}

function stringOf(field: Field | undefined): string | undefined {
  const b = bytesOf(field)
  return b ? b.toString('utf8') : undefined
}

// ===== User =====

/**
 * 「对方直播间用户勋章」名称文本：挂在徽章结构 `#8.#4`（跨房间/连线用户标记）。
 * 判定用该结构字段取值（与 `room_follow_msg` 模板 key 同类），不按 intercom 图片 URL 判断。
 */
const CROSS_ROOM_BADGE_NAME = '对方直播间用户勋章'

/** 在徽章结构（User 的 #21/#57/#61/#78 等，最多下探 3 层）里找指定名称的徽章 */
function hasNamedBadge(buf: Buffer, name: string, depth = 0): boolean {
  if (depth > 3) {
    return false
  }
  let fields: Field[]
  try {
    fields = readFields(buf)
  } catch {
    return false
  }
  const nested = bytesOf(fields.find((f) => f.field === 8))
  if (nested) {
    try {
      if (stringOf(readFields(nested).find((f) => f.field === 4)) === name) {
        return true
      }
    } catch {
      // 内层损坏继续外层扫描
    }
  }
  for (const f of fields) {
    const b = bytesOf(f)
    if (b && b.length > 0 && hasNamedBadge(b, name, depth + 1)) {
      return true
    }
  }
  return false
}

export function decodeUser(bytes: Buffer): ImUser | null {
  try {
    const fields = readFields(bytes)
    const idField = fields.find((f) => f.field === 1)
    const nickname = stringOf(fields.find((f) => f.field === 3))
    if (!idField || !nickname) {
      return null
    }
    const id = typeof idField.value === 'bigint' ? idField.value.toString() : String(idField.value)
    const levels = extractBadgeLevels(bytes.toString('latin1'))
    return {
      id,
      nickname,
      displayId: stringOf(fields.find((f) => f.field === 38)),
      maskedId: stringOf(fields.find((f) => f.field === 73)),
      secUid: stringOf(fields.find((f) => f.field === 46)),
      ...(hasNamedBadge(bytes, CROSS_ROOM_BADGE_NAME) ? { crossRoom: true } : {}),
      ...levels
    }
  } catch {
    return null
  }
}

function decodeCommon(payload: Buffer): { msgId: string; sentAt?: number } {
  const outer = readFields(payload)
  const common = bytesOf(outer.find((f) => f.field === 1))
  const commonFields = common ? readFields(common) : []
  const msgIdField = commonFields.find((f) => f.field === 2)
  const msgId = msgIdField ? String(msgIdField.value) : ''
  // 消息时间：Common#4 毫秒 / 顶层 #15 秒（同一时刻的两种表示，按取值形态归一）。
  // 区分进房历史批与实时消息依赖它（自动化不应把历史批当新事件处理）
  const sentAt =
    normalizeSentAt(valueOf(commonFields.find((f) => f.field === 4))) ??
    normalizeSentAt(valueOf(outer.find((f) => f.field === 15)))
  return { msgId, ...(sentAt !== undefined ? { sentAt } : {}) }
}

/** 时间归一到 Unix 毫秒：13 位为毫秒、10 位为秒；2020 年前的取值视为无效 */
function normalizeSentAt(value: number | undefined): number | undefined {
  if (!value || !Number.isFinite(value)) {
    return undefined
  }
  const ms = value > 1e12 ? value : value * 1000
  return ms > 1.5778368e12 ? ms : undefined
}

// ===== 各消息类型 =====

/**
 * 提取 @ 提及用户（2026-11 实测）：`chat_rtf_content`（payload #41）富文本的
 * 用户提及段内嵌**被 @ 用户的完整 User 结构**（#1 数字 uid + #3 昵称，另有
 * #2 短号 / #38 displayId / #46 secUid）。严格判定（#1 为数字 varint）排除样式块误报。
 */
function extractMentionedUsers(fields: Field[]): ImUser[] {
  const rtf = bytesOf(fields.find((f) => f.field === 41))
  if (!rtf) {
    return []
  }
  const found = new Map<string, ImUser>()
  collectUserStructs(rtf, found, 0)
  return [...found.values()]
}

function collectUserStructs(buf: Buffer, out: Map<string, ImUser>, depth: number): void {
  if (depth > 5) {
    return
  }
  let fields: Field[]
  try {
    fields = readFields(buf)
  } catch {
    return
  }
  const idField = fields.find((f) => f.field === 1)
  const nickField = fields.find((f) => f.field === 3)
  if (
    idField?.wire === 0 &&
    nickField &&
    Buffer.isBuffer(nickField.value) &&
    nickField.value.length > 0 &&
    nickField.value.length <= 64
  ) {
    const user = decodeUser(buf)
    if (user && /^[\x20-\x7e一-鿿]+$/.test(user.nickname)) {
      out.set(user.id, user)
      return
    }
  }
  for (const f of fields) {
    const bytes = bytesOf(f)
    if (bytes) {
      collectUserStructs(bytes, out, depth + 1)
    }
  }
}

function decodeChat(payload: Buffer): ImEvent | null {
  const fields = readFields(payload)
  const user = decodeUser(bytesOf(fields.find((f) => f.field === 2)) ?? Buffer.alloc(0))
  const content = stringOf(fields.find((f) => f.field === 3))
  if (!user || !content) {
    return null
  }
  const mentions = extractMentionedUsers(fields)
  return {
    type: 'chat',
    ...decodeCommon(payload),
    user,
    content,
    ...(mentions.length ? { mentions } : {})
  }
}

function decodeMember(payload: Buffer): ImEvent | null {
  const fields = readFields(payload)
  const user = decodeUser(bytesOf(fields.find((f) => f.field === 2)) ?? Buffer.alloc(0))
  if (!user) {
    return null
  }
  return { type: 'enter', ...decodeCommon(payload), user }
}

function decodeLike(payload: Buffer): ImEvent | null {
  const fields = readFields(payload)
  const user = decodeUser(bytesOf(fields.find((f) => f.field === 5)) ?? Buffer.alloc(0))
  const count = valueOf(fields.find((f) => f.field === 2)) ?? 1
  const total = valueOf(fields.find((f) => f.field === 3))
  if (!user) {
    return null
  }
  return {
    type: 'like',
    ...decodeCommon(payload),
    user,
    count: count > 0 ? count : 1,
    ...(total !== undefined ? { total } : {})
  }
}

/** 诊断用字段摘要（礼物消息结构比对/解码失败时输出，供字段号校准）；绝不抛错 */
function describeFields(buf: Buffer, depth = 0): string {
  try {
    const parts: string[] = []
    for (const f of readFields(buf).slice(0, 18)) {
      let v: string
      if (Buffer.isBuffer(f.value)) {
        const preview = f.value.subarray(0, 32).toString('utf8')
        const printable = f.value.length <= 48 && /^[\x20-\x7e一-鿿]+$/.test(preview)
        v = `bytes(${f.value.length})${printable ? `="${preview}"` : ''}${depth < 2 ? ' ' + describeFields(f.value, depth + 1) : ''}`
      } else {
        v = String(f.value)
      }
      parts.push(`#${f.field}w${f.wire}=${v}`)
    }
    return parts.join(' ')
  } catch {
    return '<unparseable>'
  }
}

/** 日志安全文本：控制字符（protobuf 标签字节）会截断日志行，替换掉 */
function safeLogText(s: string): string {
  let out = ''
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0
    out += code < 0x20 || code === 0x7f ? '·' : ch
  }
  return out
}

/** 标注 bytes 字段中能解出用户结构的（发现 @ 消息是否携带被 @ 用户的 ID） */
function describeEmbeddedUsers(fields: Field[]): string {
  const parts: string[] = []
  for (const f of fields) {
    const bytes = bytesOf(f)
    if (!bytes) {
      continue
    }
    const user = decodeUser(bytes)
    if (user) {
      parts.push(`#${f.field}=uid:${safeLogText(user.id)}/nick:${safeLogText(user.nickname)}`)
    }
  }
  return parts.join(' ') || '无'
}

/** 已输出过的 chat 异常字段形状（形状样本限流，@ 消息不限） */
const loggedChatShapes = new Map<string, number>()

/**
 * 聊天消息结构证据（对话解析前置调研，2026-11）：
 * - **@ 消息**（含 @/＠）：完整输出字段摘要 + 内嵌用户标注 + 原始 HEX——
 *   用于判断 @ 匹配能否做到 ID 级（若存在被 @ 用户的结构/ID 字段，此处直接可见）
 * - **形状异常**（含 #1/#2/#3 之外字段）的普通消息：每种形状限量输出摘要，作为比对基线
 * - 基线形状（仅 #1 Common/#2 User/#3 文本）不输出
 */
function logChatStructure(payload: Buffer, event: ImEvent & { type: 'chat' }): void {
  const hasAt = /[@＠]/.test(event.content)
  const fields = readFields(payload)
  const shape = fields
    .map((f) => f.field)
    .sort((a, b) => a - b)
    .join(',')
  if (hasAt) {
    console.warn(
      `[douyin] chat结构(@) uid=${event.user.id} user=${event.user.nickname} content=${JSON.stringify(event.content)}` +
        ` 字段=${describeFields(payload)} 内嵌用户=${describeEmbeddedUsers(fields)} HEX=${payload.toString('hex')}`
    )
    return
  }
  if (fields.every((f) => f.field <= 3)) {
    return
  }
  const count = loggedChatShapes.get(shape) ?? 0
  if (count < 3) {
    loggedChatShapes.set(shape, count + 1)
    console.warn(
      `[douyin] chat结构(形状) shape=#${shape} uid=${event.user.id} user=${event.user.nickname}` +
        ` 字段=${describeFields(payload)} 内嵌用户=${describeEmbeddedUsers(fields)}`
    )
  }
}

/** 从疑似礼物结构中挑一个「像礼物名」的字符串（非 URL、不含控制字符、长度合理） */
function pickGiftName(candidates: Array<string | undefined>): string | undefined {
  for (const s of candidates) {
    const t = s?.trim()
    if (!t || t.length > 24 || /^https?:/i.test(t)) {
      continue
    }
    let hasControl = false
    for (let i = 0; i < t.length; i++) {
      if (t.charCodeAt(i) < 32) {
        hasControl = true
        break
      }
    }
    if (!hasControl) {
      return t
    }
  }
  return undefined
}

/**
 * 礼物解码（真实样本已校准，2026-11 小心心 实测）：
 * - giftId = payload #2（varint；对照图鉴 463=小心心/1钻 确认）
 * - User 在 payload #7（uid#1/短号#2/昵称#3/徽章#9/…；#2 不是用户）
 * - 数量取 #4/#5/#6 兜底（×1 样本三者同为 1，combo 多份时取首个非零）
 * 调用侧用礼物图鉴按 giftId 取准确名称/价值；未命中时用消息自带名称兜底（不猜价值）。
 */
function decodeGift(payload: Buffer): ImEvent | null {
  const fields = readFields(payload)
  // 用户：优先 #7，其余字节字段里找「能解出昵称」的用户消息兜底
  let user = decodeUser(bytesOf(fields.find((f) => f.field === 7)) ?? Buffer.alloc(0))
  if (!user) {
    for (const f of fields) {
      const bytes = bytesOf(f)
      if (bytes) {
        const candidate = decodeUser(bytes)
        if (candidate) {
          user = candidate
          break
        }
      }
    }
  }
  if (!user) {
    console.warn('[douyin] 礼物消息缺少用户字段，无法解码 payload: ' + describeFields(payload))
    return null
  }
  const giftId =
    valueOf(fields.find((f) => f.field === 2)) ?? valueOf(fields.find((f) => f.field === 3))
  const count =
    valueOf(fields.find((f) => f.field === 4)) ||
    valueOf(fields.find((f) => f.field === 5)) ||
    valueOf(fields.find((f) => f.field === 6)) ||
    1
  // 消息自带礼物名兜底（图鉴未命中时用）：跳过用户消息内部，找尾部礼物区域的短文本
  const struct = bytesOf(fields.find((f) => f.field === 3))
  let giftName = struct ? pickGiftName(readFields(struct).map((f) => stringOf(f))) : undefined
  giftName =
    giftName ??
    pickGiftName(fields.filter((f) => f.field !== 7 && f.field !== 1).map((f) => stringOf(f)))
  return {
    type: 'gift',
    ...decodeCommon(payload),
    user,
    ...(giftId !== undefined ? { giftId } : {}),
    ...(giftName !== undefined ? { giftName } : {}),
    count
  }
}

// ===== 批量入口 =====

/** 房间广播文本（WebcastRoomMessage）：#2 为通知文本（如欢迎语/结束通知） */
function decodeRoomNotice(payload: Buffer): ImEvent | null {
  const fields = readFields(payload)
  const text = stringOf(fields.find((f) => f.field === 2))?.trim()
  if (!text) {
    return null
  }
  return { type: 'roomNotice', msgId: decodeCommon(payload).msgId, text }
}

/**
 * 社交动作（WebcastSocialMessage，真实样本已校准，2026-11 关注/分享实测）：
 * - User 在 payload #2（与聊天消息同构）
 * - 动作判据 = Common#8 的模板 key 字段（#1）：`room_follow_msg`=关注、`room_share_msg`=分享
 *   （结构标记，不按消息正文/模板文案匹配）；未识别的 key 不产出事件（取证日志照常留基线）
 */
function decodeSocial(payload: Buffer): ImEvent | null {
  const fields = readFields(payload)
  const user = decodeUser(bytesOf(fields.find((f) => f.field === 2)) ?? Buffer.alloc(0))
  if (!user) {
    return null
  }
  const common = bytesOf(fields.find((f) => f.field === 1))
  const social = common ? bytesOf(readFields(common).find((f) => f.field === 8)) : undefined
  const key = social ? stringOf(readFields(social).find((f) => f.field === 1)) : undefined
  const action = key === 'room_follow_msg' ? 'follow' : key === 'room_share_msg' ? 'share' : null
  if (!action) {
    return null
  }
  return { type: 'social', ...decodeCommon(payload), user, action }
}

const DECODERS: Record<string, (payload: Buffer) => ImEvent | null> = {
  WebcastChatMessage: decodeChat,
  WebcastMemberMessage: decodeMember,
  WebcastLikeMessage: decodeLike,
  WebcastGiftMessage: decodeGift,
  WebcastRoomMessage: decodeRoomNotice,
  WebcastSocialMessage: decodeSocial
}

/** 各消息类型的取证计数：type → 已见条数 */
const typeSamples = new Map<string, number>()

/**
 * 消息结构取证（2026-11，感谢关注/感谢分享/主播消息控制等后续功能开发用）：
 * 每种类型前 3 条输出完整字段摘要 + HEX 作结构基线，供离线判别**类型级/字段级结构标记**
 * （不按消息内容做匹配）；关注/分享可能寄生在房间广播/进场等已解码类型里，
 * 故已解码类型同样留基线。未解码类型另按每 50 条输出计数。
 */
function logTypeSample(type: string, payload: Buffer, known: boolean): void {
  const seen = (typeSamples.get(type) ?? 0) + 1
  typeSamples.set(type, seen)
  if (seen <= 3) {
    console.warn(
      `[douyin] 消息结构取证(#${seen}) type=${type} 字段=${describeFields(payload)} HEX=${payload.toString('hex')}`
    )
    return
  }
  if (!known && seen % 50 === 0) {
    console.log(`[douyin] 未处理消息累计 type=${type} count=${seen}`)
  }
}

/** 解析一次 im/fetch 响应中的全部消息；单条失败跳过，不影响其他消息 */
export function parseImBatch(buf: Buffer): ImEvent[] {
  const events: ImEvent[] = []
  let outer: Field[]
  try {
    outer = readFields(buf)
  } catch {
    return events
  }
  for (const envelope of outer) {
    if (envelope.field !== 1 || !Buffer.isBuffer(envelope.value)) {
      continue
    }
    try {
      const envFields = readFields(envelope.value)
      const type = stringOf(envFields.find((f) => f.field === 1))
      const payload = bytesOf(envFields.find((f) => f.field === 2))
      const decoder = type ? DECODERS[type] : undefined
      if (type && payload) {
        logTypeSample(type, payload, decoder !== undefined)
      }
      if (!decoder || !payload) {
        continue
      }
      const event = decoder(payload)
      if (event?.type === 'roomNotice') {
        if (event.text) {
          events.push(event)
        }
      } else if (event && event.user.nickname) {
        events.push(event)
      }
      if (type === 'WebcastChatMessage' && event?.type === 'chat') {
        // 对话解析前置调研：@ 消息/形状异常消息留结构证据（见 logChatStructure）
        logChatStructure(payload, event)
      }
      if (type === 'WebcastGiftMessage') {
        // 每条礼物消息都留结构日志（成对到达，供比对判别属性/字段号校准）；
        // 附原始 hex 以便离线完整解析
        console.warn(
          `[douyin] 礼物消息结构: ${describeFields(payload)} HEX=${payload.toString('hex')}`
        )
        if (!event || event.type === 'roomNotice' || !event.user.nickname) {
          console.warn('[douyin] WebcastGiftMessage 未产出事件')
        }
      }
    } catch {
      // 单条损坏不影响整批
    }
  }
  return events
}

/**
 * 解析 WebSocket 推送帧（`webcast/im/push/v2`）：
 * PushFrame{ #8 payload }，payload 为 gzip 压缩的 Messages 批量（与 im/fetch 同结构）。
 * 实时消息主要走 WS，im/fetch 只在进房时返回历史批。
 */
export function parseWsPushFrame(buf: Buffer): ImEvent[] {
  let payload: Buffer | undefined
  try {
    payload = bytesOf(readFields(buf).find((f) => f.field === 8))
  } catch {
    return []
  }
  if (!payload || payload.length === 0) {
    return []
  }
  let inner = payload
  if (inner[0] === 0x1f && inner[1] === 0x8b) {
    try {
      inner = gunzipSync(inner)
    } catch {
      return []
    }
  }
  return parseImBatch(inner)
}
