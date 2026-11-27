// Exact port of buildDemoData() in design/src/base.js: one invented person, 60 month-ends
// (Dec 2021 - Nov 2026) in SEK. Every figure, name and rate is invented. Keep the arithmetic and
// the order of RNG calls identical, or the class totals stop matching the rev5 mockups.

export const AMORT = 2600
export const N_MONTHS = 60
export type ClassKey = 'cash' | 'broker' | 'company' | 'p2p' | 'physical' | 'crypto'
export const CLASS_KEYS: ClassKey[] = ['cash', 'broker', 'company', 'p2p', 'physical', 'crypto']

export interface PersonaMonth {
  i: number
  /** Calendar year and 0-based month (0 = January). */
  y: number
  m: number
  /** YYYY-MM */
  key: string
  v: Record<ClassKey, number>
  /** Broker value before the July 2026 missing-FX adjustment shown in the mockup. */
  brokerFull: number
  total: number
  loan: number
  net: number
  contribution: number
  flow: null | { salary: number, other: number, dividend: number, spend: number, amort: number, income: number, saved: number }
  isk: { value: number, deposit: number, cumDep: number }
  /** Monthly fund purchase and crypto DCA, in SEK, for the movement generator. */
  buy: number
  dca: number
  cryptoSale: number
  sweep: number
  p2pWindDown: number
  companyProfit: number
  state: 'backfill' | 'closed' | 'open' | 'unknown' | 'incomplete'
  gap: null | { key: ClassKey, why: string }
  revised: boolean
}

/** mulberry32, as in base.js. */
export function mulberry32(start: number) {
  let seed = start
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}

// Invented index paths, Dec 2021 = 1.00.
export const CRYPTO_INDEX = [1.00,
  .83, .88, .97, .82, .62, .40, .46, .41, .40, .42, .34, .33,
  .46, .47, .57, .59, .55, .61, .59, .52, .54, .69, .76, .86,
  .86, 1.22, 1.42, 1.22, 1.36, 1.26, 1.30, 1.18, 1.27, 1.41, 1.93, 1.88,
  2.05, 1.69, 1.65, 1.88, 2.08, 2.14, 2.31, 2.16, 2.26, 2.19, 1.80, 1.74,
  1.66, 1.52, 1.60, 1.78, 1.95, 1.88, 2.04, 2.21, 2.12, 2.30, 2.38]
export const EQUITY_INDEX = [1.00,
  .94, .92, .95, .91, .90, .84, .90, .87, .80, .84, .89, .86,
  .91, .90, .92, .93, .93, .97, .99, .97, .93, .91, .98, 1.02,
  1.03, 1.07, 1.10, 1.07, 1.11, 1.13, 1.14, 1.16, 1.18, 1.16, 1.20, 1.19,
  1.23, 1.22, 1.16, 1.10, 1.17, 1.21, 1.24, 1.26, 1.30, 1.33, 1.33, 1.35,
  1.37, 1.36, 1.32, 1.35, 1.39, 1.41, 1.40, 1.43, 1.46, 1.45, 1.48]

export function buildPersona(): PersonaMonth[] {
  const rnd = mulberry32(20211231)
  const jit = (amp: number) => (rnd() - 0.5) * 2 * amp
  const r100 = (x: number) => Math.round(x / 100) * 100
  const months: PersonaMonth[] = []
  let cash = 268000, brokerUnits = 512000, cryptoUnits = 655000, p2p = 96000, company = 186000, physical = 58000
  let loan = 310000, iskDep = 262000
  for (let i = 0; i < N_MONTHS; i++) {
    const y = 2021 + Math.floor((i + 11) / 12), m = (i + 11) % 12
    let contribution = 0, iskIn = 0, buy = 0, dca = 0, cryptoSale = 0, sweep = 0, p2pWindDown = 0, companyProfit = 0
    let flow: PersonaMonth['flow'] = null
    if (i > 0) {
      const yearIdx = y - 2022
      contribution = Math.round((13500 + yearIdx * 1900 + jit(4500)) / 100) * 100
      const extra = (m === 5 || m === 11) ? 9000 : 0
      contribution += extra
      cash += contribution
      buy = 7000 + yearIdx * 1000
      cash -= buy; brokerUnits += buy / EQUITY_INDEX[i]!; iskIn = Math.round(buy * 0.6 / 100) * 100
      dca = 2500; cash -= dca; cryptoUnits += dca / CRYPTO_INDEX[i]!
      p2p *= 1.0065
      if (y === 2023 && m === 6) p2p -= 9500
      if (y >= 2025) { const out = Math.min(p2p, 1500); p2p -= out; cash += out; p2pWindDown = out }
      const profit = [10500, 14500, 19500, 23500, 27000][yearIdx]!
      companyProfit = profit * (0.55 + rnd() * 0.9)
      company += companyProfit
      let dividend = 0
      if (m === 3) { const div = [66000, 78000, 98000, 118000, 138000][yearIdx]!; company -= div; dividend = div * 0.8; cash += dividend }
      if (y === 2024 && m === 8) { company += 25000; cash -= 25000 }
      physical *= 0.978
      if (y === 2023 && m === 7) { physical += 86000; cash -= 86000 }
      if (y === 2024 && m === 1) { physical += 124000; cash -= 124000 }
      if (y === 2025 && m === 11) { physical -= 38000; cash += 41000 }
      if ((y === 2024 && m === 2) || (y === 2025 && m === 0) || (y === 2025 && m === 6)) {
        const sold = cryptoUnits * 0.2; cryptoUnits -= sold; cryptoSale = sold * CRYPTO_INDEX[i]! * 0.97; cash += cryptoSale
      }
      if (cash > 520000) { sweep = 150000; cash -= sweep; brokerUnits += sweep / EQUITY_INDEX[i]!; iskIn += sweep * 0.6 }
      cash += jit(7000)
      loan -= AMORT; iskDep += iskIn
      const salary = 40000 + yearIdx * 2500
      const spend = salary + extra - contribution - AMORT
      flow = { salary, other: extra, dividend, spend, amort: AMORT, income: salary + extra, saved: salary + extra - spend }
    }
    const v: Record<ClassKey, number> = { cash: r100(cash), broker: r100(brokerUnits * EQUITY_INDEX[i]!), company: r100(company),
      p2p: r100(p2p), physical: r100(physical), crypto: r100(cryptoUnits * CRYPTO_INDEX[i]!) }
    const brokerFull = v.broker
    const isk = { value: r100(v.broker * (i === N_MONTHS - 1 ? 0.583 : 0.585)), deposit: iskIn, cumDep: iskDep }
    let state: PersonaMonth['state'] = i === N_MONTHS - 1 ? 'open' : (i <= 18 ? 'backfill' : 'closed')
    let gap: PersonaMonth['gap'] = null
    if (i === 3 || i === 4) { gap = { key: 'p2p', why: 'no statement found for this month' }; v.p2p = 0; state = 'unknown' }
    if (i === 55) { gap = { key: 'broker', why: 'no USD/SEK rate at month-end' }; v.broker = r100(v.broker * 0.853); state = 'incomplete' }
    const total = v.cash + v.broker + v.company + v.p2p + v.physical + v.crypto
    months.push({ i, y, m, key: `${y}-${String(m + 1).padStart(2, '0')}`, v, brokerFull, total, loan, net: total - loan, contribution,
      flow, isk, buy, dca, cryptoSale, sweep, p2pWindDown, companyProfit, state, gap, revised: i === 51 })
  }
  return months
}

/** Account split of each class: [name, share now, share at last close], as ACCOUNTS in base.js. */
export const ACCOUNT_SHARES: Record<ClassKey, [string, number, number][]> = {
  cash: [['spending', .11, .13], ['savings', .64, .63], ['fx_buffer', .25, .24]],
  broker: [['isk', .583, .585], ['kf', .27, .268], ['social', .147, .147]],
  company: [['holding', .72, .725], ['konsult', .28, .275]],
  p2p: [['p2p', 1, 1]],
  physical: [['rigs', .62, .625], ['camera', .25, .245], ['resale', .13, .13]],
  crypto: [['exchange', .30, .33], ['btc_wallet', .56, .54], ['eth_wallet', .14, .13]],
}

/** Per-account SEK values for a class and month, mirroring balances() in design/rev5/accounts.js. */
export function splitClass(key: ClassKey, month: PersonaMonth, latest: boolean, total = month.v[key]): number[] {
  const values = ACCOUNT_SHARES[key].map(([, now, close]) => Math.round(total * (latest ? now : close)))
  let remainder = values.length - 1
  if (key === 'broker') { values[0] = month.isk.value; remainder = 1 }
  values[remainder]! += total - values.reduce((sum, value) => sum + value, 0)
  return values
}

/** Reference quotes at the latest month-end (REFERENCE in base.js). */
export const LATEST_QUOTES = { EUR: 10.964, USD: 9.482, BTC: 968400, ETH: 33120 }
