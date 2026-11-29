// Regression: on a real instance (~60k movements, ~20k daily FX rates) a P2P account page ran twelve month
// waterfalls over every movement with a full FX scan per foreign one and pinned the server for minutes; the
// crypto, broker and bank pages rescanned every movement once per month. The demo read model is grown to that
// scale with synthetic rows (no real data) and every page must still answer quickly.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { FxRate, Movement } from '@watchfloor/domain'
import { closeDatabase, initDatabase, useDatabase } from '../server/services/db'
import { getOverview } from '../server/services'
import { accountDetail, classHistoryPage } from '../server/services/details'
import { buildModel, type Model } from '../server/services/model'
import * as pages from '../server/services/dashboard'

vi.setConfig({ testTimeout: 120_000 })
const CLASSES = ['cash', 'brokerage', 'companies', 'p2p', 'physical', 'crypto', 'liabilities']
/** About 30 ms per page on a developer machine; the budget leaves room for a slow CI runner. */
const BUDGET_MS = 1_500

let model: Model

/** Daily EUR and USD rates over fifteen years from a provider ranked after the demo's own. */
function syntheticRates(): FxRate[] {
  const rates: FxRate[] = []
  for (let day = Date.UTC(2012, 0, 1); day <= Date.UTC(2026, 10, 30); day += 86_400_000) {
    const date = new Date(day).toISOString().slice(0, 10)
    for (const [currency, level] of [['EUR', 11], ['USD', 10]] as const) {
      for (const provider of ['synthetic-a', 'synthetic-b']) {
        rates.push({ id: `fx-scale-${provider}-${currency}-${date}`, fromCurrency: currency, toCurrency: 'SEK', effectiveDate: date,
          recordedAt: `${date}T16:00:00Z`, rate: String(level + (day / 86_400_000 % 50) / 100), provider })
      }
    }
  }
  return rates
}

/** Grows the model's movements: a few hundred a month on a spread of accounts, a third in foreign currency. */
function addMovements(target: Model, count: number) {
  const template = [...target.movementRows.values()][0]!
  const ids = ['acc_p2p', 'acc_exchange', 'acc_isk', 'acc_spending', 'acc_fx_buffer'].filter(id => target.accounts.some(a => a.row.id === id))
  expect(ids.length).toBeGreaterThanOrEqual(4)
  const months = target.months.slice(-36)
  for (let i = 0; i < count; i++) {
    const month = months[i % months.length]!
    const date = `${month}-${String(1 + (i % 28)).padStart(2, '0')}`
    const accountId = ids[i % ids.length]!
    const unit = i % 3 === 0 ? (i % 2 ? 'EUR' : 'USD') : 'SEK'
    const flowType = i % 5 === 0 ? 'transfer' : 'interest'
    const id = `mv-scale-${i}`
    const amount = String((i % 13) - 6 || 1)
    target.movementRows.set(id, { ...template, id, accountId, effectiveDate: date, amount, unit, flowType, transferGroup: null, tagIds: [] })
    const engine: Movement = { id, accountId, effectiveDate: date, amount, currency: unit, flowType, classificationSource: 'rule', fingerprint: id }
    target.movements.push(engine)
  }
  target.movements.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id.localeCompare(b.id))
}

beforeAll(async () => {
  process.env.WATCHFLOOR_DEMO = '1'
  delete process.env.WATCHFLOOR_NOW
  await initDatabase({ ephemeral: true, demo: true })
  model = await buildModel(await useDatabase())
  model.data.fxRates = [...(model.data.fxRates ?? []), ...syntheticRates()]
  addMovements(model, 50_000)
}, 180_000)
afterAll(() => closeDatabase())

describe('account pages at a real instance scale', () => {
  it('has the scale of a real instance', () => {
    expect(model.movements.length).toBeGreaterThan(50_000)
    expect(model.data.fxRates!.length).toBeGreaterThan(20_000)
  })

  it('answers every account and class page within the budget', () => {
    // Valuations are memoised per model; warm them as the first request of a new model would.
    for (const month of model.months) model.valuation(month)
    const slow: string[] = []
    for (const id of [...CLASSES, ...model.accounts.map(a => a.row.id)]) {
      const started = performance.now()
      const detail = accountDetail(model, id)
      const elapsed = performance.now() - started
      expect(detail, id).not.toBeNull()
      if (elapsed > BUDGET_MS) slow.push(`${id}: ${Math.round(elapsed)} ms`)
    }
    expect(slow).toEqual([])
  })

  it('answers the split of a class by account within the budget', () => {
    // The Overview asks for it when a class is picked: one request per pick, on top of the page itself.
    for (const id of CLASSES.filter(id => id !== 'liabilities')) {
      const started = performance.now()
      const history = classHistoryPage(model, id)
      expect(performance.now() - started, id).toBeLessThan(BUDGET_MS)
      expect(history!.history, id).toHaveLength(model.months.length)
    }
  })

  it('answers the overview within the budget', async () => {
    // The first call also builds the per-model cash-flow summary (about 1 s at this scale, it took over 30 s).
    let started = performance.now()
    pages.overview(model)
    expect(performance.now() - started).toBeLessThan(10_000)
    started = performance.now()
    pages.overview(model)
    expect(performance.now() - started).toBeLessThan(BUDGET_MS)
    expect((await getOverview()).history.length).toBeGreaterThan(0)
  })
})
