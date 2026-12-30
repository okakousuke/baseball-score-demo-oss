import type { Issue, Play } from './model.ts'
import { checkPlays, FIELD_NAMES, FIELDS, MAX_PLAYS } from './validate.ts'
import type { Field } from './validate.ts'

/** 走塁・守備（detail）の列は、記録がある試合の書き出しにだけ加える */
const COLUMNS = FIELD_NAMES.filter((f) => f !== 'detail')
export const CSV_HEADER = COLUMNS.join(',')

export interface CsvResult {
  plays: Play[]
  issues: Issue[]
  /** plays の添字 → CSV の行番号（引用符内の改行があってもずれない） */
  lines: number[]
}

/** RFC 4180 相当。引用符・CRLF・BOM に対応する。 */
function parse(text: string): { rows: { line: number; cells: string[] }[]; error: { line: number; message: string } | null } {
  const rows: { line: number; cells: string[] }[] = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let closed = false
  let line = 1
  let start = 1
  const fail = (message: string) => ({ rows, error: { line, message } })
  const endCell = () => {
    cells.push(cell.trim())
    cell = ''
    closed = false
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') {
        quoted = false
        closed = true
      } else {
        if (c === '\n') line++
        cell += c
      }
    } else if (c === ',') endCell()
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      endCell()
      rows.push({ line: start, cells })
      cells = []
      start = ++line
    } else if (c === '"') {
      if (cell.trim() || closed) return fail('引用符（"）の位置が不正です')
      cell = ''
      quoted = true
    } else if (closed && c.trim()) return fail('引用符の後に余分な文字があります')
    else if (!closed) cell += c
  }
  if (quoted) return { rows, error: { line: start, message: '引用符（"）が閉じられていません' } }
  if (cell || cells.length || closed) {
    endCell()
    rows.push({ line: start, cells })
  }
  return { rows, error: null }
}

export function parseCsv(text: string): CsvResult {
  const whole = (message: string): CsvResult => ({ plays: [], lines: [], issues: [{ index: null, field: null, message }] })
  const { rows, error } = parse(text.replace(/^\uFEFF/, ''))
  if (error) return whole(`${error.line}行目：${error.message}`)
  while (rows.length && rows.at(-1)!.cells.every((c) => !c)) rows.pop()
  if (!rows.length) return whole('CSVが空です')

  const header = rows[0].cells
  const unknown = header.filter((h) => !Object.hasOwn(FIELDS, h))
  const missing = FIELD_NAMES.filter((h) => !header.includes(h) && h !== 'note' && h !== 'detail')
  const doubled = header.filter((h, i) => header.indexOf(h) !== i)
  if (unknown.length) return whole(`ヘッダーに不明な列があります：${unknown.map((h) => h || '（空欄）').join('、')}`)
  if (doubled.length) return whole(`ヘッダーの列が重複しています：${doubled.join('、')}`)
  if (missing.length) return whole(`ヘッダーに必要な列がありません：${missing.join('、')}`)

  const body = rows.slice(1)
  if (!body.length) return whole('打席記録が1行もありません')
  if (body.length > MAX_PLAYS) return whole(`打席記録は${MAX_PLAYS}行までです（${body.length}行）`)

  const lines = body.map((r) => r.line)
  const issues: Issue[] = []
  const raw = body.map(({ cells }, index) => {
    if (cells.length !== header.length) {
      issues.push({ index, field: null, message: `列数が${cells.length}です（${header.length}列必要）` })
    }
    return Object.fromEntries(header.map((name, i) => {
      const cell = cells[i] ?? ''
      if (cell === '') return [name, null]
      // 半角の整数だけを数値にし、1.5・全角・1e1 などは文字列のまま検証で落とす
      const isText = name === 'half' || name === 'result' || name === 'note' || name === 'detail'
      return [name, !isText && /^(0|[1-9]\d*)$/.test(cell) ? Number(cell) : cell]
    }))
  })
  if (issues.length) return { plays: [], issues, lines }
  return { ...checkPlays(raw), lines }
}

const quote = (v: string | number) => (typeof v === 'string' && /[",]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)

export function toCsv(plays: readonly Play[]): string {
  const columns: readonly Field[] = plays.some((p) => p.detail) ? FIELD_NAMES : COLUMNS
  return [columns.join(','), ...plays.map((p) => columns.map((f) => quote(p[f] ?? '')).join(','))].join('\r\n') + '\r\n'
}
