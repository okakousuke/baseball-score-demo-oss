import { MAX_DETAIL, readDetail } from './detail.ts'
import { RESULTS, TEAMS } from './model.ts'
import type { GameMeta, Half, Issue, LineScore, LineupEntry, Play } from './model.ts'

export const MAX_PLAYS = 500
export const MAX_NOTE = 100

/** 列の定義。CSV・手入力・APIのすべてがこの表で検証される。 */
export const FIELDS = {
  inning: { label: '回', min: 1, max: 30, nullable: false },
  half: { label: '表裏', nullable: false },
  batter: { label: '打者番号', min: 1, max: 999, nullable: false },
  pitcher: { label: '投手番号', min: 1, max: 999, nullable: false },
  result: { label: '結果', nullable: false },
  outs: { label: 'アウト数', min: 0, max: 3, nullable: false },
  runs: { label: '得点', min: 0, max: 4, nullable: false },
  rbi: { label: '打点', min: 0, max: 4, nullable: true },
  er: { label: '自責点', min: 0, max: 4, nullable: true },
  prevRuns: { label: '前任投手の失点', min: 0, max: 3, nullable: false },
  prevEr: { label: '前任投手の自責点', min: 0, max: 3, nullable: true },
  errors: { label: '失策数', min: 0, max: 3, nullable: false },
  pitches: { label: '投球数', min: 0, max: 99, nullable: true },
  note: { label: '理由', nullable: true },
  detail: { label: '走塁・守備', nullable: true },
} as const satisfies Record<keyof Play, { label: string; min?: number; max?: number; nullable: boolean }>

export type Field = keyof typeof FIELDS
export const FIELD_NAMES = Object.keys(FIELDS) as Field[]

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export function checkMeta(input: unknown): { meta: GameMeta | null; issues: Issue[] } {
  const issues: Issue[] = []
  const bad = (field: string, message: string) => issues.push({ index: null, field, message })
  if (!isObject(input)) return { meta: null, issues: [{ index: null, field: null, message: '試合情報がありません' }] }

  const { date, away, home, regulation, called } = input
  const parsed = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date + 'T00:00:00Z') : null
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    bad('date', '試合日は実在する日付を YYYY-MM-DD で入力してください')
  }
  const known = (t: unknown) => (TEAMS as readonly unknown[]).includes(t)
  if (!known(away)) bad('away', '先攻は用意された架空チームから選んでください')
  if (!known(home)) bad('home', '後攻は用意された架空チームから選んでください')
  if (known(away) && away === home) bad('home', '先攻と後攻に同じチームは選べません')
  if (regulation !== 7 && regulation !== 9) bad('regulation', '規定回は 7 または 9 です')
  if (typeof called !== 'boolean') bad('called', '打ち切りの指定が不正です')
  const { reference, line, lineup } = input
  if (reference !== undefined && typeof reference !== 'boolean') bad('reference', '参考試合の指定が不正です')
  if (line !== undefined && !isLine(line)) bad('line', '得点板の形式が不正です')
  if (lineup !== undefined && !isLineup(lineup)) bad('lineup', '出場選手の形式が不正です')
  if (issues.length) return { meta: null, issues }
  const meta = { date, away, home, regulation, called } as GameMeta
  if (reference) meta.reference = true
  if (line !== undefined) meta.line = line as LineScore
  if (lineup !== undefined) meta.lineup = lineup as Record<Half, LineupEntry[]>
  return { meta, issues }
}

const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max
const only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every((k) => keys.includes(k))
const isLine = (v: unknown) => isObject(v) && only(v, ['away', 'home']) && [v.away, v.home].every((s) =>
  isObject(s) && only(s, ['innings', 'h', 'e']) && Array.isArray(s.innings) && s.innings.length >= 1 && s.innings.length <= 30
  && s.innings.every((n: unknown) => n === null || int(n, 0, 99)) && [s.h, s.e].every((n) => n === null || int(n, 0, 99)))
const isLineup = (v: unknown) => isObject(v) && only(v, ['top', 'bottom']) && [v.top, v.bottom].every((list) =>
  Array.isArray(list) && list.length <= 60 && list.every((p: unknown) => isObject(p) && only(p, ['slot', 'no', 'how', 'inning', 'pos']) && int(p.slot, 0, 9) && int(p.no, 1, 999)
    && ['start', 'PH', 'PR', 'D'].includes(p.how as string) && int(p.inning, 1, 30) && (p.pos === null || int(p.pos, 1, 9))))

const noteValue = (v: unknown) => (typeof v === 'string' ? v.trim() || null : (v ?? null))

/** 値の型・範囲だけを確認する。試合の流れとの整合は evaluate が見る。 */
export function checkPlays(input: unknown): { plays: Play[]; issues: Issue[] } {
  if (!Array.isArray(input)) return { plays: [], issues: [{ index: null, field: null, message: '打席記録が配列ではありません' }] }
  if (input.length > MAX_PLAYS) {
    return { plays: [], issues: [{ index: null, field: null, message: `打席記録は${MAX_PLAYS}行までです（${input.length}行）` }] }
  }
  const issues: Issue[] = []
  const plays = input.map((row: unknown, index) => {
    const out: Record<string, unknown> = {}
    if (!isObject(row)) {
      issues.push({ index, field: null, message: '行の形式が不正です' })
      return out
    }
    for (const key of Object.keys(row)) {
      if (!Object.hasOwn(FIELDS, key)) issues.push({ index, field: key, message: `不明な項目「${key}」です` })
    }
    for (const name of FIELD_NAMES) {
      const spec = FIELDS[name]
      // 理由と走塁・守備の列は後から加わったため、ない場合は空欄とみなす
      const value = name === 'note' || name === 'detail' ? noteValue(row[name]) : row[name]
      const bad = (message: string) => issues.push({ index, field: name, message: `${spec.label}${message}` })
      if (name !== 'detail' || value !== null) out[name] = value
      if (value === undefined || (value === null && !spec.nullable)) bad('は必須です')
      else if (value === null) continue
      else if (name === 'half') {
        if (value !== 'top' && value !== 'bottom') bad('は top（表）か bottom（裏）です')
      } else if (name === 'result') {
        if (typeof value !== 'string' || !Object.hasOwn(RESULTS, value)) bad(`コード「${String(value)}」は使えません`)
      } else if (name === 'note') {
        if (typeof value !== 'string' || value.length > MAX_NOTE || /\p{Cc}/u.test(value)) bad(`は改行なしの${MAX_NOTE}文字以内です`)
        // 書き出したCSVを表計算ソフトで開いたときに、数式として動かさない
        else if (/^[=+\-@]/.test(value)) bad('の先頭に = + - @ は使えません')
      } else if (name === 'detail') {
        if (typeof value !== 'string' || value.length > MAX_DETAIL || !readDetail(value)) bad('は「得11 死12 刺63」のように、記号と背番号を空白で区切って書きます')
      } else if ('min' in spec && (!Number.isInteger(value) || (value as number) < spec.min || (value as number) > spec.max)) {
        bad(`は${spec.min}〜${spec.max}の整数です`)
      }
    }
    return out
  })
  return { plays: issues.length ? [] : (plays as unknown as Play[]), issues }
}
