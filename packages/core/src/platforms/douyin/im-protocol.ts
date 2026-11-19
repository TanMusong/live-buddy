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
 */

import { gunzipSync } from 'node:zlib'
import { extractBadgeLevels } from './badges'

export interface ImUser {
  id: string
  nickname: string
  displayId?: string
  /** 用户等级（徽章 URL 解析） */
  level?: number
  /** 粉丝团等级 */
  fanLevel?: number
  /** 全部疑似徽章图 URL（未识别的由 hook 告警，供补充匹配规则） */
  badges: string[]
}

export type ImEvent =
  | { type: 'chat'; msgId: string; user: ImUser; content: string }
  | { type: 'enter'; msgId: string; user: ImUser }
  | { type: 'like'; msgId: string; user: ImUser; count: number; total?: number }
  | {
      type: 'gift'
      msgId: string
      user: ImUser
      giftId?: number
      count: number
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
      fields.push({ field, wire, value: buf.readUInt32LE(pos) })
      pos += 4
    } else if (wire === 1) {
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
      ...levels
    }
  } catch {
    return null
  }
}

function decodeCommon(payload: Buffer): { msgId: string } {
  const common = bytesOf(readFields(payload).find((f) => f.field === 1))
  const msgIdField = common ? readFields(common).find((f) => f.field === 2) : undefined
  const msgId = msgIdField ? String(msgIdField.value) : ''
  return { msgId }
}

// ===== 各消息类型 =====

function decodeChat(payload: Buffer): ImEvent | null {
  const fields = readFields(payload)
  const user = decodeUser(bytesOf(fields.find((f) => f.field === 2)) ?? Buffer.alloc(0))
  const content = stringOf(fields.find((f) => f.field === 3))
  if (!user || !content) {
    return null
  }
  return { type: 'chat', msgId: decodeCommon(payload).msgId, user, content }
}

function decodeMember(payload: Buffer): ImEvent | null {
  const fields = readFields(payload)
  const user = decodeUser(bytesOf(fields.find((f) => f.field === 2)) ?? Buffer.alloc(0))
  if (!user) {
    return null
  }
  return { type: 'enter', msgId: decodeCommon(payload).msgId, user }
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
    msgId: decodeCommon(payload).msgId,
    user,
    count: count > 0 ? count : 1,
    ...(total !== undefined ? { total } : {})
  }
}

/**
 * 礼物解码（字段号按协议家族惯例，待真实礼物样本校准）：
 * User#2；giftId#3；combo/重复计数常见于 #5~#7——此处取 #5（缺省 1）。
 * 调用侧必须用礼物图鉴校验 giftId，校验失败时回退 DOM 解析。
 */
function decodeGift(payload: Buffer): ImEvent | null {
  const fields = readFields(payload)
  const user = decodeUser(bytesOf(fields.find((f) => f.field === 2)) ?? Buffer.alloc(0))
  if (!user) {
    return null
  }
  const giftId = valueOf(fields.find((f) => f.field === 3))
  const count =
    valueOf(fields.find((f) => f.field === 5)) || valueOf(fields.find((f) => f.field === 7)) || 1
  return {
    type: 'gift',
    msgId: decodeCommon(payload).msgId,
    user,
    ...(giftId !== undefined ? { giftId } : {}),
    count
  }
}

// ===== 批量入口 =====

const DECODERS: Record<string, (payload: Buffer) => ImEvent | null> = {
  WebcastChatMessage: decodeChat,
  WebcastMemberMessage: decodeMember,
  WebcastLikeMessage: decodeLike,
  WebcastGiftMessage: decodeGift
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
      if (!decoder || !payload) {
        continue
      }
      const event = decoder(payload)
      if (event && event.user.nickname) {
        events.push(event)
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
