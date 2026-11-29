import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { closeDatabase, initDatabase, useDatabase } from '../server/services/db'
import { getCashflow, getData, getOverview, getPlanning, getProjection } from '../server/services'
import { defaultAssumptions } from '../server/services/assumptions'
import { closeMonthHandler } from '../server/write/close'

// Months that are not closed yet are shown as provisional, so the pages work before the first close and
// between closes. The dataset is the demo seed without its closes: the same accounts, values and transactions.
vi.setConfig({ testTimeout: 120_000 })

const NOW = '2026-11-27T14:32:00+01:00'
const close = async (month: string) => closeMonthHandler({
  db: (await useDatabase()).db, actor: 'test', params: {}, query: {}, body: { month }, now: () => new Date(NOW),
})

beforeAll(async () => {
  process.env.WATCHFLOOR_DEMO = '1'
  delete process.env.WATCHFLOOR_NOW
  await initDatabase({ ephemeral: true, demo: true, demoCloses: false })
}, 180_000)
afterAll(() => closeDatabase())

describe('nothing closed yet', () => {
  it('the history is every month with a value, none of them closed', async () => {
    const overview = await getOverview()
    expect([overview.history[0]!.year, overview.history[0]!.month]).toEqual([2013, 1])
    expect(overview.history.every(month => month.state === 'open')).toBe(true)
    expect(overview.kpis.net).toBe('5317400')
  })

  it('cash flow shows the finished months as provisional, with the same figures a close would give', async () => {
    const flow = await getCashflow()
    expect(flow.history).toHaveLength(24)
    expect([flow.history.at(-1)!.year, flow.history.at(-1)!.month]).toEqual([2026, 10])
    // Not closed: `open`. A month with a partial feed shows its spending marked partial (D-0027).
    expect(new Set(flow.history.map(month => month.state))).toEqual(new Set(['open']))
    expect(flow.history.find(m => m.year === 2025 && m.month === 2)).toMatchObject({ state: 'open', spending: '15042',
      partial: { covered: 3, accounts: 4, missing: ['Demo Bank · Spending'] } })
    expect(flow.open).toBe(12)
    expect(flow.period).toEqual(['Nov 2025', 'Oct 2026'])
    expect(flow.basis[0]).toEqual({ label: 'Window', value: '12 months · 12 not closed yet' })
    // The averages are those of the closed demo: closing changes the label, not the transactions.
    expect(Number(flow.averages.income)).toBeCloseTo(51083.33, 2)
    expect(Number(flow.averages.spending)).toBeCloseTo(25058.33, 2)
    expect(flow.averages.rate).toBeCloseTo(0.5094616639477978, 9)
    expect(flow.categories[0]).toMatchObject({ label: 'Housing' })
  })

  it('planning starts from the month in progress, marked as not closed', async () => {
    const [plan, overview] = await Promise.all([getPlanning(), getOverview()])
    expect(plan).not.toBeNull()
    expect(plan!.opening).toMatchObject({ year: 2026, month: 11, state: 'open' })
    expect(plan!.opening.net).toBe(overview.history.at(-1)!.net)
    expect(plan!.opening.index).toBe(overview.history.length - 1)
    expect(plan).toMatchObject({ builtIn: false, flowOpen: 12, target: '9000000' })
    const paths = (await getProjection())!
    expect(paths.base.rows[0]).toMatchObject({ step: 0, year: 2026, month: 11, net: 5317400 })
    expect(paths.base.independence).not.toBeNull()
    expect(paths.base.rows.at(-1)!.net).toBeGreaterThan(paths.base.rows[0]!.net)
  })

  it('data names the last finished month as the one to close and counts the months that wait', async () => {
    const data = await getData()
    expect(data.close).toMatchObject({ month: '2026-10', latest: null, waiting: 166, missing: [] })
    // A month that has a value and is not closed reads `open`, not "no value".
    const isk = data.accounts.find(a => a.id === 'acc_isk')!
    expect(isk.coverage.slice(-3)).toEqual(['open', 'open', 'open'])
    expect(data.accounts.find(a => a.id === 'acc_p2p')!.coverage.at(-1)).toBe('open')
    expect(data.accounts.find(a => a.id === 'acc_youth')!.coverage.at(-1)).toBe('idle')
  })
})

describe('some months closed', () => {
  it('a first close keeps the earlier months in the history, and later open months stay provisional', async () => {
    expect(await close('2026-09')).toMatchObject({ month: '2026-09', revision: 1 })
    const overview = await getOverview()
    // Before this the history would have started at the first close and dropped 164 months.
    expect([overview.history[0]!.year, overview.history[0]!.month]).toEqual([2013, 1])
    expect(overview.history.filter(month => month.state === 'closed').map(month => `${month.year}-${month.month}`)).toEqual(['2026-9'])

    const flow = await getCashflow()
    expect(flow.history).toHaveLength(24)
    expect(flow.history.at(-2)).toMatchObject({ year: 2026, month: 9, state: 'closed' })
    expect(flow.history.at(-1)).toMatchObject({ year: 2026, month: 10, state: 'open' })
    expect(flow.open).toBe(11)
    expect(flow.basis[0]!.value).toBe('12 months · 11 not closed yet')

    // October is finished and not closed: Planning still starts from the month in progress.
    expect((await getPlanning())!.opening).toMatchObject({ year: 2026, month: 11, state: 'open' })
    expect((await getData()).close).toMatchObject({ month: '2026-10', latest: '2026-09', waiting: 165 })
  })

  it('once every finished month after the last close is closed, planning starts from that close', async () => {
    await close('2026-10')
    const plan = (await getPlanning())!
    expect(plan.opening).toMatchObject({ year: 2026, month: 10, state: 'closed' })
    expect(plan.flowOpen).toBe(10)
    const flow = await getCashflow()
    expect(flow.history.at(-1)).toMatchObject({ year: 2026, month: 10, state: 'closed' })
    expect((await getData()).close).toMatchObject({ month: null, latest: '2026-10' })
  })
})

describe('built-in assumptions', () => {
  it('spread the surplus like today\'s liquid holdings and aim at 25 years of spending', () => {
    const assumed = defaultAssumptions(20000, { cash: '100000', broker: '300000', company: '50000', p2p: '0', physical: '10000', crypto: '0' })
    expect(assumed.alloc).toEqual({ cash: 0.25, broker: 0.75 })
    expect(assumed.target).toBe(6_000_000)
    expect(assumed.inflation).toBe(0.02)
    expect(assumed.scenarios.part).toBeUndefined()
    // Nothing liquid yet: the surplus goes to cash. No spending yet: no target.
    expect(defaultAssumptions(0, { cash: '0', broker: '0', company: '0', p2p: '0', physical: '0', crypto: '0' })).toMatchObject({ alloc: { cash: 1 }, target: 0 })
  })
})
