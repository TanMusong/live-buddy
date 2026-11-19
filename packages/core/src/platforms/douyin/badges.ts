/**
 * 用户等级徽章解析（DOM 徽章图 URL 与 IM 消息流 User 字节同源）。
 *
 * 已知模式有限，存在大量特殊等级徽章——未识别的徽章 URL 必须上报日志，
 * 以便后续补充匹配规则（见 hook 中的告警）。
 *
 * 等级徽章三种形态（实测）：
 * - `user_grade_level…_N.png` / `league_icon_level_N.png`：精确等级 N
 * - `aweme_pay_grade_2x_X_Y.png`：**等级段艺术图**（X-Y 为段位区间，确切等级不落消息）——
 *   隐藏精确等级的高等级用户常见；文件名即数据，可区分等级段
 * - `hide_paygrade_badge_v2.png`：等级徽章完全隐藏的占位图（只说明"有等级、已隐藏"，无数字）
 */

const GRADE_RE = /user_grade_level[^/]*?_(\d+)\./i
const LEAGUE_RE = /league_icon_level_(\d+)\./i
const FAN_RE = /fansclub_level[^/]*?_(\d+)\./i
/** 等级段艺术图：文件名带段位区间 X-Y */
const PAY_GRADE_RANGE_RE = /aweme_pay_grade[^/]*?_(\d+)_(\d+)\./i

/** 徽章图 URL 的弱特征（宁可多报，供补规则用） */
const BADGEISH_RE = /level|badge|fansc|grade|guard|vip/i

export interface BadgeLevels {
  /** 用户等级（user_grade_level / league_icon_level 的精确值） */
  level?: number
  /** 等级段（aweme_pay_grade_2x_X_Y，精确等级被隐藏时的区间） */
  levelRange?: [number, number]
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
  let levelRange: [number, number] | undefined
  let fanLevel: number | undefined
  for (const url of badges) {
    const grade = GRADE_RE.exec(url) ?? LEAGUE_RE.exec(url)
    const fan = FAN_RE.exec(url)
    const range = PAY_GRADE_RANGE_RE.exec(url)
    if (grade) {
      const n = Number.parseInt(grade[1], 10)
      if (Number.isFinite(n) && (level === undefined || n > level)) {
        level = n
      }
    }
    if (range) {
      const min = Number.parseInt(range[1], 10)
      const max = Number.parseInt(range[2], 10)
      if (Number.isFinite(min) && Number.isFinite(max) && min <= max) {
        levelRange = [min, max]
      }
    }
    if (fan) {
      const n = Number.parseInt(fan[1], 10)
      if (Number.isFinite(n) && (fanLevel === undefined || n > fanLevel)) {
        fanLevel = n
      }
    }
  }
  return { level, levelRange, fanLevel, badges }
}

/** 未被任何已知模式识别的徽章 URL（供补充匹配规则） */
export function unmatchedBadges(badgeLevels: BadgeLevels): string[] {
  return badgeLevels.badges.filter(
    (u) =>
      !GRADE_RE.test(u) &&
      !LEAGUE_RE.test(u) &&
      !FAN_RE.test(u) &&
      !PAY_GRADE_RANGE_RE.test(u) &&
      !/hide_paygrade/i.test(u)
  )
}
