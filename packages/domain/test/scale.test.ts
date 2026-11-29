// Regression: a real instance has ~20k daily FX rates and ~60k movements. FX lookups and month waterfalls
// used to scan every rate and resolve every date through Intl on each comparison, so one P2P account page
// (twelve waterfalls) pinned the server for minutes. Synthetic data only.
import { describe, expect, it } from 'vitest'
import { buildWaterfall, compareEvidence, effectiveMs, monthEndCutoff, normalizePolicy, resolveFx, valueMonth } from '../src/index'
import type { FxRate, Movement, ValuationData } from '../src/index'
import { account, movement, total } from './helpers'

const TZ = 'Europe/Stockholm'
const policy = normalizePolicy({ fxProviderPrecedence: ['riksbank', 'ecb'] })

/** Daily rates for two currencies from two providers, 2012 → 2026, some quoted the other way round. */
function fxHistory(): FxRate[] {
  const rates: FxRate[] = []
  let id = 0
  for (let day = Date.UTC(2012, 0, 1); day <= Date.UTC(2026, 10, 30); day += 86_400_000) {
    const date = new Date(day).toISOString().slice(0, 10)
    const wobble = ((day / 86_400_000) % 97) / 100
    for (const [currency, level] of [['EUR', 10], ['USD', 9]] as const) {
      rates.push({ id: `fx-${++id}`, fromCurrency: currency, toCurrency: 'SEK', effectiveDate: date, recordedAt: `${date}T16:00:00Z`, rate: String(level + wobble), provider: 'riksbank' })
      // Every third day the second provider quotes SEK → currency, recorded a day late.
      if (day % 3 === 0) {
        rates.push({ id: `fx-${++id}`, fromCurrency: 'SEK', toCurrency: currency, effectiveDate: date, recordedAt: `${date}T23:30:00Z`, rate: String(1 / (level + wobble + 0.01)), provider: 'ecb' })
      }
    }
  }
  return rates
}

/** The lookup as it was before the index: every rate of the list, filtered and compared one by one. */
function reference(rates: readonly FxRate[], currency: string, at: { effective: number; recorded: number }) {
  const rank = (rate: FxRate) => { const i = policy.fxProviderPrecedence.indexOf(rate.provider); return i < 0 ? policy.fxProviderPrecedence.length : i }
  const candidates = rates.filter(rate => ((rate.fromCurrency === currency && rate.toCurrency === 'SEK') || (rate.fromCurrency === 'SEK' && rate.toCurrency === currency))
    && effectiveMs(rate.effectiveDate, TZ) <= at.effective && (!rate.recordedAt || Date.parse(rate.recordedAt) <= at.recorded))
  if (!candidates.length) return undefined
  const best = Math.min(...candidates.map(rank))
  return candidates.filter(rate => rank(rate) === best).reduce((a, b) => (compareEvidence(b as never, a as never, TZ) > 0 ? b : a)).id
}

describe('FX and waterfalls at a real instance scale', () => {
  const rates = fxHistory()

  it('has a realistic number of rates', () => {
    expect(rates.length).toBeGreaterThan(14_000)
  })

  it('resolves the same rate as a full scan', () => {
    let seed = 7
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let i = 0; i < 150; i++) {
      const effective = Date.UTC(2011, 11, 1) + Math.floor(random() * 15 * 365) * 86_400_000 + Math.floor(random() * 86_400_000)
      const recorded = random() < 0.2 ? effective - 3 * 86_400_000 : Infinity
      const currency = random() < 0.5 ? 'EUR' : 'USD'
      const at = { effective, recorded, timezone: TZ }
      expect(resolveFx(rates, currency, policy, at)?.id).toBe(reference(rates, currency, at))
    }
  }, 60_000)

  it('sees rates added to the same list after a lookup', () => {
    const list = rates.slice(0, 1000)
    const at = { effective: Date.parse('2030-01-01T00:00:00Z'), recorded: Infinity, timezone: TZ }
    const before = resolveFx(list, 'EUR', policy, at)!
    list.push({ id: 'fx-late', fromCurrency: 'EUR', toCurrency: 'SEK', effectiveDate: '2029-12-31', recordedAt: '2029-12-31T16:00:00Z', rate: '20', provider: 'riksbank' })
    expect(before.id).not.toBe('fx-late')
    expect(resolveFx(list, 'EUR', policy, at)?.id).toBe('fx-late')
  })

  it('still rejects an invalid calendar date on every call', () => {
    expect(() => effectiveMs('2026-02-30', TZ)).toThrow(RangeError)
    expect(() => effectiveMs('2026-02-30', TZ)).toThrow(RangeError)
    expect(effectiveMs('2026-03-29', TZ)).toBe(Date.parse('2026-03-28T23:00:00Z'))
    expect(effectiveMs('2026-03-29', TZ)).toBe(Date.parse('2026-03-28T23:00:00Z'))
  })

  it('builds twelve monthly waterfalls with thousands of foreign movements in well under a second each', () => {
    const accounts = ['p2p-a', 'p2p-b', 'bank'].map(id => account(id, id === 'bank' ? 'cash' : 'p2p'))
    const months = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`)
    const movements: Movement[] = []
    for (const month of ['2024-12', ...months]) {
      for (let day = 1; day <= 28; day++) {
        const date = `${month}-${String(day).padStart(2, '0')}`
        for (let k = 0; k < 60; k++) {
          const target = accounts[k % 3]!.id
          movements.push(movement(target, date, String((k % 7) - 3 || 1), k % 4 ? 'interest' : 'transfer',
            k % 2 ? { currency: k % 3 ? 'EUR' : 'USD' } : {}))
        }
      }
    }
    const data: ValuationData = {
      accounts, fxRates: rates, movements: [],
      observations: ['2024-12', ...months].flatMap(month => accounts.map(a => total(a.id, `${month}-28`, '100000'))),
    }
    const valued = new Map(['2024-12', ...months].map(month => [month, valueMonth({ month, inputCutoff: '2027-01-01T00:00:00Z', data: { ...data, fxRates: [] }, policy })]))
    const started = performance.now()
    for (const month of months) {
      const previous = month === '2025-01' ? '2024-12' : `2025-${String(Number(month.slice(5)) - 1).padStart(2, '0')}`
      const inMonth = movements.filter(m => m.effectiveDate.startsWith(month))
      expect(inMonth.filter(m => m.currency !== 'SEK').length).toBeGreaterThan(800)
      const waterfall = buildWaterfall({ opening: valued.get(previous)!, closing: valued.get(month)!, movements: inMonth, fxRates: rates, policy, flowCoverage: ['p2p-a', 'p2p-b'] })
      expect(waterfall.balanced).toBe(true)
      expect(waterfall.incomplete).toBe(false)
    }
    const elapsed = performance.now() - started
    // About 0.1 s here; the full scan took minutes. The budget leaves room for a slow CI runner.
    expect(elapsed).toBeLessThan(5_000)
    expect(monthEndCutoff('2025-12', TZ)).toBe('2025-12-31T22:59:59.000Z')
  })
})
