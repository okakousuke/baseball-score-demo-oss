import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCsv, toCsv } from '../shared/csv.ts'
import { evaluate, needsReview } from '../shared/evaluate.ts'
import { checkMeta } from '../shared/validate.ts'
import { total } from '../shared/model.ts'
import { battingRates, career } from '../shared/stats.ts'
const read = (name: string) => readFileSync(new URL('../misc/samples/' + name, import.meta.url), 'utf8')
const sum = (rows: any[], key: string) => rows.reduce((n, r) => n + r[key], 0)
const earned = (rows: any[]) => rows.reduce((n, r) => {const er=total(r.er); assert.notEqual(er,null); return n+er!},0)
const reports=[]
for (const id of ['fictional-7','fictional-9']) {
  test(id+' normal scoring and CSV roundtrip', () => {
    const expected = JSON.parse(read(id+'.expected.json'))
    const { meta, issues } = checkMeta(JSON.parse(read(id+'.meta.json')))
    assert.deepEqual(issues, []); assert.ok(meta)
    const parsed = parseCsv(read(id+'.csv'))
    assert.deepEqual(parsed.issues, [])
    const r=evaluate(meta,parsed.plays)
    assert.equal(r.issue,null); assert.equal(needsReview(r),false)
    const ab=r.batting.filter(x=>x.team===meta.away),hb=r.batting.filter(x=>x.team===meta.home)
    const ap=r.pitching.filter(x=>x.team===meta.away),hp=r.pitching.filter(x=>x.team===meta.home)
    const actual={status:r.status,awayR:r.away.r,homeR:r.home.r,awayH:r.away.h,homeH:r.home.h,awayPA:sum(ab,'pa'),homePA:sum(hb,'pa'),awayHR:sum(ab,'hr'),homeHR:sum(hb,'hr'),awayPitchOuts:sum(ap,'outs'),homePitchOuts:sum(hp,'outs'),awayPitchBF:sum(ap,'bf'),homePitchBF:sum(hp,'bf'),awayPitchRuns:sum(ap,'runs'),homePitchRuns:sum(hp,'runs'),awayPitchER:earned(ap),homePitchER:earned(hp),rowCount:parsed.plays.length}
    assert.deepEqual(actual,expected)
    const again=parseCsv(toCsv(parsed.plays));assert.deepEqual(again.issues,[]);assert.deepEqual(again.plays,parsed.plays)
    const homeRun=[...ab,...hb].find(x=>x.hr===1); assert.ok(homeRun);assert.equal(homeRun.h,1);assert.equal(homeRun.tb,4)
    assert.equal(battingRates(homeRun).avg,1/homeRun.ab)
    const c=career([r]);assert.equal(c.games,1);assert.equal(c.excluded,0);assert.equal(c.teams.reduce((n,x)=>n+x.w,0),1);assert.equal(c.teams.reduce((n,x)=>n+x.l,0),1)
  })
}
