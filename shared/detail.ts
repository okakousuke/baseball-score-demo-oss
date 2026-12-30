/**
 * 走塁と守備の記録。1プレー分を「得11 死12 盗13 盗死14 刺63 補56 失54 代11>25」のように背番号で書く。
 * 1つの文字列なので、CSV・DB・訂正履歴のどれでも、そのまま人が読める。
 */
export interface Detail {
  /** 代走。[元の走者, 代走] */
  subs: [number, number][]
  runs: number[]
  /** アウトになった選手（打者を含む。盗塁死は cs に入れ、ここには含めない） */
  outs: number[]
  sb: number[]
  cs: number[]
  po: number[]
  a: number[]
  e: number[]
}

export const MAX_DETAIL = 200
const KEYS = [['得', 'runs'], ['死', 'outs'], ['盗', 'sb'], ['盗死', 'cs'], ['刺', 'po'], ['補', 'a'], ['失', 'e']] as const
const TOKEN = /^(得|死|盗死|盗|刺|補|失)([1-9]\d{0,2})$/

export const emptyDetail = (): Detail => ({ subs: [], runs: [], outs: [], sb: [], cs: [], po: [], a: [], e: [] })

/** 書式が正しくなければ null */
export function parseDetail(text: string): Detail | null {
  const d = emptyDetail()
  for (const token of text.split(' ')) {
    const sub = /^代([1-9]\d{0,2})>([1-9]\d{0,2})$/.exec(token)
    if (sub) {
      d.subs.push([Number(sub[1]), Number(sub[2])])
      continue
    }
    const m = TOKEN.exec(token)
    if (!m) return null
    d[KEYS.find(([k]) => k === m[1])![1]].push(Number(m[2]))
  }
  return d
}

/** 何も起きなかったプレーは「なし」と書き、記録がない行と区別する */
export const NOTHING = 'なし'
export function formatDetail(d: Detail): string {
  const tokens = [...d.subs.map(([a, b]) => `代${a}>${b}`), ...KEYS.flatMap(([k, name]) => d[name].map((n) => k + n))]
  return tokens.join(' ') || NOTHING
}
export const readDetail = (text: string): Detail | null => (text === NOTHING ? emptyDetail() : parseDetail(text))
