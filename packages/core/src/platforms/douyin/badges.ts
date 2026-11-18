/**
 * 用户等级徽章解析（DOM 徽章图 URL 与 IM 消息流 User 字节同源）。
 *
 * 已知模式有限，存在大量特殊等级徽章——未识别的徽章 URL 必须上报日志，
 * 以便后续补充匹配规则（见 hook 中的告警）。
 */

const GRADE_RE = /user_grade_level[^/]*?_(\d+)\./i
const LEAGUE_RE = /league_icon_level_(\d+)\./i
const FAN_RE = /fansclub_level[^/]*?_(\d+)\./i

/** 徽章图 URL 的弱特征（宁可多报，供补规则用） */
const BADGEISH_RE = /level|badge|fansc|grade|guard|vip/i

export interface BadgeLevels {
  /** 用户等级（user_grade_level / league_icon_level） */
  level?: number
  /** 粉丝团等级 */
  fanLevel?: number
  /** 全部疑似徽章图 URL */
  badges: string[]
}

function collectUrls(source: string): string[] {
  const raw = source.match(/https?:\/\/\S+/g) ?? []
  return [...new Set(raw.map((u) => u.replace(/[,.;:)>\]]+$/, '')))]
}

export function extractBadgeLevels(source: string): BadgeLevels {
  const badges = collectUrls(source).filter((u) => BADGEISH_RE.test(u))
  let level: number | undefined
  let fanLevel: number | undefined
  for (const url of badges) {
    const grade = GRADE_RE.exec(url) ?? LEAGUE_RE.exec(url)
    const fan = FAN_RE.exec(url)
    if (grade) {
      const n = Number.parseInt(grade[1], 10)
      if (Number.isFinite(n) && (level === undefined || n > level)) {
        level = n
      }
    }
    if (fan) {
      const n = Number.parseInt(fan[1], 10)
      if (Number.isFinite(n) && (fanLevel === undefined || n > fanLevel)) {
        fanLevel = n
      }
    }
  }
  return { level, fanLevel, badges }
}

/** 未被任何已知模式识别的徽章 URL（供补充匹配规则） */
export function unmatchedBadges(badgeLevels: BadgeLevels): string[] {
  return badgeLevels.badges.filter(
    (u) => !GRADE_RE.test(u) && !LEAGUE_RE.test(u) && !FAN_RE.test(u)
  )
}
