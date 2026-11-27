import type {
  AccountDetail, BankDetail, BrokerDetail, CompanyDetail, CryptoDetail, P2PDetail, PhysicalDetail,
  StatementRow,
} from '../../shared/types/dashboard'
import { ACCOUNTS, DATA, KONSULT_EQUITY, LATEST, PREV, YEAR_AGO, type DemoMonth } from './persona'
import { MON } from '../../shared/utils/format'
import { SNAPSHOT, amount, monthKey, period, quote } from './dashboard'

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const round100 = (value: number) => Math.round(value / 100) * 100

/* ── Broker · ISK ─────────────────────────────────────────────────────── */
function broker(): BrokerDetail {
  const positions: [name: string, kind: string, units: number, price: number, change: number, currency?: string][] = [
    ['Global Index Fund A', 'Fund', 1880, 312.48, .482],
    ['Nordic Index Fund', 'Fund', 1557, 188.92, .315],
    ['Demo Industri AB', 'Stock', 840, 246.50, .660],
    ['Nordtech AB', 'Stock', 580, 298, -.083],
    ['Emerging Markets Fund', 'Fund', 980, 141.07, .124],
    ['Exempel Fastigheter AB', 'Stock', 1385, 87.35, .217],
    ['Demo Health Corp', 'Stock', 170, 64.20, .359, 'USD'],
    ['Short Bond Fund', 'Fund', 655, 104.66, .031],
  ]
  const value = LATEST.isk.value
  const holdings: BrokerDetail['holdings'] = positions.map(([name, kind, units, price, change, currency]) => {
    const marketValue = units * price * (currency ? quote(currency) : 1)
    return { name, kind, units: amount(units), price: amount(price), currency, value: amount(marketValue),
      share: marketValue / value, change }
  })
  const cash = value - sum(holdings.map(h => Number(h.value)))
  holdings.push({ name: 'Cash', units: null, price: null, value: amount(cash), share: cash / value, change: null })

  const year = DATA.filter(({ y }) => y === LATEST.y)
  // Quarter-open values are the preceding closes. Deposits stop at the current snapshot.
  const quarters = [0, 3, 6, 9].map((start, index) => ({
    label: 'Q' + (index + 1),
    opening: DATA[year[start]!.i - 1]!.isk.value,
    deposits: sum(year.slice(start, start + 3).map(({ isk }) => isk.deposit)),
  }))
  // One synthetic holder and one ISK. The shared allowance is applied to the ISK first.
  const base = sum(quarters.map(q => q.opening + q.deposits)) / 4
  const allowance = 300_000, schablonRate = .0355, taxRate = .30
  return {
    id: 'broker', kind: 'broker', title: 'Demo Broker · ISK',
    group: { label: 'Brokerage', anchor: 'brokerage' },
    status: { tone: 'ok', label: 'Demo Broker · API', snapshot: '2026-11-27T14:20:00+01:00' },
    value: amount(value), yearChange: value / YEAR_AGO.isk.value - 1,
    history: DATA.map(d => ({ ...period(d), value: amount(d.isk.value), deposits: amount(d.isk.deposit) })),
    holdings,
    tax: {
      year: LATEST.y, estimate: amount(Math.max(0, base - allowance) * schablonRate * taxRate),
      quarters: quarters.map(q => ({ label: q.label, opening: amount(q.opening), deposits: amount(q.deposits) })),
      base: amount(base), allowance: amount(allowance), schablonRate, taxRate,
    },
    flows: [
      { date: '25 Nov', type: 'Deposit', detail: 'Demo Bank · Savings', amount: amount(LATEST.isk.deposit) },
      { date: '25 Nov', type: 'Buy', detail: 'Global Index Fund A', amount: amount(-4400) },
      { date: '25 Nov', type: 'Buy', detail: 'Nordic Index Fund', amount: amount(-2200) },
      { date: '18 Nov', type: 'Dividend', detail: 'Demo Industri AB', amount: amount(3150) },
      { date: '27 Oct', type: 'Deposit', detail: 'Demo Bank · Savings', amount: amount(PREV.isk.deposit) },
    ],
  }
}

/* ── Crypto ───────────────────────────────────────────────────────────── */
function crypto(): CryptoDetail {
  const total = LATEST.v.crypto
  const [[exchangeName, exchangeShare], [, btcWalletShare], [, ethWalletShare]] =
    ACCOUNTS.crypto as [[string, number, number], [string, number, number], [string, number, number]]
  const exchange = Math.round(total * exchangeShare)
  const bitcoinWallet = Math.round(total * btcWalletShare), evmWallet = Math.round(total * ethWalletShare)
  const bitcoin = Math.round(total * .72)
  // Coin quantities, cost bases and the historical coin split are synthetic.
  const coins = [
    { symbol: 'BTC', name: 'Bitcoin', price: quote('BTC'), average: 536000, value: bitcoin, wallet: bitcoinWallet, custody: 'BTC address' },
    { symbol: 'ETH', name: 'Ether', price: quote('ETH'), average: 21100, value: total - bitcoin, wallet: evmWallet, custody: 'EVM wallet' },
  ]
  const gain = (coin: typeof coins[number]) => Math.round(coin.value * (1 - coin.average / coin.price))
  return {
    id: 'crypto', kind: 'crypto', title: 'Digital portfolio',
    group: { label: 'Crypto', anchor: 'crypto' },
    status: { tone: 'ok', label: 'Current', snapshot: SNAPSHOT },
    value: amount(total), unrealised: amount(sum(coins.map(gain))),
    series: [{ label: 'BTC', color: 'var(--crypto)' }, { label: 'ETH', color: 'var(--eth-coin)' }],
    history: DATA.map((month) => {
      const share = .72 + .055 * Math.sin((month.i - LATEST.i) / 7)
      const btc = Math.round(month.v.crypto * share)
      return { ...period(month), values: [amount(btc), amount(month.v.crypto - btc)] }
    }),
    holdings: coins.map(coin => ({
      symbol: coin.symbol, name: coin.name, units: amount(coin.value / coin.price), price: amount(coin.price),
      value: amount(coin.value), share: coin.value / total, averageCost: amount(coin.average),
      unrealised: amount(gain(coin)),
      locations: ([[exchangeName, coin.value - coin.wallet], [coin.custody, coin.wallet]] as const).map(([name, value]) =>
        ({ name, units: amount(value / coin.price), value: amount(value), share: value / total })),
    })),
    locations: [
      { name: exchangeName, channel: 'Exchange · Spot', value: amount(exchange), icon: 'exchange', freshness: 'ok', age: '4 min' },
      { name: 'BTC address', channel: 'Cold wallet · Read on-chain', value: amount(bitcoinWallet), icon: 'btc', freshness: 'ok', age: '4 min' },
      { name: 'EVM wallet', channel: 'Cold wallet · Read on-chain', value: amount(evmWallet), icon: 'evm', freshness: 'ok', age: '4 min' },
    ],
    movementsPeriod: 'Nov 2026',
    movements: [
      { date: '26 Nov', type: 'Transfer', route: 'Exchange → BTC address', quantity: '0.012 BTC' },
      { date: '18 Nov', type: 'Buy', route: 'Exchange · 2 500 SEK', quantity: '+0.0026 BTC' },
      { date: '09 Nov', type: 'Transfer', route: 'EVM wallet → Exchange', quantity: '0.40 ETH' },
    ],
  }
}

/* ── P2P loan book ────────────────────────────────────────────────────── */
function p2p(): P2PDetail {
  // Synthetic statement and a separate impairment schedule. Claim 07 was written off in July 2023.
  const fx = quote('EUR')
  const rows: [label: string, sek: number, eur: number][] = [
    ['Uninvested cash', 4590, 250],
    ['Principal', 63000, 2250],
    ['Impairment', -3700, 0],
  ]
  const toSEK = ([, sek, eur]: [string, number, number]) => Math.round(sek + eur * fx)
  const net: [string, number, number] = ['Book value', sum(rows.map(r => r[1])), sum(rows.map(r => r[2]))]
  if (toSEK(net) !== LATEST.v.p2p) throw new Error('Loan book differs from the overview')
  const late = 5900, inDefault = 3700
  const performing = toSEK(rows[1]!) - late - inDefault
  const writtenOff = 9500, recovered = 2300
  const interest = DATA.slice(-12).map(month => ({
    ...period(month), values: [amount(Math.round(DATA[month.i - 1]!.v.p2p * .0065))],
  }))
  return {
    id: 'p2p', kind: 'p2p', title: 'Demo P2P',
    group: { label: 'P2P', anchor: 'p2p' },
    status: { tone: 'stale', label: 'Stale · statement', snapshot: '2026-11-23T17:00:00+01:00' },
    value: amount(toSEK(net)), liquid: amount(toSEK(rows[0]!)), overdue: amount(late + inDefault),
    fx: { pair: 'EUR/SEK', rate: amount(fx) },
    interestPeriod: 'Dec ’25 – Nov ’26 · SEK',
    interestTotal: amount(sum(interest.map(entry => Number(entry.values[0])))), interest,
    balances: [...rows, net].map(row => ({
      label: row[0], sek: amount(row[1]), eur: amount(row[2]), total: amount(toSEK(row)), isTotal: row === net || undefined,
    })),
    maturity: [
      { label: '≤3 months', value: amount(28800) }, { label: '3–6 months', value: amount(25600) },
      { label: '6–12 months', value: amount(17200) }, { label: '>12 months', value: amount(performing - 71600) },
    ],
    states: [
      { label: 'Performing', value: amount(performing), tone: 'performing' },
      { label: 'Late', value: amount(late), tone: 'late' },
      { label: 'Default', value: amount(inDefault), tone: 'default' },
    ],
    recovered: amount(recovered), claim: 'Demo claim 07 · SEK',
    recovery: [
      { date: '2023-07', event: 'Default', amount: amount(writtenOff), tone: 'default' },
      { date: '2026-10', event: 'Recovered · cash', amount: amount(recovered), signed: true, tone: 'recovered' },
      { date: '2026-11', event: 'Unrecovered · written off', amount: amount(writtenOff - recovered), tone: 'written-off' },
    ],
  }
}

/* ── Physical assets ──────────────────────────────────────────────────── */
function physical(): PhysicalDetail {
  // Synthetic sale evidence. GPU prices are per whole unit.
  const comps: [date: string, platform: string, price: number][] = [
    ['2026-11-02', 'Demo Auction', 3600],
    ['2026-10-28', 'Demo Classifieds', 3400],
    ['2026-10-24', 'Demo Market', 3200],
  ]
  const median = comps.map(([, , price]) => price).sort((a, b) => a - b)[Math.floor(comps.length / 2)]!
  // Cost and value describe the whole lot. The register reports the owner's share.
  const assets = [
    { name: 'RTX 3070 rig', qty: 2, share: .5, bought: '2023-08-18', cost: 172000, value: 52000, method: 'Straight-line' },
    { name: 'RTX 3080 rig', qty: 1, share: .5, bought: '2024-02-09', cost: 172000, value: 12 * median + 8260, method: 'Comps' },
    { name: 'Camera kit', qty: 1, share: 1, bought: '2021-05-21', cost: 27000, value: 14500, method: 'Manual' },
    { name: 'Audio kit', qty: 1, share: 1, bought: '2021-08-12', cost: 14000, value: 5875, method: 'Straight-line' },
    { name: 'Resale stock', qty: 4, share: 1, bought: '2021-11-05', cost: 16000, value: 10595, method: 'Manual' },
  ]
  const rig3070 = assets[0]!, rig3080 = assets[1]!
  const sold = { bought: rig3080.bought, retired: '2025-12-12', cost: 76000, share: .5 }
  const stolen = { bought: '2021-06-10', retired: '2026-04-09', cost: 8000, share: 1 }
  const proceeds = 41000, carrying = 38000, claim = 1200
  const held: { bought: string; retired?: string; cost: number; share: number }[] = [...assets, sold, stolen]
  const costAt = (month: string) => sum(held
    .filter(({ bought, retired }) => bought.slice(0, 7) <= month && (!retired || retired.slice(0, 7) > month))
    .map(({ cost, share }) => cost * share))
  const events: PhysicalDetail['events'] = [
    { date: '2026-05-06', type: 'Settled', item: 'Insurance', amount: amount(claim), signed: true, tone: 'credit' },
    { date: '2026-04-17', type: 'Claimed', item: 'Insurance', amount: amount(claim) },
    { date: stolen.retired, type: 'Write-off', item: 'Lens · Theft', amount: amount(-1600), signed: true, tone: 'loss' },
    { date: sold.retired, type: 'Sold', item: 'RTX 3080 rig', amount: amount(proceeds), gain: amount(proceeds - carrying), carrying: amount(carrying) },
    { date: rig3080.bought, type: 'Bought', item: 'RTX 3080 rigs ×2', amount: amount(rig3080.cost * rig3080.share + sold.cost * sold.share) },
    { date: rig3070.bought, type: 'Bought', item: 'RTX 3070 rigs ×2', amount: amount(rig3070.cost * rig3070.share) },
  ]
  const value = sum(assets.map(asset => asset.value * asset.share))
  if (value !== LATEST.v.physical) throw new Error('Physical register diverges from the overview')
  return {
    id: 'physical', kind: 'physical', title: 'Equipment',
    group: { label: 'Physical', anchor: 'physical' },
    status: { tone: null, label: 'Manual', snapshot: SNAPSHOT },
    value: amount(value), cost: amount(costAt(monthKey(LATEST))),
    history: DATA.map(month => ({
      ...period(month), value: amount(month.v.physical), cost: amount(costAt(monthKey(month))),
      events: events.filter(({ date }) => date.slice(0, 7) === monthKey(month))
        .map(({ type, amount: figure, signed }) => ({ type, amount: figure, signed })),
    })),
    register: assets.map(({ name, qty, share, bought, cost, method, value: worth }) => ({
      name, qty, share, bought, cost: amount(cost * share), method, evidence: method === 'Comps' || undefined,
      value: amount(worth * share),
    })),
    events,
    comps: {
      label: 'RTX 3080 · SEK/GPU', median: amount(median),
      rows: comps.map(([date, platform, price]) => ({ date, platform, price: amount(price) })),
    },
  }
}

/* ── Bank ─────────────────────────────────────────────────────────────── */
function bank(): BankDetail {
  // Synthetic pockets for the Demo Bank roll-up. SEK carries the rounding residual.
  const inSek = (fx: number, native: number) => Math.round(fx * native)
  const foreign = [
    { currency: 'EUR', fx: quote('EUR'), native: 8400.50, color: '#608d80' },
    { currency: 'USD', fx: quote('USD'), native: 2640.25, color: '#a8bfb7' },
  ]
  const foreignTotal = sum(foreign.map(pocket => inSek(pocket.fx, pocket.native)))
  const pockets = [{ currency: 'SEK', fx: 1, native: LATEST.v.cash - foreignTotal, color: 'var(--cash)' }, ...foreign]
    .map(pocket => ({ ...pocket, sek: inSek(pocket.fx, pocket.native) }))
  const fxOf = Object.fromEntries(pockets.map(({ currency, fx }) => [currency, fx]))
  const interest = [740, 630, 681, 667, 694, 705, 748, 779, 807, 788, 601]
  const movements: [date: string, name: string, type: string, currency: string, native: number][] = [
    ['2026-11-18', 'Groceries', 'Card', 'SEK', -684],
    ['2026-11-17', 'Demo Broker · ISK', 'Transfer', 'SEK', -8500],
    ['2026-11-16', 'Rail', 'Card', 'EUR', -54.90],
    ['2026-11-14', 'Savings', 'Interest', 'SEK', interest.at(-1)!],
    ['2026-11-13', 'Demo Exchange', 'Transfer', 'USD', 320.50],
    ['2026-11-12', 'Refund', 'Credit', 'SEK', 538],
  ]
  const history = (month: DemoMonth) => {
    const value = month.v.cash
    if (month === LATEST) return pockets.map(({ sek }) => sek)
    const eur = Math.round(value * (.19 + Math.sin(month.i / 6) * .025))
    const usd = Math.round(value * (.055 + Math.cos(month.i / 5) * .012))
    return [value - eur - usd, eur, usd]
  }
  return {
    id: 'bank', kind: 'bank', title: 'Demo Bank',
    group: { label: 'Cash & savings', anchor: 'cash' },
    // A required BankID login is separate from the PSD2 consent expiry.
    status: { tone: 'action', label: 'BankID · Required', consent: { label: 'PSD2', expires: '2026-12-20', daysLeft: 23 } },
    value: amount(sum(pockets.map(pocket => pocket.sek))), interestYtd: amount(sum(interest)),
    heldAt: '2026-11-18',
    pockets: pockets.map(({ currency, native, fx, sek, color }) =>
      ({ currency, native: amount(native), fx: amount(fx), sek: amount(sek), color })),
    history: DATA.map(month => ({
      ...period(month), state: month === LATEST ? 'open' : 'closed', values: history(month).map(amount),
    })),
    movementsPeriod: 'November',
    movements: movements.map(([date, name, type, currency, native]) => ({
      date, name, type, currency, native: amount(native), sek: amount(inSek(fxOf[currency]!, native)),
      transfer: type === 'Transfer' || undefined,
    })),
  }
}

/* ── Company ──────────────────────────────────────────────────────────── */
function company(): CompanyDetail {
  // Demo Konsult AB monthly books. Index 0 is the opening balance. All totals are derived.
  const REVENUE = [36100, 38400, 41900, 45200, 60800, 58100, 66300, 23700, 57400, 71900, 78300, 68000]
  const COSTS = [0, 47300, 46100, 48400, 48900, 47200, 51800, 30600, 45300, 47900, 49200, 46300]
  const LIABILITIES = [41200, 44300, 42800, 46100, 51700, 49600, 54900, 38200, 48700, 55800, 57900, 53600]
  const EQUIPMENT = [30000, 28000, 26000, 60000, 58000, 56000, 54000, 52000, 50000, 48000, 46000, 44000]
  const SAVINGS = [0, 0, 0, 0, 0, 0, 50000, 50000, 50000, 50000, 100000, 100000]
  const CAPITAL = 25000, LOSSES = -67000
  const books = REVENUE.map(() => ({} as Record<string, number>))
  let ytd = 0
  REVENUE.forEach((revenue, m) => {
    const costs = COSTS[m]!, result = m ? revenue - costs : 0
    ytd += result
    const contributions = m >= 3 ? 170000 : 100000
    const equity = CAPITAL + contributions + LOSSES + ytd
    const liabilities = LIABILITIES[m]!, payables = round100(liabilities * .35), tax = round100(liabilities * .38)
    const assets = equity + liabilities, equipment = EQUIPMENT[m]!, receivables = round100(revenue * .7) + 6200
    const cash = assets - equipment - receivables, savings = SAVINGS[m]!
    const personnel = round100(costs * .62), depreciation = m ? 2000 : 0
    books[m] = {
      revenue, costs, result, ytd, contributions, equity, liabilities, payables, tax, assets, equipment,
      receivables, cash, savings, accruals: liabilities - payables - tax, bank: cash - savings, personnel,
      depreciation, external: costs - personnel - depreciation, capital: CAPITAL, losses: LOSSES,
    }
  })
  const close = books.at(-1)!, opening = books[0]!, months = books.slice(1)
  if (close.equity !== KONSULT_EQUITY) throw new Error('Company books diverge from the demo persona')
  type Pick = (book: Record<string, number>) => number
  type Spec = [label: string, value: Pick, children?: [string, Pick][] | null, total?: boolean]
  const row = ([label, value, children, total]: Spec): StatementRow => ({
    label, values: months.map(book => amount(value(book))), total: total || undefined,
    children: children?.map(([name, pick]) => ({ label: name, values: months.map(book => amount(pick(book))) })),
  })
  const balance: Spec[] = [
    ['Fixed assets', b => b.equipment!],
    ['Receivables', b => b.receivables!],
    ['Cash & bank', b => b.cash!, [['Operating account', b => b.bank!], ['Savings account', b => b.savings!]]],
    ['Total assets', b => b.assets!, null, true],
    ['Book equity', b => b.equity!, [
      ['Share capital', b => b.capital!], ['Contributions', b => b.contributions!],
      ['Prior losses', b => b.losses!], ['Result YTD', b => b.ytd!],
    ]],
    ['Liabilities', b => b.liabilities!, [['Payables', b => b.payables!], ['Tax & fees', b => b.tax!], ['Accrued costs', b => b.accruals!]]],
    ['Equity & liabilities', b => b.equity! + b.liabilities!, null, true],
  ]
  const profit: Spec[] = [
    ['Revenue', b => b.revenue!],
    ['Expenses', b => -b.costs!, [
      ['Personnel', b => -b.personnel!], ['External costs', b => -b.external!], ['Depreciation', b => -b.depreciation!],
    ]],
    ['Net result', b => b.result!, null, true],
    ['Result YTD', b => b.ytd!, null, true],
  ]
  const closing = { label: 'Closing', amount: amount(close.equity!), total: true }
  return {
    id: 'company', kind: 'company', title: 'Demo Konsult AB',
    group: { label: 'Companies', anchor: 'companies' },
    status: { tone: 'stale', label: 'Preliminary', snapshot: SNAPSHOT },
    value: amount(close.equity!), year: LATEST.y, resultYtd: amount(close.ytd!),
    ownership: 1, netShare: close.equity! / LATEST.net,
    bridge: {
      year: [
        { label: 'Opening', amount: amount(opening.equity!), total: true },
        { label: 'Paid in', amount: amount(close.contributions! - opening.contributions!) },
        { label: 'Result', amount: amount(close.ytd!) },
        { label: 'Dividends', amount: amount(0) },
        closing,
      ],
      life: [
        { label: 'Capital', amount: amount(CAPITAL) },
        { label: 'Paid in', amount: amount(close.contributions!) },
        { label: 'Losses', amount: amount(LOSSES) },
        { label: 'Result', amount: amount(close.ytd!) },
        { label: 'Dividends', amount: amount(0) },
        closing,
      ],
    },
    columns: MON.slice(0, months.length),
    results: months.map((book, index) => ({
      label: MON[index]!, revenue: amount(book.revenue!), costs: amount(book.costs!), result: amount(book.result!),
    })),
    statements: { balance: balance.map(row), profit: profit.map(row) },
  }
}

const builders: Record<string, () => AccountDetail> = { broker, crypto, p2p, physical, bank, company }
const cache = new Map<string, AccountDetail>()

export function accountDetail(id: string): AccountDetail | null {
  if (!Object.hasOwn(builders, id)) return null
  if (!cache.has(id)) cache.set(id, builders[id]!())
  return cache.get(id)!
}
