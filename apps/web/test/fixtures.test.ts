import { describe, expect, it } from 'vitest'
import { getAccountDetail, getAccounts, getCashflow, getData, getOverview, getPlanning } from '../server/fixtures'

// The demo dataset is synthetic. These checks keep its pages consistent with each other,
// which is the property the real engine has to preserve when it replaces the fixtures.
const sum = (values: (string | number)[]) => values.reduce<number>((total, value) => total + Number(value), 0)

describe('demo fixtures', () => {
  it('overview history is 60 closed-or-open months followed by a 24-month forecast', async () => {
    const overview = await getOverview()
    expect(overview.history).toHaveLength(60)
    expect(overview.forecast).toHaveLength(24)
    expect(overview.upside).toHaveLength(24)
    expect(overview.downside).toHaveLength(24)
    expect(overview.history.at(-1)!.state).toBe('open')
    expect(overview.forecast.every(month => month.state === 'plan')).toBe(true)
    for (const month of overview.history) {
      expect(sum(Object.values(month.assets)) - Number(month.debt)).toBe(Number(month.net))
    }
  })

  it('amounts cross the API as decimal strings', async () => {
    const overview = await getOverview()
    expect(typeof overview.kpis.net).toBe('string')
    expect(overview.kpis.net).toMatch(/^-?\d+(\.\d+)?$/)
  })

  it('account groups add up to the overview classes', async () => {
    const [overview, accounts] = await Promise.all([getOverview(), getAccounts()])
    const latest = overview.history.at(-1)!
    expect(Number(accounts.total)).toBe(sum(Object.values(latest.assets)))
    for (const group of accounts.groups) {
      const rows = sum(group.accounts.map(row => row.history.at(-1) ?? 0))
      expect(rows).toBe(Number(group.total))
      if (group.asset !== 'loan') expect(Number(group.total)).toBe(Number(latest.assets[group.asset]))
      else expect(Number(group.total)).toBe(-Number(latest.debt))
    }
  })

  it('every linked account has a detail whose value matches the list', async () => {
    const [overview, accounts] = await Promise.all([getOverview(), getAccounts()])
    const latest = overview.history.at(-1)!
    const ids = new Set(accounts.groups.flatMap(group => group.accounts)
      .flatMap(row => row.href ? [row.href.split('/')[2]!.split('#')[0]!] : []))
    expect([...ids].sort()).toEqual(['bank', 'broker', 'company', 'crypto', 'p2p', 'physical'])
    for (const id of ids) {
      const detail = await getAccountDetail(id)
      expect(detail?.id).toBe(id)
    }
    expect(Number((await getAccountDetail('bank'))!.value)).toBe(Number(latest.assets.cash))
    expect(Number((await getAccountDetail('crypto'))!.value)).toBe(Number(latest.assets.crypto))
    expect(Number((await getAccountDetail('p2p'))!.value)).toBe(Number(latest.assets.p2p))
    expect(Number((await getAccountDetail('physical'))!.value)).toBe(Number(latest.assets.physical))
  })

  it('unknown account ids return null, including prototype keys', async () => {
    expect(await getAccountDetail('nope')).toBeNull()
    expect(await getAccountDetail('constructor')).toBeNull()
    expect(await getAccountDetail('__proto__')).toBeNull()
  })

  it('cash flow never reports an incomplete month as low spending', async () => {
    const flow = await getCashflow()
    expect(flow.history).toHaveLength(24)
    const incomplete = flow.history.filter(month => month.state === 'incomplete')
    expect(incomplete.length).toBeGreaterThan(0)
    expect(incomplete.every(month => month.spending === null)).toBe(true)
    expect(flow.tags.flatMap(tag => tag.entries).every(entry => !entry.planned)).toBe(true)
  })

  it('planning opens at the last closed month and data coverage lines up with its months', async () => {
    const [plan, data, overview] = await Promise.all([getPlanning(), getData(), getOverview()])
    expect(plan.opening.state).toBe('closed')
    expect(Number(plan.opening.net)).toBe(Number(overview.history.at(-2)!.net))
    expect(data.accounts).toHaveLength(16)
    for (const account of data.accounts) {
      expect(account.coverage).toHaveLength(data.months.length)
      expect(account.coverage.at(-1)).toBe('open')
    }
  })
})
