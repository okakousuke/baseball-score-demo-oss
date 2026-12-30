import { readDetail } from './detail.ts'
import type { Detail } from './detail.ts'
import { FIELDS } from './validate.ts'
import type { Field } from './validate.ts'
import type { BattingLine, FieldingLine, GameMeta, Inherited, LineSide, PitchingLine, Play, Report, Result, Side, State, Tally } from './model.ts'

const BASES: Partial<Record<Result, number>> = { '1B': 1, '2B': 2, '3B': 3, HR: 4 }
const NEEDS_RUNNER: readonly Result[] = ['DP', 'FC', 'SH', 'SF', 'RO']
const NOT_AT_BAT: readonly Result[] = ['BB', 'HBP', 'CI', 'SH', 'SF', 'RO']

const tally = (): Tally => ({ known: 0, missing: 0 })
const add = (t: Tally, v: number | null) => {
  if (v === null) t.missing++
  else t.known += v
}

export const newBatting = (team: string, no: number): BattingLine => ({
  team, no, games: 1, pa: 0, ab: 0, h: 0, d2: 0, d3: 0, hr: 0, tb: 0,
  bb: 0, hbp: 0, ci: 0, sh: 0, sf: 0, so: 0, gdp: 0, rbi: tally(),
  r: tally(), sb: tally(), cs: tally(),
})
export const newPitching = (team: string, no: number): PitchingLine => ({
  team, no, games: 1, outs: 0, bf: 0, h: 0, hr: 0, bb: 0, hbp: 0, so: 0,
  runs: 0, er: tally(), pitches: tally(),
})

export const newFielding = (team: string, no: number): FieldingLine => ({ team, no, games: 1, po: tally(), a: tally(), e: tally() })

class Conflict extends Error {
  field: Field
  constructor(field: Field, message: string) {
    super(message)
    this.field = field
  }
}

/** 走者を残して投手が代わると、その人数ぶんの失点が前任投手に付く。2人以上の前任投手は扱わない。 */
export function inheritedFor(s: State, pitcher: number | null): Inherited | null | 'unsupported' {
  if (s.pitcher === null || pitcher === null || s.pitcher === pitcher) return s.inherited
  if (s.runners === 0) return null
  return s.inherited ? 'unsupported' : { pitcher: s.pitcher, min: s.runners, max: s.runners }
}

/**
 * 前任投手の走者だったかもしれないアウトの数。
 * 野選・封殺では打者走者が責任を引き継ぐため数えない（人数は減らない）。
 * けん制死・盗塁死や、安打で先の塁を狙った走者のアウトでは減る。
 */
function runnersRetired({ result, outs }: Pick<Play, 'result' | 'outs'>): number {
  return ['RO', '1B', '2B', '3B', 'HR', 'E'].includes(result) ? outs : Math.max(0, outs - 1)
}

/** この得点のうち前任投手に付く数の範囲。先に得点した走者から順に、残り人数まで前任投手に付く。 */
export function prevRunsRange(inherited: Inherited | null, p: Pick<Play, 'result' | 'outs' | 'runs'>): { min: number; max: number } {
  if (!inherited) return { min: 0, max: 0 }
  const least = Math.max(0, inherited.min - runnersRetired(p))
  return { min: Math.min(p.runs, least), max: Math.min(p.runs, inherited.max) }
}

function nextInherited(i: Inherited | null, p: Play, runnersAfter: number): Inherited | null {
  // 前任投手に付かない得点が出たなら、前任投手の責任走者はもう残っていない
  if (!i || p.prevRuns < p.runs) return null
  const max = Math.min(i.max - p.prevRuns, runnersAfter)
  const min = Math.min(max, Math.max(0, i.min - p.prevRuns - runnersRetired(p)))
  return max > 0 ? { pitcher: i.pitcher, min, max } : null
}

/** 直前までの状態に対して、このプレーが起こりうるかを確認する。起こりえなければ例外、珍しいだけなら warn。 */
function checkPlay(p: Play, detail: Detail | null, s: State, paPitches: number | null, warn: (field: Field, message: string) => void) {
  const must = (ok: boolean, field: Field, message: string) => {
    if (!ok) throw new Conflict(field, message)
  }
  const { result: code, outs, runs, rbi, er, prevRuns, prevEr } = p
  const before = s.runners
  const isPa = code !== 'RO'
  const after = before + (isPa ? 1 : 0) - outs - runs
  const ends = s.outs + outs === 3

  must(before > 0 || !NEEDS_RUNNER.includes(code), 'result', '走者がいないため、この結果は選べません')
  must(s.outs + outs <= 3, 'outs', `アウトが${s.outs + outs}になります（現在${s.outs}アウト）`)
  must(after >= 0, 'runs', `走者${before}人に対して得点とアウトの合計が多すぎます`)
  must(after <= 3, 'outs', '走者が4人以上になります。アウト数か得点を確認してください')

  // 失点・自責点・打点の上限と、未確認(null)を使える条件
  must(prevRuns <= runs, 'prevRuns', '前任投手の失点が得点を超えています')
  const bounds: [Field, number | null, number][] = [
    ['rbi', rbi, runs],
    ['er', er, runs - prevRuns],
    ['prevEr', prevEr, prevRuns],
  ]
  for (const [field, value, max] of bounds) {
    const label = FIELDS[field].label
    must(value !== null || max > 0, field, `${label}は0に確定しています。空欄（未確認）ではなく0を入力してください`)
    must(value === null || value <= max, field, `${label}は${max}以下です`)
  }
  const charge = prevRunsRange(s.inherited, p)
  must(s.inherited !== null || prevRuns === 0, 'prevRuns', '前任投手が残した走者はいません')
  if (s.inherited) {
    const { pitcher, max } = s.inherited
    must(prevRuns <= charge.max, 'prevRuns', `前任投手（${pitcher}番）の責任走者は最大${max}人です`)
    must(prevRuns >= charge.min, 'prevRuns',
      `この得点には前任投手（${pitcher}番）の走者が含まれます。前任投手の失点を入力してください（${charge.min}${charge.max > charge.min ? '以上' : ''}）`)
    if (charge.min < charge.max) warn('prevRuns', `前任投手（${pitcher}番）の失点が${charge.min}か${charge.max}か、記録だけでは決まりません。アウトになった走者を確認してください`)
  }

  const outRange = (min: number, max: number) =>
    must(outs >= min && outs <= max, 'outs', min === max ? `この結果のアウト数は${min}です` : `この結果のアウト数は${min}〜${max}です`)
  const needNotTwoOut = () => must(s.outs < 2, 'result', '2アウトからは選べない結果です')
  const noRbi = () => must(rbi === 0, 'rbi', 'この結果に打点は付きません')

  switch (code) {
    case '1B': case '2B': case '3B':
      outRange(0, 2)
      must(ends || after <= 4 - BASES[code]!, 'runs', '打者走者より前にいる走者が多すぎます。得点を確認してください')
      break
    case 'HR':
      outRange(0, 2)
      must(after === 0, 'runs', `走者${before}人の本塁打は、アウトがなければ${before + 1}点です`)
      if (outs) warn('outs', '本塁打でアウトが記録されています')
      must(prevRuns < runs, 'prevRuns', '打者自身の得点は現在の投手の失点です')
      must(rbi === null || rbi === runs, 'rbi', '本塁打の打点は得点と同じです')
      break
    case 'BB': case 'HBP': case 'CI': {
      const forced = before === 3 ? 1 : 0
      outRange(0, 0)
      must(code === 'CI' ? runs >= forced : runs === forced, 'runs', `この場面の押し出し得点は${forced}です。同時の走者プレーは RO の行に分けてください`)
      must(rbi === null || rbi === forced, 'rbi', `この場面の打点は${forced}です`)
      if (runs > forced) warn('runs', '打撃妨害で、押し出し以外の得点があります')
      break
    }
    case 'K':
      outRange(0, 2)
      must(outs > 0 || before < 3 || s.outs === 2, 'outs', '無死・一死満塁では振り逃げは成立しません')
      noRbi()
      break
    case 'OUT':
      outRange(1, 3)
      must(outs === 1 || before >= outs - 1, 'outs', '走者の数より多い併殺・三重殺です')
      break
    case 'DP':
      needNotTwoOut()
      outRange(2, 2)
      noRbi()
      break
    case 'FC':
      outRange(0, 2)
      break
    case 'E':
      outRange(0, 2)
      must(p.errors > 0, 'errors', '失策出塁には失策数1以上が必要です')
      break
    case 'SH':
      needNotTwoOut()
      outRange(0, 2)
      if (outs === 0 && p.errors === 0) warn('outs', '犠打ですが、アウトも失策もありません')
      break
    case 'SF':
      needNotTwoOut()
      outRange(0, 2)
      if (outs === 0 && p.errors === 0) warn('outs', '犠飛ですが、アウトも失策もありません')
      must(runs > 0, 'runs', '犠飛には得点が必要です')
      must(rbi !== 0, 'rbi', '犠飛には打点が必要です')
      break
    case 'RO':
      must(outs + runs + p.errors > 0 || !!detail?.sb.length, 'outs', '走者プレーにはアウト・得点・失策のいずれかが必要です')
      noRbi()
      break
  }
  if (ends && runs > 0) {
    must(code !== 'OUT' || outs > 1, 'runs', '打者のアウトで3アウトになるため得点は入りません')
    if (code === 'DP' || (code === 'K' && outs === 1)) warn('runs', '3アウト目と同じプレーで得点しています')
  }
  if (isPa && code !== 'HR' && runs === before + 1 && p.errors === 0) {
    warn('runs', `${before ? '' : '走者がいない場面で、'}打者走者が得点していますが、失策がありません`)
  }

  // 四球は申告敬遠があるため下限なし。打席途中の RO の投球数も合算して見る
  const minimum = code === 'BB' || code === 'RO' || code === 'CI' ? 0 : code === 'K' ? 3 : 1
  if (paPitches !== null && paPitches < minimum) {
    warn('pitches', `${code === 'K' ? '三振' : 'この結果'}の投球数は、ふつう${minimum}以上です`)
  }
}

/**
 * 走塁・守備の記録を、アウト・得点・失策の数と、塁上の選手に照らす。このプレーの後の塁上の選手を返す。
 * 同じ回に記録のない行があれば、誰が塁上にいるか分からない（on が null）ので、人数だけを確かめる。
 */
function checkDetail(p: Play, d: Detail, on: number[] | null, runnersAfter: number): number[] | null {
  const must = (ok: boolean, message: string) => {
    if (!ok) throw new Conflict('detail', `走塁・守備：${message}`)
  }
  const gone = [...d.runs, ...d.outs, ...d.cs]
  must(d.runs.length === p.runs, `得点した選手が${d.runs.length}人ですが、得点は${p.runs}です`)
  must(d.outs.length + d.cs.length === p.outs, `アウトになった選手が${d.outs.length + d.cs.length}人ですが、アウトは${p.outs}です`)
  must(d.po.length === p.outs, `刺殺が${d.po.length}ですが、アウトは${p.outs}です`)
  must(d.e.length === p.errors, `失策した選手が${d.e.length}人ですが、失策は${p.errors}です`)
  must(new Set(gone).size === gone.length, '同じ選手が2回、得点かアウトになっています')
  if (!on) return null
  let now = [...on]
  for (const [from, to] of d.subs) {
    must(now.includes(from), `代走と交代した${from}番は塁上にいません`)
    now = now.map((n) => (n === from ? to : n))
  }
  for (const n of [...d.sb, ...d.cs]) must(now.includes(n), `盗塁を試みた${n}番は塁上にいません`)
  if (p.result !== 'RO') now.push(p.batter)
  for (const n of gone) must(now.includes(n), `${n}番は塁上にいません`)
  now = now.filter((n) => !gone.includes(n))
  must(now.length === runnersAfter, `塁上の選手が${now.length}人ですが、走者は${runnersAfter}人のはずです`)
  return now
}

/** 警告が出たのに、理由（note）がない行。空白だけの理由は、ないものとして扱う。新しく保存するときは、これが残っていれば受け付けない */
export const unexplained = (warnings: Report['warnings'], plays: readonly Play[]) => warnings.filter((w) => !plays[w.index!].note?.trim())

/** 成績が確定していない試合か。一覧の「要確認」と通算からの除外は、必ずこの判定を使う */
export const needsReview = (r: Report) => r.issue !== null || r.unsettled.length > 0

/**
 * 打席記録を先頭から再生し、スコアボードと個人成績を組み立てる。
 * 起こりえない行で止まり、issue に理由を入れて返す。珍しいだけの行は集計し、warnings に入れる。
 */
export function evaluate(meta: GameMeta, plays: readonly Play[]): Report {
  if (meta.line && !plays.length) return fromLine(meta, meta.line)
  const blank = (team: string): Side => ({ team, innings: Array(meta.regulation).fill(null), r: 0, h: 0, e: 0, lob: 0 })
  const away = blank(meta.away)
  const home = blank(meta.home)
  const batting = new Map<string, BattingLine>()
  const pitching = new Map<string, PitchingLine>()
  const fielding = new Map<string, FieldingLine>()
  const lineOf = <T>(map: Map<string, T>, make: (team: string, no: number) => T, team: string, no: number): T => {
    const key = `${team}|${no}`
    let line = map.get(key)
    if (!line) map.set(key, (line = make(team, no)))
    return line
  }

  let s: State = { inning: 1, half: 'top', outs: 0, runners: 0, pitcher: null, inherited: null }
  /** RO で中断した打席の投球数。未確認を含めば null */
  let pending: number | null = 0
  let finished = false
  /** 塁上の選手の背番号。走塁の記録がない行があれば、その回は null */
  let on: number[] | null = []
  /** 走塁・守備の記録がない行がある攻撃側 */
  const undetailed = new Set<string>()
  let issue: Report['issue'] = null
  const warnings: Report['warnings'] = []

  for (const [index, p] of plays.entries()) {
    const bat = s.half === 'top' ? away : home
    const field = s.half === 'top' ? home : away
    const isPa = p.result !== 'RO'
    try {
      if (finished) throw new Conflict('inning', '試合終了後の記録です')
      if (p.inning !== s.inning || p.half !== s.half) {
        throw new Conflict('inning', `ここは${s.inning}回${s.half === 'top' ? '表' : '裏'}の記録になるはずです`)
      }
      const inherited = inheritedFor(s, p.pitcher)
      if (inherited === 'unsupported') {
        throw new Conflict('pitcher', '前任投手の走者が残る場面での、さらなる投手交代には対応していません')
      }
      s = { ...s, inherited }
      const paPitches: number | null = pending === null || p.pitches === null ? null : pending + p.pitches
      const found: Report['warnings'] = []
      const detail = p.detail ? readDetail(p.detail) : null
      if (p.detail && !detail) throw new Conflict('detail', '走塁・守備の書式が不正です')
      checkPlay(p, detail, s, paPitches, (name, message) => found.push({ index, field: name, message }))
      const ownRuns = p.runs - p.prevRuns
      const runnersAfter = s.runners + (isPa ? 1 : 0) - p.outs - p.runs
      const lead = home.r + (s.half === 'bottom' ? p.runs : 0) - away.r
      const walkOff = s.half === 'bottom' && s.inning >= meta.regulation && lead > 0
      if (walkOff && p.result !== 'HR' && lead > 1) {
        throw new Conflict('runs', 'サヨナラの得点は決勝点までです（本塁打を除く）')
      }
      on = detail && checkDetail(p, detail, on, runnersAfter)

      // ここから先は検証済み。集計へ反映する
      warnings.push(...found)
      const b = lineOf(batting, newBatting, bat.team, p.batter)
      const a = lineOf(pitching, newPitching, field.team, p.pitcher)
      const bases = BASES[p.result] ?? 0
      if (isPa) {
        b.pa++
        a.bf++
      }
      if (!NOT_AT_BAT.includes(p.result)) b.ab++
      if (bases) {
        b.h++
        a.h++
        bat.h!++
        b.tb += bases
      }
      switch (p.result) {
        case '2B': b.d2++; break
        case '3B': b.d3++; break
        case 'HR': b.hr++; a.hr++; break
        case 'BB': b.bb++; a.bb++; break
        case 'HBP': b.hbp++; a.hbp++; break
        case 'CI': b.ci++; break
        case 'K': b.so++; a.so++; break
        case 'DP': b.gdp++; break
        case 'SH': b.sh++; break
        case 'SF': b.sf++; break
      }
      add(b.rbi, p.rbi)
      a.outs += p.outs
      a.runs += ownRuns
      add(a.er, p.er)
      add(a.pitches, p.pitches)
      if (s.inherited && p.prevRuns) {
        const previous = lineOf(pitching, newPitching, field.team, s.inherited.pitcher)
        previous.runs += p.prevRuns
        add(previous.er, p.prevEr)
      }
      if (detail) {
        for (const [key, name] of [['runs', 'r'], ['sb', 'sb'], ['cs', 'cs']] as const) {
          for (const no of detail[key]) lineOf(batting, newBatting, bat.team, no)[name].known++
        }
        for (const [, no] of detail.subs) lineOf(batting, newBatting, bat.team, no)
        for (const key of ['po', 'a', 'e'] as const) for (const no of detail[key]) lineOf(fielding, newFielding, field.team, no)[key].known++
      } else undetailed.add(bat.team)
      field.e! += p.errors
      bat.r += p.runs
      bat.innings[s.inning - 1] = (bat.innings[s.inning - 1] ?? 0) + p.runs

      s = {
        ...s,
        outs: s.outs + p.outs,
        runners: runnersAfter,
        pitcher: p.pitcher,
        inherited: nextInherited(s.inherited, p, runnersAfter),
      }
      pending = isPa ? 0 : paPitches

      if (walkOff) {
        finished = true
        bat.lob! += runnersAfter
      } else if (s.outs === 3) {
        bat.lob! += runnersAfter
        on = []
        finished = s.inning >= meta.regulation && (s.half === 'top' ? home.r > away.r : home.r !== away.r)
        if (!finished) {
          s = {
            inning: s.half === 'top' ? s.inning : s.inning + 1,
            half: s.half === 'top' ? 'bottom' : 'top',
            outs: 0, runners: 0, pitcher: null, inherited: null,
          }
          pending = 0
        }
      }
    } catch (e) {
      if (!(e instanceof Conflict)) throw e
      issue = { index, field: e.field, message: e.message }
      break
    }
  }

  const width = Math.max(away.innings.length, home.innings.length)
  for (const side of [away, home]) while (side.innings.length < width) side.innings.push(null)
  const started = batting.size > 0
  // 打席や守備機会がなくても、出場した選手は1試合と数える
  for (const [half, team] of [['top', meta.away], ['bottom', meta.home]] as const) {
    for (const p of meta.lineup?.[half] ?? []) {
      if (p.slot) lineOf(batting, newBatting, team, p.no)
      if (p.pos) lineOf(fielding, newFielding, team, p.no)
    }
  }
  for (const b of batting.values()) if (undetailed.has(b.team)) b.r.missing = b.sb.missing = b.cs.missing = 1
  for (const f of fielding.values()) if (undetailed.has(f.team === meta.away ? meta.home : meta.away)) f.po.missing = f.a.missing = f.e.missing = 1
  return {
    issue,
    warnings,
    // 投球数などの珍しい記録は集計値が変わらないので、理由がなくても旧版の集計を続ける
    unsettled: unexplained(warnings, plays).filter((w) => w.field === 'prevRuns'),
    reference: meta.reference ?? false,
    status: finished ? 'final' : meta.called && started ? 'called' : started ? 'playing' : 'scheduled',
    away,
    home,
    batting: [...batting.values()],
    pitching: [...pitching.values()],
    fielding: [...fielding.values()],
    state: s,
  }
}

/** 個人成績を記録しなかった試合。得点板の内容だけを返し、個人成績は空にする */
function fromLine(meta: GameMeta, line: NonNullable<GameMeta['line']>): Report {
  const width = Math.max(meta.regulation, line.away.innings.length, line.home.innings.length)
  const side = (team: string, { innings, h, e }: LineSide): Side => ({
    team, innings: Array.from({ length: width }, (_, i) => innings[i] ?? null), r: innings.reduce<number>((n, v) => n + (v ?? 0), 0), h, e, lob: null,
  })
  return {
    issue: null, warnings: [], unsettled: [], reference: meta.reference ?? false, status: meta.called ? 'called' : 'final',
    away: side(meta.away, line.away), home: side(meta.home, line.home), batting: [], pitching: [], fielding: [],
    state: { inning: 1, half: 'top', outs: 0, runners: 0, pitcher: null, inherited: null },
  }
}
