import { needsReview } from './evaluate.ts'
import { total } from './model.ts'
import type { BattingLine, FieldingLine, PitchingLine, Regulation, Report, Tally } from './model.ts'

const div = (n: number | null, d: number): number | null => (n === null || d === 0 ? null : n / d)

export function battingRates(b: BattingLine) {
  const avg = div(b.h, b.ab)
  const obp = div(b.h + b.bb + b.hbp, b.ab + b.bb + b.hbp + b.sf)
  const slg = div(b.tb, b.ab)
  return { avg, obp, slg, ops: obp === null || slg === null ? null : obp + slg }
}

/** base は防御率の換算回（7回制なら7、9回制なら9）。WHIP は常に1回あたり。 */
export function pitchingRates(p: PitchingLine, base: Regulation) {
  const er = total(p.er)
  return {
    era: div(er === null ? null : er * base * 3, p.outs),
    whip: div((p.h + p.bb) * 3, p.outs),
  }
}

/** 守備率 =（刺殺＋補殺）÷（刺殺＋補殺＋失策）。未確認があれば計算しない */
export function fieldingRate(f: FieldingLine): number | null {
  const [po, a, e] = [total(f.po), total(f.a), total(f.e)]
  return po === null || a === null || e === null ? null : div(po + a, po + a + e)
}

/** 数値と Tally の列を足し合わせる。team / no は先に現れた行を引き継ぐ。 */
function merge<T extends BattingLine | PitchingLine | FieldingLine>(lines: readonly T[]): T[] {
  const map = new Map<string, T>()
  for (const line of lines) {
    const key = `${line.team}|${line.no}`
    const sum = map.get(key) as Record<string, unknown> | undefined
    if (!sum) {
      map.set(key, structuredClone(line))
      continue
    }
    for (const [name, value] of Object.entries(line)) {
      if (name === 'team' || name === 'no') continue
      if (typeof value === 'number') sum[name] = (sum[name] as number) + value
      else {
        const t = sum[name] as Tally
        t.known += (value as Tally).known
        t.missing += (value as Tally).missing
      }
    }
  }
  return [...map.values()].sort((a, b) => a.team.localeCompare(b.team, 'ja') || a.no - b.no)
}

export interface TeamLine {
  team: string
  games: number
  w: number
  l: number
  t: number
  rs: number
  ra: number
}

export interface Career {
  games: number
  /** 要確認（needsReview）のため、集計から外した試合の数 */
  excluded: number
  /** games のうち、参考試合の数。チーム成績には含めない */
  reference: number
  /** games のうち、得点板だけで個人成績がない試合の数 */
  teamOnly: number
  teams: TeamLine[]
  batting: BattingLine[]
  pitching: PitchingLine[]
  fielding: FieldingLine[]
}

/** 勝敗と得失点。終わった試合だけを数え、参考試合は除く */
function teamLines(reports: readonly Report[]): TeamLine[] {
  const map = new Map<string, TeamLine>()
  for (const r of reports) {
    if (r.reference || (r.status !== 'final' && r.status !== 'called')) continue
    for (const [own, other] of [[r.away, r.home], [r.home, r.away]]) {
      const t = map.get(own.team) ?? { team: own.team, games: 0, w: 0, l: 0, t: 0, rs: 0, ra: 0 }
      map.set(own.team, t)
      t.games++
      t.rs += own.r
      t.ra += other.r
      t[own.r > other.r ? 'w' : own.r < other.r ? 'l' : 't']++
    }
  }
  return [...map.values()].sort((a, b) => a.team.localeCompare(b.team, 'ja'))
}

/** held は、画像の確認が終わっていない試合の数。呼び出し側で除いて渡す */
export function career(reports: readonly Report[], held = 0): Career {
  const valid = reports.filter((r) => !needsReview(r))
  const started = valid.filter((r) => r.status !== 'scheduled')
  return {
    games: started.length,
    excluded: reports.length - valid.length + held,
    reference: started.filter((r) => r.reference).length,
    teamOnly: started.filter((r) => !r.batting.length).length,
    teams: teamLines(valid),
    batting: merge(valid.flatMap((r) => r.batting)),
    pitching: merge(valid.flatMap((r) => r.pitching)),
    fielding: merge(valid.flatMap((r) => r.fielding)),
  }
}

/** 16アウト → 「5回 1/3」 */
export const formatInnings = (outs: number) => `${Math.floor(outs / 3)}回${outs % 3 ? ` ${outs % 3}/3` : ''}`
export const formatRate = (v: number | null) => (v === null ? '—' : v.toFixed(3).replace(/^0/, ''))
export const formatEra = (v: number | null) => (v === null ? '—' : v.toFixed(2))
