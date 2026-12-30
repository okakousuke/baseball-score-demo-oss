/** 画面・API・DBで共有する型と定数。集計値はすべて Play の並びから導出する。 */

export const TEAMS = ['オービット・フォックス', 'ノヴァ・レイズ', 'コメット・オウルズ', 'ルナ・ホエールズ'] as const

export const RESULTS = {
  '1B': '単打',
  '2B': '二塁打',
  '3B': '三塁打',
  HR: '本塁打',
  BB: '四球',
  HBP: '死球',
  CI: '打撃妨害',
  K: '三振',
  OUT: '凡退',
  DP: '併殺打',
  FC: '野選・封殺',
  E: '失策出塁',
  SH: '犠打',
  SF: '犠飛',
  RO: '走者プレー',
} as const

export type Result = keyof typeof RESULTS
export type Half = 'top' | 'bottom'
export type Regulation = 7 | 9

export interface GameMeta {
  date: string
  away: string
  home: string
  regulation: Regulation
  /** 時間切れ・コールド・引き分けなど、規定の決着前に打ち切った試合 */
  called: boolean
  /** 参考試合。チームの勝敗と得失点には数えず、個人成績には数える */
  reference?: true
  /** 個人成績を記録しなかった試合の得点板。打席記録がないときだけ使う */
  line?: LineScore
  /** 出場選手と守備位置。画像から登録した試合にだけある */
  lineup?: Record<Half, LineupEntry[]>
}

export interface LineScore {
  away: LineSide
  home: LineSide
}
export interface LineSide {
  innings: (number | null)[]
  h: number | null
  e: number | null
}

export interface LineupEntry {
  /** 打順 1〜9。打順に入らない投手（DH制）は 0 */
  slot: number
  no: number
  how: 'start' | 'PH' | 'PR' | 'D'
  inning: number
  /** 守備番号 1〜9。DH・代打・代走は null */
  pos: number | null
}

/** 1行＝1打席（RO だけは打席未完了の走者プレー）。null は「未確認」で、0 とは別の値。 */
export interface Play {
  inning: number
  half: Half
  batter: number
  pitcher: number
  result: Result
  /** このプレーで増えたアウト数 */
  outs: number
  /** このプレーで入った全得点 */
  runs: number
  rbi: number | null
  /** 現在の投手に付く自責点 */
  er: number | null
  /** runs のうち、走者を残して降板した前任投手に付く失点 */
  prevRuns: number
  prevEr: number | null
  errors: number
  pitches: number | null
  /** 例外的なプレーの理由。evaluate が warnings を出した行では必須 */
  note: string | null
  /** 走塁と守備の記録（detail.ts の書式）。ない行では、個人の得点・盗塁・守備は未確認になる */
  detail?: string | null
}

export interface Issue {
  /** plays の添字。試合情報や CSV 全体の問題は null */
  index: number | null
  field: string | null
  message: string
}

/** 未確認を含みうる合計。missing > 0 なら合計は確定しない。 */
export interface Tally {
  known: number
  missing: number
}

export const total = (t: Tally): number | null => (t.missing ? null : t.known)

export interface BattingLine {
  team: string
  no: number
  games: number
  pa: number
  ab: number
  h: number
  d2: number
  d3: number
  hr: number
  tb: number
  bb: number
  hbp: number
  ci: number
  sh: number
  sf: number
  so: number
  gdp: number
  rbi: Tally
  /** 得点・盗塁・盗塁死。走塁の記録がない試合は、1試合ごとに未確認1件と数える */
  r: Tally
  sb: Tally
  cs: Tally
}

export interface FieldingLine {
  team: string
  no: number
  games: number
  po: Tally
  a: Tally
  e: Tally
}

export interface PitchingLine {
  team: string
  no: number
  games: number
  /** 投球回は小数にせず、獲得アウト数（整数）で持つ */
  outs: number
  bf: number
  h: number
  hr: number
  bb: number
  hbp: number
  so: number
  runs: number
  er: Tally
  pitches: Tally
}

export interface Side {
  team: string
  /** 未実施の回は null。0点の回は 0 */
  innings: (number | null)[]
  r: number
  /** 得点板だけの試合で、安打か失策の記入がなければ null */
  h: number | null
  e: number | null
  /** 得点板だけの試合では null */
  lob: number | null
}

/** 前任投手に失点が付く残り人数。記録だけで決まらないときは min < max になる */
export interface Inherited {
  pitcher: number
  min: number
  max: number
}

export interface State {
  inning: number
  half: Half
  outs: number
  runners: number
  pitcher: number | null
  inherited: Inherited | null
}

export type Status = 'scheduled' | 'playing' | 'final' | 'called'

export interface Report {
  /** 最初に見つかった矛盾。これ以降の行は集計していない */
  issue: Issue | null
  /** 起こりうるが珍しい、または記録だけで決まらない行。保存には理由（note）が要る */
  warnings: Issue[]
  /** warnings のうち、継投の失点配分が決まらず理由もない行。旧版のDBから引き継いだ記録で起こる */
  unsettled: Issue[]
  /** 参考試合か */
  reference: boolean
  status: Status
  away: Side
  home: Side
  batting: BattingLine[]
  pitching: PitchingLine[]
  /** 走塁・守備の記録か出場選手の記録がある試合だけ。なければ空 */
  fielding: FieldingLine[]
  state: State
}
