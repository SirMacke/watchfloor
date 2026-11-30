import { buildPersona, buildPrelude, PRELUDE_MONTHS } from '@watchfloor/db'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type {
  BankDetail, BrokerDetail, ClassDetail, CompanyDetail, CryptoDetail, P2PDetail, PhysicalDetail,
} from '../shared/types/dashboard'
import { CLASS_SLUG } from '../app/utils/drilldown'
import { simulate } from '../server/services/simulate'
import { closeDatabase, initDatabase } from '../server/services/db'
import {
  getAccountDetail, getAccounts, getAssetClass, getAssetClassHistory, getCashflow, getData, getMeta, getOverview, getPlanning, getProjection,
} from '../server/services'
import { buildModel } from '../server/services/model'

// The read side on in-memory PGlite with the deterministic demo seed. Expected values are the ones
// the fixture-backed API served before (design rev5): the persona port in @watchfloor/db is the
// same dataset, and the numbers below were read from the old fixtures.
const sum = (values: (string | number | null)[]) => values.reduce<number>((total, value) => total + Number(value ?? 0), 0)
const near = (actual: string | number, expected: number, tolerance = 1) => expect(Math.abs(Number(actual) - expected)).toBeLessThanOrEqual(tolerance)
const KEYS = ['cash', 'broker', 'company', 'p2p', 'physical', 'crypto'] as const

// Read-model builds and closes over ~10k demo rows take seconds; more with parallel files or a real server.
vi.setConfig({ testTimeout: 60_000 })

beforeAll(async () => {
  process.env.WATCHFLOOR_DEMO = '1'
  delete process.env.WATCHFLOOR_NOW
  await initDatabase({ ephemeral: true, demo: true })
}, 120_000)
afterAll(() => closeDatabase())

describe('overview', () => {
  it('serves the earlier years from their backfilled closes', async () => {
    const overview = await getOverview()
    const prelude = buildPrelude()
    expect(prelude).toHaveLength(PRELUDE_MONTHS)
    expect([overview.history[0]!.year, overview.history[0]!.month]).toEqual([2013, 1])
    overview.history.slice(0, PRELUDE_MONTHS).forEach((month, index) => {
      const expected = prelude[index]!
      expect(`${month.year}-${String(month.month).padStart(2, '0')}`).toBe(expected.key)
      for (const key of KEYS) expect(Number(month.assets[key])).toBe(expected.v[key])
      expect(Number(month.debt)).toBe(expected.loan)
      expect(Number(month.net)).toBe(expected.net)
      expect(Number(month.net)).toBeGreaterThan(0)
      expect(month.state).toBe('backfill')
    })
  })

  it('serves the 60 persona month-ends with the previous fixture totals', async () => {
    const overview = await getOverview()
    const persona = buildPersona()
    expect(overview.history).toHaveLength(PRELUDE_MONTHS + 60)
    overview.history.slice(PRELUDE_MONTHS).forEach((month, index) => {
      const expected = persona[index]!
      expect([month.year, month.month]).toEqual([expected.y, expected.m + 1])
      for (const key of KEYS) near(month.assets[key], expected.v[key])
      near(month.debt, expected.loan)
      near(month.net, expected.net)
      expect(sum(Object.values(month.assets)) - Number(month.debt)).toBe(Number(month.net))
      expect(month.state).toBe(expected.state)
      expect(Boolean(month.revised)).toBe(expected.revised)
    })
    const gaps = overview.history.filter(month => month.gap).map(month => `${month.year}-${month.month}:${month.gap!.asset}`)
    expect(gaps).toEqual(['2022-3:p2p', '2022-4:p2p', '2026-7:broker'])
    expect(overview.history.find(m => m.gap?.asset === 'broker')!.gap!.source).toBe('Social trading · USD portfolio')
  })

  it('keeps the KPIs of the fixture overview', async () => {
    const { kpis } = await getOverview()
    expect(kpis.net).toBe('5317400')
    // The savings account holds 7 581 of interest that is not paid out yet (D-0030): net worth counts it, the
    // cash that can be withdrawn, the liquid figure and the runway leave it out. The fixture's figures were
    // 485 100 cash, 4 483 400 liquid (81.90 %) and 19.36 months.
    expect(kpis.accrued).toBe('7581')
    expect(kpis.cash).toBe(String(485100 - 7581))
    expect(kpis.liquid).toBe(String(4483400 - 7581))
    expect(kpis.monthChange).toBe('157000')
    expect(kpis.monthLabel).toBe('November')
    expect(kpis.yearChange).toBeCloseTo(0.2776990172285364, 12)
    expect(kpis.liquidShare).toBeCloseTo(0.8190354402630617 * (4483400 - 7581) / 4483400, 12)
    expect(kpis.runwayMonths).toBeCloseTo(19.35882939807117 * (485100 - 7581) / 485100, 9)
    expect(kpis.independence).toBeCloseTo(0.5908222222222222, 12)
    expect(kpis.independenceYear).toBe(2033)
  })

  it('projects the forecast and scenario range on the domain engine, as the fixture did', async () => {
    const overview = await getOverview()
    expect(overview.forecast).toHaveLength(24)
    expect(overview.forecast.every(month => month.state === 'plan')).toBe(true)
    expect(overview.forecast[0]!.net).toBe('5376100')
    expect(overview.forecast[11]!.net).toBe('5982000')
    expect(overview.forecast[23]!.net).toBe('6690600')
    expect(overview.forecast[23]!.assets).toEqual({ cash: '784000', broker: '3629300', company: '925800', p2p: '66100', physical: '111400', crypto: '1268200' })
    expect([overview.downside[0], overview.downside[23], overview.upside[0], overview.upside[23]]).toEqual(['5347300', '5976000', '5386200', '6988400'])
    for (const month of overview.forecast) expect(sum(Object.values(month.assets)) - Number(month.debt)).toBe(Number(month.net))
  })

  it('links milestones and tags', async () => {
    const overview = await getOverview()
    const motorcycle = overview.tags.find(tag => tag.id === 'motorcycle')!
    expect(motorcycle.entries.map(entry => [entry.month, entry.amount, Boolean(entry.planned)])).toEqual([
      ['2026-05', '23800', false], ['2026-06', '12400', false], ['2026-09', '5900', false], ['2027-05', '110000', true],
    ])
    expect(overview.milestones.find(m => m.label === 'Motorcycle licence')).toMatchObject({ month: '2026-05', tagId: 'motorcycle' })
    expect(overview.milestones.find(m => m.planned)).toMatchObject({ month: '2027-05', label: 'Motorcycle' })
    expect(overview.updatedAt).toBe('2026-11-27T14:32:00+01:00')
  })
})

describe('accounts', () => {
  it('lists the class totals of the fixture accounts page', async () => {
    const accounts = await getAccounts()
    const totals = Object.fromEntries(accounts.groups.map(group => [group.id, Number(group.total)]))
    expect(totals).toEqual({
      cash: 485100, brokerage: 2965000, companies: 817800, p2p: 91300, physical: 81500, crypto: 1033300, liabilities: -156600,
    })
    expect(accounts.total).toBe('5474000')
    expect(accounts.historyLabel).toBe('Dec 2025–Nov 2026')
    for (const group of accounts.groups) {
      expect(sum(group.accounts.map(row => row.history.at(-1)!))).toBe(Number(group.total))
      for (const row of group.accounts) expect(row.history).toHaveLength(12)
    }
  })

  it('every account links to its own page, whose value matches the list', async () => {
    const accounts = await getAccounts()
    const rows = accounts.groups.flatMap(group => group.accounts.map(row => ({ row, loan: group.asset === 'loan' })))
    expect(rows).toHaveLength(24)
    for (const { row, loan } of rows) {
      // The address is the account's slug: lowercase words and digits joined by hyphens.
      expect(row.href).toMatch(/^\/accounts\/[a-z0-9]+(-[a-z0-9]+)*$/)
      const id = row.href!.split('/')[2]!
      const detail = (await getAccountDetail(id))!
      expect(detail.slug, id).toBe(id)
      expect(detail.path, id).toBe(row.href)
      expect(detail.kind, id).not.toBe('class')
      expect(detail.accountId, id).toMatch(/^acc_[a-z0-9_]+$/)
      expect(detail.id, id).toBe(detail.accountId)
      // A loan page shows what is owed as a positive figure; an account without a value this month reads 0.
      expect(Number(detail.value), id).toBe((loan ? -1 : 1) * Number(row.history.at(-1) ?? 0))
    }
  })

  it('every class has a page that is the sum of its accounts', async () => {
    const [overview, accounts] = await Promise.all([getOverview(), getAccounts()])
    const latest = overview.history.at(-1)!
    for (const group of accounts.groups) {
      const detail = (await getAssetClass(group.id))!
      expect(detail.kind, group.id).toBe('class')
      expect(detail.path).toBe('/assets/' + group.id)
      expect(detail.title).toBe(group.label)
      expect(Number(detail.value)).toBe(Math.abs(Number(group.total)))
      // Every account of the class is listed, each with a link to its own page.
      expect(detail.accounts).toHaveLength(group.accounts.length)
      for (const account of detail.accounts) {
        expect(account.href).toMatch(/^\/accounts\/[a-z0-9-]+$/)
        expect((await getAccountDetail(account.href.split('/')[2]!))!.accountId).toBe(account.id)
      }
      expect(sum(detail.accounts.map(account => account.value))).toBe(Number(detail.value))
      // The history has one series per account that ever held something, and its last month adds up to the class.
      expect(detail.history.at(-1)!.values).toHaveLength(detail.series.length)
      expect(sum(detail.history.at(-1)!.values)).toBe(Number(detail.value))
      if (group.asset !== 'loan') expect(detail.value).toBe(latest.assets[group.asset])
    }
    // The old short links still answer: `bank` is the cash class, `broker` and `company` the primary accounts.
    expect((await getAccountDetail('bank'))!.kind).toBe('class')
    expect((await getAccountDetail('broker'))!.accountId).toBe('acc_isk')
    expect((await getAccountDetail('company'))!.accountId).toBe('acc_konsult')
  })

  // The page redirects (301) whenever `path` is not the address it was asked by: these are the redirects.
  it('old addresses answer with the address the page has now', async () => {
    const path = async (ref: string) => (await getAccountDetail(ref))?.path
    // An account id, as every link carried before slugs.
    expect(await path('acc_isk')).toBe('/accounts/demo-broker-isk')
    expect(await path('acc_old_savings')).toBe('/accounts/old-bank-savings')
    expect(await path('demo-broker-isk')).toBe('/accounts/demo-broker-isk')
    // The class pages moved from /accounts/<class> to /assets/<class>.
    for (const id of ['cash', 'brokerage', 'companies', 'p2p', 'physical', 'crypto', 'liabilities']) expect(await path(id), id).toBe('/assets/' + id)
    expect(await path('bank')).toBe('/assets/cash')
    expect(await path('broker')).toBe('/accounts/demo-broker-isk')
    expect(await path('company')).toBe('/accounts/demo-konsult-ab')
    // /assets/<class> takes class ids only: no account, no old short name.
    expect(await getAssetClass('bank')).toBeNull()
    expect(await getAssetClass('demo-broker-isk')).toBeNull()
    expect(await getAssetClass('__proto__')).toBeNull()
  })

  it('links to the entry screens name the account by its slug', async () => {
    const data = await getData()
    expect(data.accounts.find(account => account.id === 'acc_isk')!.slug).toBe('demo-broker-isk')
    expect(new Set(data.accounts.map(account => account.slug)).size).toBe(data.accounts.length)
  })

  it('a class history keeps the accounts that were closed along the way', async () => {
    const detail = await getAccountDetail('cash') as ClassDetail
    expect([detail.history[0]!.year, detail.history[0]!.month]).toEqual([2013, 1])
    const old = detail.series.findIndex(series => series.label === 'Old Bank · Savings')
    expect(old).toBeGreaterThanOrEqual(0)
    expect(Number(detail.history[0]!.values[old])).toBeGreaterThan(0)
    expect(Number(detail.history.at(-1)!.values[old])).toBe(0)
    expect(detail.accounts.find(account => account.id === 'acc_old_savings')).toMatchObject({ closed: '2019-06', value: '0' })
    // Two accounts are called "Savings": they are told apart by their institution.
    expect(detail.accounts.filter(account => account.name.endsWith('Savings')).map(account => account.name).sort()).toEqual(['Demo Bank · Savings', 'Old Bank · Savings'])
  })

  it('the history of a class by account is what the Overview splits a class into', async () => {
    const [overview, accounts] = await Promise.all([getOverview(), getAccounts()])
    const key = (month: { year: number; month: number }) => `${month.year}-${String(month.month).padStart(2, '0')}`
    for (const asset of KEYS) {
      const id = CLASS_SLUG[asset]
      const [history, page] = [(await getAssetClassHistory(id))!, (await getAssetClass(id))!]
      expect(history.asset).toBe(asset)
      expect(history.path).toBe('/assets/' + id)
      // The accounts are those of the class page: same order, names and colours.
      const named = history.series.filter(series => series.label !== 'Not split by account')
      expect(named.map(({ label, color }) => ({ label, color }))).toEqual(page.series.map(({ label, color }) => ({ label, color })))
      expect(new Set(history.series.map(series => series.color)).size).toBe(history.series.length)
      // Each one leads to its account's page; only what no account explains leads nowhere.
      const hrefs = accounts.groups.find(group => group.id === id)!.accounts.map(row => row.href)
      for (const series of history.series) {
        if (series.label === 'Not split by account') expect(series.href).toBeUndefined()
        else if (series.label.startsWith('Other accounts')) expect(series.href).toBe('/assets/' + id)
        else expect(hrefs).toContain(series.href)
      }
      // One row per month of the Overview's history, and each adds up to the class's column there.
      expect(history.history.map(key)).toEqual(overview.history.map(key))
      history.history.forEach((month, index) => {
        expect(month.values).toHaveLength(history.series.length)
        for (const value of month.values) expect(Number(value)).toBeGreaterThanOrEqual(0)
        expect(sum(month.values), `${id} ${key(month)}`).toBe(Number(overview.history[index]!.assets[asset]))
        expect(month.state).toBe(overview.history[index]!.state)
      })
    }
    // Brokerage: the three accounts open now, largest first, then the two that were closed along the way.
    const brokerage = (await getAssetClassHistory('brokerage'))!
    expect(brokerage.series.map(series => series.label)).toEqual(['ISK', 'KF', 'USD portfolio', 'Fund account', 'Share depot'])
    expect(brokerage.series.map(series => series.href)).toEqual(['/accounts/demo-broker-isk', '/accounts/demo-broker-kf',
      '/accounts/social-trading-usd-portfolio', '/accounts/old-bank-fund-account', '/accounts/demo-broker-share-depot'])
    // Companies: the two companies, each from the month it was started.
    const companies = (await getAssetClassHistory('companies'))!
    expect(companies.series.map(series => series.label)).toEqual(['Exempel Holding AB', 'Demo Konsult AB'])
    const konsult = companies.history.findIndex(month => Number(month.values[1]) > 0)
    expect(key(companies.history[konsult]!)).toBe('2024-09')
  })

  it('the history by account exists for asset classes only', async () => {
    for (const id of ['liabilities', 'bank', 'broker', 'demo-broker-isk', 'nope', '__proto__', 'constructor']) expect(await getAssetClassHistory(id), id).toBeNull()
  })

  it('unknown account ids return null, including prototype keys', async () => {
    expect(await getAccountDetail('nope')).toBeNull()
    expect(await getAccountDetail('constructor')).toBeNull()
    expect(await getAccountDetail('__proto__')).toBeNull()
  })
})

describe('account details', () => {
  it('broker: ISK value, holdings that add up and the ISK tax estimate', async () => {
    const detail = await getAccountDetail('broker') as BrokerDetail
    expect(detail.kind).toBe('broker')
    expect(detail.title).toBe('Demo Broker · ISK')
    expect(detail.value).toBe('1728600')
    expect(detail.history).toHaveLength(PRELUDE_MONTHS + 60)
    near(sum(detail.holdings.map(h => h.value)), 1728600)
    expect(detail.holdings.find(h => h.name === 'Global Index Fund A')!.change).toBeCloseTo(0.482, 6)
    expect(detail.holdings.find(h => h.name === 'Demo Health Corp')!.currency).toBe('USD')
    expect(detail.tax!.label).toBe('ISK tax')
    near(detail.tax!.estimate, 13636.26)
    expect(detail.tax!.quarters.map(q => q.opening)).toEqual(['1426200', '1413400', '1621100', '1698300'])
    expect(detail.accountId).toBe('acc_isk')
  })

  it('broker: the history is split by holding where holdings are on record, in the colours of the table', async () => {
    const detail = await getAccountDetail('acc_isk') as BrokerDetail
    const labels = detail.series.map(series => series.label)
    // The five largest holdings now, the long tail as one, cash, and the months before positions were recorded.
    expect(labels).toEqual(['Global Index Fund A', 'Nordic Index Fund', 'Demo Industri AB', 'Nordtech AB', 'Emerging Markets Fund',
      'Other (4)', 'Cash', 'Total only'])
    expect(new Set(detail.series.map(series => series.color)).size).toBe(detail.series.length)
    const month = (key: string) => detail.history.find(m => `${m.year}-${String(m.month).padStart(2, '0')}` === key)!
    for (const row of detail.history) {
      expect(row.values).toHaveLength(detail.series.length)
      // Every column adds up to the valued figure: holdings explain the total, they never replace it.
      expect(sum(row.values)).toBe(Number(row.value))
      for (const value of row.values) expect(Number(value)).toBeGreaterThanOrEqual(0)
    }
    const undivided = labels.indexOf('Total only'), cash = labels.indexOf('Cash'), other = labels.indexOf('Other (4)')
    // Before June 2023 only the total is known.
    expect(month('2023-05').values[undivided]).toBe(month('2023-05').value)
    expect(sum(month('2023-05').values.slice(0, undivided))).toBe(0)
    expect(month('2023-06').values[undivided]).toBe('0')
    expect(Number(month('2023-06').values[cash])).toBeGreaterThan(0)
    // Demo Skog AB was sold in 2025: it is in no table row, but still part of the earlier columns.
    expect(detail.holdings.some(h => h.name === 'Demo Skog AB')).toBe(false)
    expect(Number(month('2024-06').values[other])).toBeGreaterThan(0)
    // July 2026 has no USD rate of its own: the USD holding is carried at the latest rate before it.
    expect(month('2026-07').values[undivided]).toBe('0')
    // The latest column is the holdings table.
    const latest = detail.history.at(-1)!
    for (const [index, series] of detail.series.entries()) {
      const row = detail.holdings.find(h => h.name === series.label)
      if (!row) continue
      expect(row.color).toBe(series.color)
      near(latest.values[index]!, Number(row.value))
    }
    const tail = detail.holdings.filter(h => !labels.includes(h.name))
    expect(tail.map(h => h.name)).toEqual(['Exempel Fastigheter AB', 'Demo Health Corp', 'Short Bond Fund'])
    for (const row of tail) expect(row.color).toBe(detail.series[other]!.color)
  })

  it('broker: an account without recorded holdings keeps one series, its total', async () => {
    for (const id of ['acc_depot', 'acc_social', 'acc_old_funds']) {
      const detail = await getAccountDetail(id) as BrokerDetail
      expect(detail.series, id).toEqual([{ label: 'Value', color: 'var(--broker)' }])
      expect(detail.holdings, id).toEqual([])
      for (const row of detail.history) expect(row.values, id).toEqual([row.value])
    }
  })

  it('broker: cash is listed only where a cash balance is on record', async () => {
    // The ISK's source reports its cash next to its positions: the rest of the value is cash, and all of it.
    const isk = await getAccountDetail('acc_isk') as BrokerDetail
    const rests = isk.holdings.filter(h => h.rest)
    expect(rests.map(h => [h.name, h.rest])).toEqual([['Cash', 'cash']])
    expect(Number(rests[0]!.value)).toBeGreaterThan(0)
    expect(rests[0]!.units).toBeNull()
    expect(sum(isk.holdings.map(h => h.value))).toBe(Number(isk.value))
    // From June 2023 every month has positions and a cash balance: nothing is left unexplained, so the chart has
    // no remainder, and the months known only by their total end there.
    expect(isk.series.some(series => series.hollow)).toBe(false)
    const undivided = isk.series.findIndex(series => series.label === 'Total only')
    for (const row of isk.history.filter(m => m.year > 2023 || (m.year === 2023 && m.month >= 6))) expect(row.values[undivided]).toBe('0')
    // Market prices of the day: not the price of a trade.
    expect(isk.pricing).toEqual({ from: '2026-11-26', to: '2026-11-26', lastTrade: false })
    for (const row of isk.holdings.filter(h => !h.rest)) expect(row.priced).toBe('2026-11-26')
  })

  it('broker: without a cash balance the rest of the value is not called cash', async () => {
    // The KF's positions were rebuilt from the trades of a file. The only prices are those of the trades, and
    // nothing says how much cash there is: the value beyond the funds at those prices is the price change since
    // then and any cash, and is named so (D-0037). Months before the positions are known only by their total.
    const kf = await getAccountDetail('acc_kf') as BrokerDetail
    expect(kf.holdings.map(h => [h.name, h.rest, h.priced])).toEqual([
      ['Demo World Equity Fund', undefined, '2026-08-14'], ['Demo Nordic Bond Fund', undefined, '2026-10-09'], ['Price change and cash', 'unexplained', undefined],
    ])
    expect(kf.holdings.some(h => h.name === 'Cash')).toBe(false)
    expect(kf.series.map(series => [series.label, series.hollow])).toEqual([['Demo World Equity Fund', undefined], ['Demo Nordic Bond Fund', undefined],
      ['Price change and cash', true], ['Total only', undefined]])
    // A month is the one or the other: the funds with a remainder, or the total alone.
    for (const row of kf.history) expect(Number(row.values[3]) === 0 || sum(row.values.slice(0, 3)) === 0).toBe(true)
    // The prices are the last trades', and the oldest of them is months old: the page says so.
    expect(kf.pricing).toEqual({ from: '2026-08-14', to: '2026-10-09', lastTrade: true })
    const rest = kf.holdings.at(-1)!
    expect(Number(rest.value)).toBeGreaterThan(0)
    expect(rest.color).toBe(kf.series[2]!.color)
    expect(new Set(kf.series.map(series => series.color)).size).toBe(kf.series.length)
    expect(sum(kf.holdings.map(h => h.value))).toBe(Number(kf.value))
    for (const row of kf.history) {
      expect(sum(row.values)).toBe(Number(row.value))
      // Before the file's first month-end only the total is known: the whole column is "Total only".
      if (row.year < 2026 || row.month < 6) expect(row.values.at(-1)).toBe(row.value)
    }
    near(kf.history.at(-1)!.values[2]!, Number(rest.value))
  })

  it('broker: the tax estimate exists only where a schablon rule applies, under the right name', async () => {
    const kf = await getAccountDetail('acc_kf') as BrokerDetail
    expect(kf.tax).toMatchObject({ label: 'KF tax', allowance: '0' })
    expect(Number(kf.tax!.estimate)).toBeGreaterThan(0)
    // A plain brokerage account has no schablon tax: no block at all, rather than a tile of zeros.
    const plain = await getAccountDetail('acc_social') as BrokerDetail
    expect(plain.kind).toBe('broker')
    expect(plain.tax).toBeNull()
  })

  it('crypto: coins add up to the class, and each wallet has its own page', async () => {
    const detail = await getAccountDetail('crypto') as ClassDetail
    expect(detail.kind).toBe('class')
    expect(detail.value).toBe('1033300')
    expect(detail.coins!.map(h => [h.symbol, h.value])).toEqual([['BTC', '743976'], ['ETH', '289324']])
    near(sum(detail.history.at(-1)!.values), 1033300)
    const exchange = await getAccountDetail('acc_exchange') as CryptoDetail
    expect(exchange.kind).toBe('crypto')
    expect(exchange.title).toBe('Demo Exchange · Spot & staking')
    near(sum(exchange.holdings.map(h => h.value)), Number(exchange.value))
    expect(exchange.locations).toHaveLength(1)
    near(sum(exchange.history.at(-1)!.values), Number(exchange.value))
    const wallet = await getAccountDetail('acc_btc_wallet') as CryptoDetail
    expect(wallet.holdings.map(h => h.symbol)).toEqual(['BTC'])
    // The history is split by coin like a broker's by holding, and the table wears the same colours.
    expect(exchange.series.map(series => series.label)).toEqual(['BTC', 'ETH'])
    expect(exchange.holdings.map(h => h.color)).toEqual(exchange.series.map(series => series.color))
    for (const row of exchange.history) expect(row.values).toHaveLength(2)
    expect(wallet.series.map(series => series.label)).toEqual(['BTC'])
    expect(detail.coins!.map(coin => coin.color)).toEqual(['var(--crypto)', 'var(--eth-coin)'])
  })

  it('p2p: loan book statement ties to the valued book', async () => {
    const detail = await getAccountDetail('acc_p2p') as P2PDetail
    expect(detail.kind).toBe('p2p')
    expect(detail.title).toBe('Demo P2P · Loan book')
    // The P2P class is this loan book and the account at a second platform (21 694).
    expect(detail.value).toBe('69606')
    const book = detail.book!
    near(book.balances.find(b => b.isTotal)!.total, 69606)
    // A column per currency the book holds, each in its own currency: kronor first, then EUR and NOK. Only the
    // total is converted, at the rates the page states.
    expect(book).toMatchObject({ base: 'SEK', currencies: ['SEK', 'EUR', 'NOK'] })
    expect(book.fx.map(rate => rate.pair)).toEqual(['EUR/SEK', 'NOK/SEK'])
    for (const row of book.balances) {
      expect(row.amounts).toHaveLength(3)
      near(Number(row.amounts[0]) + Number(row.amounts[1]) * Number(book.fx[0]!.rate) + Number(row.amounts[2]) * Number(book.fx[1]!.rate), Number(row.total))
    }
    expect(book.balances.find(b => b.isTotal)!.amounts.slice(1)).toEqual(['2500', '8000'])
    expect(book.states.map(s => s.value)).toEqual(['56375', '5900', '3700'])
    expect(book.maturity.map(m => m.label)).toEqual(['≤3 months', '3–6 months', '6–12 months', '>12 months'])
    expect(sum(book.maturity.map(m => m.value))).toBe(56375)
    expect(detail.recovery!.steps.map(r => r.event)).toEqual(['Default', 'Recovered · cash', 'Unrecovered · written off'])
    expect(detail.interest).toHaveLength(12)
    // Its value history and money in and out are on the page as well.
    expect(detail.history.at(-1)!.value).toBe(detail.value)
    expect(detail.flows[0]).toEqual({ date: '2026-11-03', type: 'Withdrawal', detail: 'Demo Bank · Savings', amount: '-1500' })
    expect(detail.moved).toEqual({ paidIn: '0', takenOut: '18000' })
  })

  it('p2p: an account followed by its value alone has no loan book, and no zeros in its place', async () => {
    const detail = await getAccountDetail('acc_crowd') as P2PDetail
    expect(detail.kind).toBe('p2p')
    expect(detail.value).toBe('21694')
    expect(detail.book).toBeNull()
    expect(detail.recovery).toBeNull()
    // What is known: the value month by month from the first deposit, the interest it earned, and the money paid in.
    expect(detail.history[0]).toMatchObject({ year: 2024, month: 6, value: '15000' })
    expect(detail.history.at(-1)).toMatchObject({ year: 2026, month: 11, state: 'open', value: '21694' })
    expect(detail.valuedAt).toBe('2026-11-26')
    expect(detail.interest).toHaveLength(12)
    for (const month of detail.interest) expect(Number(month.values[0])).toBeGreaterThan(0)
    expect(sum(detail.interest.map(month => month.values[0]!))).toBe(Number(detail.interestTotal))
    expect(detail.flows.map(flow => [flow.date, flow.type, flow.detail, flow.amount])).toEqual([
      ['2025-08-12', 'Deposit', 'Demo P2P · Loan book', '3000'], ['2024-06-12', 'Deposit', 'Demo P2P · Loan book', '15000'],
    ])
    expect(detail.moved).toEqual({ paidIn: '0', takenOut: '0' })
    // The two accounts are the class.
    const cls = await getAccountDetail('p2p') as ClassDetail
    expect(Number(cls.value)).toBe(91300)
    // An account that closed years ago has nothing but its history.
    const old = await getAccountDetail('acc_old_p2p') as P2PDetail
    expect([old.book, old.recovery, old.interest, old.flows]).toEqual([null, null, [], []])
    expect(old.history.some(month => Number(month.value) > 0)).toBe(true)
  })

  it('broker: money in and out lists what moved, in the reporting currency, and never a zero amount', async () => {
    // The social-trading export also has positions opened, a fee and a dividend of nothing: none is money in or out.
    const social = await getAccountDetail('acc_social') as BrokerDetail
    expect(social.flowsOmitted).toBe(1)
    for (const flow of social.flows) expect(Number(flow.amount)).not.toBe(0)
    expect(social.flows.map(flow => flow.type)).toEqual(['Dividend', 'Dividend', 'Dividend', 'Dividend', 'Deposit', 'Deposit'])
    // Two dividends of one day are one row.
    expect(social.flows[0]).toMatchObject({ date: '2026-09-14', type: 'Dividend', detail: '2 payments' })
    expect(social.flows[1]).toMatchObject({ date: '2026-06-15', detail: 'Demo Health Corp' })
    // Amounts are USD in the export: the page shows them in SEK at the rate of their day.
    const deposit = social.flows.at(-1)!
    expect(deposit).toMatchObject({ date: '2020-09-14', type: 'Deposit', detail: 'Card deposit' })
    expect(Number(deposit.amount)).toBeGreaterThan(3300 * 7)
    // The last twelve months: nothing was paid in, so the whole change is growth.
    const year = social.year!
    expect([year.paidIn, year.takenOut]).toEqual(['0', '0'])
    expect(Number(year.opening) + Number(year.growth)).toBe(Number(social.value))
    // The ISK is paid into every month: opening, deposits and growth add up to the value.
    const isk = await getAccountDetail('acc_isk') as BrokerDetail
    expect(isk.flowsOmitted).toBe(0)
    expect(Number(isk.year!.paidIn)).toBeGreaterThan(0)
    expect(Number(isk.year!.opening) + Number(isk.year!.paidIn) - Number(isk.year!.takenOut) + Number(isk.year!.growth)).toBe(Number(isk.value))
    // An emptied account has no last year to sum up, and no change to show.
    const depot = await getAccountDetail('acc_depot') as BrokerDetail
    expect([depot.year, depot.yearChange, depot.flows]).toEqual([null, null, []])
  })

  it('bank: the summary has the year before, money in and out by month and what the statements cover', async () => {
    const savings = await getAccountDetail('acc_savings') as BankDetail
    expect(savings.accrued).toMatchObject({ amount: '7581' })
    expect(Number(savings.yearAgo)).toBeGreaterThan(0)
    expect(savings.moved).toHaveLength(12)
    expect(savings.moved.at(-1)).toMatchObject({ year: 2026, month: 11 })
    for (const month of savings.moved) expect(Number(month.paidIn) + Number(month.takenOut)).toBeGreaterThan(0)
    expect(savings.statements).toEqual({ from: '2022-01-01', to: '2026-10-31', missing: 0 })
    // The card feed was down in February 2025: that month is not covered by a complete statement.
    const spending = await getAccountDetail('acc_spending') as BankDetail
    expect(spending.statements).toEqual({ from: '2022-01-01', to: '2026-10-31', missing: 1 })
    // A loan: what was paid month by month (a repayment is a movement below zero), and nothing said about
    // statements that do not exist.
    const loan = await getAccountDetail('acc_student_loan') as BankDetail
    expect(loan.statements).toBeUndefined()
    expect(loan.moved.map(month => [month.paidIn, month.takenOut])).toEqual(Array.from({ length: 12 }, () => ['0', '2600']))
    expect(Number(loan.yearAgo) - Number(loan.value)).toBe(12 * 2600)
    const closed = await getAccountDetail('acc_old_savings') as BankDetail
    expect([closed.yearAgo === null || Number(closed.yearAgo) === 0, closed.moved]).toEqual([true, []])
  })

  it('crypto: a cost is shown only when a purchase is on record', async () => {
    // Nothing was ever recorded as moved into the cold wallet: its cost is unknown, not zero.
    const wallet = await getAccountDetail('acc_btc_wallet') as CryptoDetail
    expect(wallet.unrealised).toBeNull()
    expect(wallet.holdings.map(coin => [coin.averageCost, coin.unrealised])).toEqual([[null, null]])
    const exchange = await getAccountDetail('acc_exchange') as CryptoDetail
    expect(exchange.unrealised).not.toBeNull()
    for (const coin of exchange.holdings) expect(Number(coin.averageCost)).toBeGreaterThan(0)
  })

  it('physical: the registers of the accounts value the class at its last review', async () => {
    expect((await getAccountDetail('physical'))!.value).toBe('81500')
    const details = await Promise.all(['acc_rigs', 'acc_camera', 'acc_resale'].map(id => getAccountDetail(id))) as PhysicalDetail[]
    for (const detail of details) expect(detail.kind).toBe('physical')
    expect(sum(details.flatMap(detail => detail.register.map(r => r.value)))).toBe(81500)
    const rigs = details[0]!
    expect(rigs.title).toBe('Mining rigs (3)')
    expect(sum(rigs.register.map(r => r.value))).toBe(Number(rigs.value))
    expect(rigs.register.find(r => r.name === 'RTX 3080 rig')).toMatchObject({ qty: 1, share: 0.5, value: '24530', evidence: true })
    expect(rigs.comps.median).toBe('3400')
    expect(details.flatMap(detail => detail.events).find(e => e.type === 'Sold')).toMatchObject({ amount: '41000', gain: '3000', carrying: '38000' })
  })

  it('cash: the currencies held add up to the class, and a currency never held is not shown', async () => {
    const detail = await getAccountDetail('cash') as ClassDetail
    expect(detail.kind).toBe('class')
    expect(detail.value).toBe('485100')
    // The demo's multi-currency account also has a GBP balance that never held anything.
    expect(detail.currencies!.map(p => p.currency)).toEqual(['SEK', 'EUR', 'USD'])
    expect(sum(detail.currencies!.map(p => p.sek))).toBe(485100)
    expect(detail.currencies!.find(p => p.currency === 'EUR')!.native).toBe('8400.5')
    expect(detail.status).toMatchObject({ tone: 'action', label: 'Login needed · Demo Bank' })
  })

  it('bank: one account shows its own currencies, history and transactions', async () => {
    const buffer = await getAccountDetail('acc_fx_buffer') as BankDetail
    expect(buffer.kind).toBe('bank')
    expect(buffer.title).toBe('Demo Bank · EUR buffer')
    expect(buffer.group).toEqual({ label: 'Cash & savings', anchor: 'cash' })
    expect(buffer.series.map(s => s.label)).toEqual(['SEK', 'EUR', 'USD'])
    expect(buffer.pockets.map(p => p.currency)).toEqual(['SEK', 'EUR', 'USD'])
    expect(sum(buffer.pockets.map(p => p.sek))).toBe(Number(buffer.value))
    // History starts when the account first held something, not when the instance's history starts.
    expect([buffer.history[0]!.year, buffer.history[0]!.month]).toEqual([2020, 4])
    for (const month of buffer.history) expect(month.values).toHaveLength(3)
    const spending = await getAccountDetail('acc_spending') as BankDetail
    expect(spending.series.map(s => s.label)).toEqual(['SEK'])
    expect(spending.movements).toHaveLength(25)
    expect(spending.movementsPeriod).toMatch(/^Latest 25 of \d+$/)
    expect(spending.movements.map(m => m.date)).toEqual([...spending.movements.map(m => m.date)].sort().reverse())
    expect(spending.status.tone).toBe('action')
  })

  it('accrued interest is inside the value and apart from what can be withdrawn (D-0030)', async () => {
    const savings = await getAccountDetail('acc_savings') as BankDetail
    // The value is the whole balance of the statement, as before; the breakdown says what part is not paid out.
    expect(savings.value).toBe('310464')
    expect(savings.accrued).toEqual({ amount: '7581', available: '302883', paidOn: '2026-12-31' })
    expect(Number(savings.accrued!.amount) + Number(savings.accrued!.available)).toBe(Number(savings.value))
    // It adds up through the year the bank pays it for: nothing before January 2026, more every month since.
    const of = (year: number, month: number) => savings.history.find(m => m.year === year && m.month === month)!
    expect(of(2025, 12).accrued).toBeUndefined()
    const year = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(month => Number(of(2026, month).accrued))
    expect(year).toEqual([...year].sort((a, b) => a - b))
    expect(year[0]).toBeGreaterThan(0)
    expect(year.at(-1)).toBe(7581)
    // The columns keep their height: the accrued part is inside the month's value.
    expect(Number(of(2026, 11).values[0])).toBe(310464)
    // An account without accrued interest answers as it always did.
    expect('accrued' in (await getAccountDetail('acc_spending') as BankDetail)).toBe(false)

    const list = (await getAccounts()).groups.find(group => group.asset === 'cash')!
    expect(list.total).toBe('485100')
    expect(list.accounts.filter(row => row.accrued).map(row => [row.name, row.accrued, row.history.at(-1)])).toEqual([['Savings', '7581', '310464']])
    const cash = await getAssetClass('cash') as ClassDetail
    expect(cash).toMatchObject({ value: '485100', accrued: '7581' })
    expect(cash.accounts.filter(row => row.accrued).map(row => row.name)).toEqual(['Demo Bank · Savings'])
    const overview = await getOverview()
    expect(overview.history.at(-1)!.assets.cash).toBe('485100')
    expect(overview.kpis.net).toBe('5317400')
  })

  it('a loan has a page that shows what is owed', async () => {
    const loan = await getAccountDetail('acc_student_loan') as BankDetail
    expect(loan).toMatchObject({ kind: 'bank', liability: true, value: '156600', group: { label: 'Liabilities', anchor: 'liabilities' } })
    expect(Number(loan.history.at(-1)!.values[0])).toBe(156600)
    const closed = await getAccountDetail('acc_old_savings') as BankDetail
    expect(closed.status).toEqual({ tone: null, label: 'Closed · Jun 2019' })
    expect(closed.value).toBe('0')
    expect(closed.pockets).toEqual([])
  })

  it('company: equity bridge from the monthly statements (natural signs)', async () => {
    const detail = await getAccountDetail('company') as CompanyDetail
    expect(detail.kind).toBe('company')
    expect(detail.title).toBe('Demo Konsult AB')
    expect(detail.value).toBe('229000')
    expect(detail.resultYtd).toBe('101000')
    expect(detail.bridge.year.map(step => step.amount)).toEqual(['58000', '70000', '101000', '0', '229000'])
    expect(sum(detail.bridge.life.filter(step => !step.total).map(step => step.amount))).toBe(229000)
    expect(detail.columns).toHaveLength(11)
    const november = detail.results.at(-1)!
    expect([november.revenue, november.costs, november.result]).toEqual(['68000', '46300', '21700'])
    // P&L rows keep the stored signs: expenses are negative and the rows add up to the result.
    const profit = Object.fromEntries(detail.statements.profit.map(row => [row.label, Number(row.values.at(-1))]))
    expect(profit.Expenses).toBe(-46300)
    expect(profit.Revenue + profit.Expenses).toBe(profit['Net result'])
  })
})

describe('cash flow', () => {
  it('reports the fixture savings rate and never shows a missing feed as low spending', async () => {
    const flow = await getCashflow()
    expect(flow.history).toHaveLength(24)
    // Every finished month of the demo is closed: nothing is provisional.
    expect(flow.open).toBe(0)
    expect(flow.history.every(month => month.state !== 'open')).toBe(true)
    expect(flow.basis[0]).toEqual({ label: 'Window', value: '12 closed months' })
    expect(flow.period).toEqual(['Nov 2025', 'Oct 2026'])
    expect(flow.averages.rate).toBeCloseTo(0.5094616639477978, 9)
    near(flow.averages.income, 51083.33, 0.01)
    near(flow.averages.spending, 25058.33, 0.01)
    // Every cash account has a complete statement for the window; February 2025 lacks one for one account (D-0027).
    expect(flow.partial).toBe(0)
    expect(flow.history.filter(month => month.partial).map(month => [month.year, month.month])).toEqual([[2025, 2]])
    expect(flow.basis[1]).toEqual({ label: 'Spending', value: '12 complete months' })
    const february = flow.history.find(m => m.year === 2025 && m.month === 2)!
    expect(february).toMatchObject({
      state: 'closed', spending: '15042', income: '47500', amortization: '2600',
      partial: { covered: 3, accounts: 4, missing: ['Demo Bank · Spending'] },
    })
    expect(flow.tags.flatMap(tag => tag.entries).every(entry => !entry.planned)).toBe(true)
    expect(flow.categories[0]).toMatchObject({ label: 'Housing' })
  })
})

describe('planning and projection', () => {
  it('opens at the last close with the stored assumptions', async () => {
    const [plan, overview] = await Promise.all([getPlanning(), getOverview()])
    expect(plan!.opening).toMatchObject({ year: 2026, month: 10, state: 'closed', index: PRELUDE_MONTHS + 58 })
    expect(plan).toMatchObject({ builtIn: false, flowOpen: 0 })
    expect(plan!.opening.net).toBe(overview.history.at(-2)!.net)
    expect(plan!.target).toBe('9000000')
    expect(plan!.partTime).toMatchObject({ index: PRELUDE_MONTHS + 73, factor: 0.8 })
    expect(plan!.events).toEqual([{ index: PRELUDE_MONTHS + 65, cash: '-110000', physical: '95000' }])
  })

  it('is deterministic and matches the fixture projection', async () => {
    const [first, second] = [await getProjection(), await getProjection()]
    expect(JSON.stringify(first)).toBe(JSON.stringify(second))
    const plan = (await getPlanning())!
    const inputs = { ...plan.defaults, income: Number(plan.defaults.income), spending: Number(plan.defaults.spending) }
    expect(first!.base).toEqual(simulate(plan, inputs, 'base'))
    const reached = Object.fromEntries(Object.entries(first!).map(([kind, path]) => [kind, `${path.independence?.year}-${path.independence?.month}`]))
    expect(reached).toEqual({ base: '2032-7', part: '2033-7', low: '2037-10', high: '2031-6' })
    const fixtureEnd = { base: 21430637.50419036, part: 18828490.969673686, low: 13562757.618556704, high: 29349364.745903715 }
    for (const [kind, end] of Object.entries(fixtureEnd)) {
      expect(Math.abs(first![kind as keyof typeof fixtureEnd].rows.at(-1)!.net / end - 1)).toBeLessThan(1e-4)
    }
    // A rebuilt model from the same database gives the same overview forecast.
    const overview = await getOverview()
    expect((await getOverview()).forecast).toEqual(overview.forecast)
  })
})

describe('data and meta', () => {
  it('lines up coverage with the months and marks the gaps', async () => {
    const [data, meta] = await Promise.all([getData(), getMeta()])
    expect(meta).toEqual({ demo: true, currency: 'SEK', timezone: 'Europe/Stockholm' })
    expect(data.accounts).toHaveLength(24)
    expect(data.months).toHaveLength(PRELUDE_MONTHS + 60)
    for (const account of data.accounts) {
      expect(account.coverage).toHaveLength(data.months.length)
      // A closed account is not part of the open month: there is nothing to fill in for it.
      expect(account.coverage.at(-1)).toBe(account.closed ? 'idle' : 'open')
    }
    expect(data.accounts.filter(a => a.closed).map(a => [a.id, a.closed]).sort()).toEqual([
      ['acc_old_funds', '2018-12'], ['acc_old_p2p', '2021-06'], ['acc_old_savings', '2019-06'], ['acc_youth', '2017-03'],
    ])
    // Closed in March 2017: the months after that, and the months before an account opened, are not gaps.
    const youth = data.accounts.find(a => a.id === 'acc_youth')!
    expect(youth.coverage.slice(-12).every(state => state === 'idle')).toBe(true)
    expect(youth.coverage[0]).toBe('backfill')
    expect(data.accounts.find(a => a.id === 'acc_old_p2p')!.coverage[0]).toBe('idle')
    const p2p = data.accounts.find(a => a.id === 'acc_p2p')!
    expect(p2p.coverage.slice(PRELUDE_MONTHS + 2, PRELUDE_MONTHS + 6)).toEqual(['backfill', 'unknown', 'unknown', 'backfill'])
    expect(data.accounts.find(a => a.name.startsWith('Social trading'))!.coverage[PRELUDE_MONTHS + 55]).toBe('incomplete')
    expect(data.sources.find(s => s.name === 'Demo Bank')).toMatchObject({ state: 'action', action: 'Log in' })
    expect(data.accounts.map(a => a.id)).toContain('acc_isk')
  })

  it('names the month to close next and the accounts that still lack a value for it', async () => {
    const { close, accounts, months } = await getData()
    // The demo is closed through October 2026 and observed in November: nothing is waiting, the open month is not offered.
    // The four closed accounts are not waited for.
    expect(close).toMatchObject({ month: null, latest: '2026-10', waiting: 0, total: accounts.length - 4, valued: accounts.length - 4, missing: [] })
    expect(months.at(-1)).toEqual({ year: 2026, month: 11 })
    expect(close.valued + close.missing.length).toBe(close.total)
    for (const id of close.missing) expect(accounts.some(a => a.id === id)).toBe(true)
  })

  it('rebuilds the same read model from the same rows', async () => {
    const { useDatabase } = await import('../server/services/db')
    const client = await useDatabase()
    const at = new Date('2026-11-27T14:32:00+01:00')
    const [a, b] = [await buildModel(client, at), await buildModel(client, at)]
    expect(a.valuation('2026-11').totals).toEqual(b.valuation('2026-11').totals)
  })
})

// Physical accounts are valued from the asset register and company accounts from their linked company's statements,
// by the same mapping in the read model and in closes, so a close publishes what the detail pages show.
describe('closes and live values use the register and the company statements', () => {
  it('values a past month from the register and the books', async () => {
    const { useDatabase } = await import('../server/services/db')
    const { companyStatement } = await import('@watchfloor/db')
    const client = await useDatabase()
    const model = await buildModel(client, new Date('2026-11-27T14:32:00+01:00'))
    for (const id of ['acc_rigs', 'acc_camera', 'acc_resale']) {
      const valued = model.accountValuation('2026-06', id)!
      expect(valued.components.length, id).toBeGreaterThan(0)
      expect(valued.components.every(c => c.kind === 'asset'), id).toBe(true)
    }
    for (const [accountId, entityId] of [['acc_holding', 'ent_holding'], ['acc_konsult', 'ent_konsult']] as const) {
      const lines = await companyStatement(client.db, entityId, '2026-06', '2026-06')
      const equity = lines.filter(l => l.basAccount.startsWith('20')).reduce((total, l) => total + Number(l.amount), 0)
      expect(Number(model.accountValuation('2026-06', accountId)!.value), accountId).toBe(equity)
    }
  })

  it('publishes the detail pages\' physical and company values when the open month is closed', async () => {
    const { useDatabase } = await import('../server/services/db')
    const { allCloseRevisions } = await import('@watchfloor/db')
    const { closeMonthHandler } = await import('../server/write/close')
    const client = await useDatabase()
    const [physical, holding, konsult] = await Promise.all([
      getAccountDetail('physical'), getAccountDetail('acc_holding'), getAccountDetail('acc_konsult'),
    ])
    const result = await closeMonthHandler({ db: client.db, actor: 'test', params: {}, query: {}, body: { month: '2026-11' },
      now: () => new Date('2026-11-27T14:32:00+01:00') })
    expect(result).toMatchObject({ month: '2026-11', revision: 1 })
    const stored = (await allCloseRevisions(client.db)).filter(r => r.month.startsWith('2026-11')).at(-1)!
    const results = stored.results as { classes: Record<string, number>, valuation: { accounts: { accountId: string, value: string | null,
      components: { kind: string }[], provenance: { statementIds: string[] } }[] } }
    expect(results.classes.physical).toBe(81500)
    expect(results.classes.company).toBe(817800)
    expect(String(results.classes.physical)).toBe(physical!.value)
    const account = (id: string) => results.valuation.accounts.find(a => a.accountId === id)!
    expect(account('acc_rigs').components.every(c => c.kind === 'asset')).toBe(true)
    expect(account('acc_konsult').provenance.statementIds).toEqual(['stmt:ent_konsult:2026-11'])
    expect(Number(account('acc_holding').value)).toBe(Number(holding!.value))
    expect(Number(account('acc_konsult').value)).toBe(Number(konsult!.value))
    // The read model now shows the closed month with the same totals.
    const last = (await getOverview()).history.at(-1)!
    expect(last.state).toBe('closed')
    expect([last.assets.physical, last.assets.company]).toEqual(['81500', '817800'])
  })
})
