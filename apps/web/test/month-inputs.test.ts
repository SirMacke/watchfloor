import type { ValuationData } from '@watchfloor/domain'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { closeDatabase, initDatabase } from '../server/services/db'
import { buildModel, monthInputs } from '../server/services/model'

// `monthInputs` indexes the rows once per data set and cutoff. It must select exactly what the plain scan
// below (the implementation it replaced) selects, for every month and for a cutoff that hides later rows.
vi.setConfig({ testTimeout: 120_000 })

function scan(data: ValuationData, month: string, inputCutoffMs: number): ValuationData {
  const last = `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`
  const due = (row: { effectiveDate: string; recordedAt?: string }) =>
    row.effectiveDate.slice(0, 10) <= last && (!row.recordedAt || Date.parse(row.recordedAt) <= inputCutoffMs)
  const latestBy = <T extends { effectiveDate: string }>(rows: readonly T[], key: (row: T) => string) => {
    const best = new Map<string, string>()
    for (const row of rows) if ((best.get(key(row)) ?? '') < row.effectiveDate) best.set(key(row), row.effectiveDate)
    return rows.filter(row => best.get(key(row)) === row.effectiveDate)
  }
  const observations = (data.observations ?? []).filter(due)
  const component = (o: (typeof observations)[number]) => o.accountId + '|' + (o.scope === 'pocket' ? 'p:' + o.pocketId : o.scope === 'position' ? 'i:' + o.instrumentId : 'a')
  const setDate = new Map<string, string>()
  const setAccount = new Map<string, string>()
  for (const o of observations) {
    if (!o.complete || !o.snapshotSetId) continue
    if ((setDate.get(o.snapshotSetId) ?? '') < o.effectiveDate) setDate.set(o.snapshotSetId, o.effectiveDate)
    setAccount.set(o.snapshotSetId, o.accountId)
  }
  const newestSet = new Map<string, string>()
  for (const [set, date] of setDate) {
    const account = setAccount.get(set)!
    if ((newestSet.get(account) ?? '') < date) newestSet.set(account, date)
  }
  const keep = new Set(latestBy(observations, component))
  for (const o of observations) if (o.complete && o.snapshotSetId && setDate.get(o.snapshotSetId) === newestSet.get(o.accountId)) keep.add(o)
  const legs = new Map<string, string[]>()
  for (const m of data.movements ?? []) if (m.transferGroup) legs.set(m.transferGroup, [...(legs.get(m.transferGroup) ?? []), m.effectiveDate.slice(0, 10)])
  const straddles = (group: string) => legs.get(group)!.some(d => d <= last) && legs.get(group)!.some(d => d > last)
  return {
    ...data,
    observations: observations.filter(o => keep.has(o)),
    prices: latestBy((data.prices ?? []).filter(due), p => p.instrumentId + '|' + p.unit),
    fxRates: latestBy((data.fxRates ?? []).filter(due), r => [r.fromCurrency, r.toCurrency].sort().join('/') + '|' + r.provider),
    movements: (data.movements ?? []).filter(m => m.transferGroup && straddles(m.transferGroup)),
  }
}

let data: ValuationData
let months: string[]
let builtAt: number
beforeAll(async () => {
  process.env.WATCHFLOOR_DEMO = '1'
  const client = await initDatabase({ ephemeral: true, demo: true })
  const model = await buildModel(client, new Date('2026-11-27T12:00:00Z'))
  data = model.data
  months = model.months
  builtAt = model.builtAt.getTime()
}, 180_000)
afterAll(() => closeDatabase())

describe('month inputs', () => {
  it('select what a scan of every row selects, month by month', () => {
    expect(months.length).toBeGreaterThan(100)
    expect((data.fxRates ?? []).length + (data.prices ?? []).length).toBeGreaterThan(50)
    // Recorded-at instants of the demo sit at seed time; a cutoff before them leaves only rows without one.
    for (const cutoff of [builtAt, Date.parse('2020-01-01T00:00:00Z')]) {
      for (const month of months) expect(monthInputs(data, month, cutoff)).toEqual(scan(data, month, cutoff))
    }
  })
})
