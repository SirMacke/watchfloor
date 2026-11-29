// The demo person's earlier years: the 107 month-ends from Jan 2013 to Nov 2021, before the 60 persona
// months. Every figure is invented. Each account follows a few anchor points with straight lines between
// them and a small fixed ripple, so the same rows come out on every run. Accounts that were emptied or
// closed along the way end in an explicit zero; they are what the Accounts page folds away.
import type { ClassKey } from './persona'

export const PRELUDE_MONTHS = 107
const START_YEAR = 2013

type Anchor = [month: string, value: number]
interface Path {
  /** Account key in `ACCOUNTS` (dataset.ts). */
  key: string
  cls: ClassKey | 'liability'
  anchors: Anchor[]
  /** First month-end with a recorded zero balance: the account was emptied (and perhaps closed) after its last anchor. */
  zeroFrom?: string
}

const PATHS: Path[] = [
  // Cash
  { key: 'youth', cls: 'cash', anchors: [['2013-01', 31000], ['2015-01', 52000], ['2016-08', 61000], ['2017-01', 58000], ['2017-02', 9000]], zeroFrom: '2017-03' },
  { key: 'old_savings', cls: 'cash', anchors: [['2013-01', 6000], ['2016-01', 58000], ['2018-01', 96000], ['2019-04', 104000], ['2019-05', 20000]], zeroFrom: '2019-06' },
  { key: 'spending', cls: 'cash', anchors: [['2016-08', 9000], ['2018-01', 21000], ['2020-01', 28000], ['2021-11', 33500]] },
  { key: 'savings', cls: 'cash', anchors: [['2017-02', 52000], ['2019-05', 78000], ['2019-07', 166000], ['2020-03', 174000], ['2020-04', 132000], ['2021-11', 166000]] },
  { key: 'travel', cls: 'cash', anchors: [['2018-04', 5000], ['2019-06', 14000], ['2020-03', 2000]], zeroFrom: '2020-04' },
  { key: 'fx_buffer', cls: 'cash', anchors: [['2020-04', 40000], ['2021-11', 63000]] },
  // Brokerage
  { key: 'old_funds', cls: 'broker', anchors: [['2014-03', 5000], ['2016-01', 48000], ['2017-05', 90000], ['2018-10', 122000], ['2018-11', 30000]], zeroFrom: '2018-12' },
  { key: 'depot', cls: 'broker', anchors: [['2017-05', 12000], ['2018-06', 31000], ['2018-12', 24000]], zeroFrom: '2019-01' },
  { key: 'isk', cls: 'broker', anchors: [['2017-05', 20000], ['2018-10', 58000], ['2019-01', 172000], ['2020-02', 228000], ['2020-03', 181000], ['2021-11', 296000]] },
  { key: 'kf', cls: 'broker', anchors: [['2019-01', 15000], ['2020-02', 58000], ['2020-03', 47000], ['2021-11', 134000]] },
  { key: 'social', cls: 'broker', anchors: [['2020-09', 30000], ['2021-11', 74000]] },
  // Companies and P2P
  { key: 'holding', cls: 'company', anchors: [['2021-03', 50000], ['2021-11', 176000]] },
  { key: 'old_p2p', cls: 'p2p', anchors: [['2018-05', 10000], ['2019-12', 42000], ['2021-05', 6000]], zeroFrom: '2021-06' },
  { key: 'p2p', cls: 'p2p', anchors: [['2020-02', 20000], ['2021-11', 95400]] },
  // Physical
  { key: 'camera', cls: 'physical', anchors: [['2021-05', 27000], ['2021-06', 35000], ['2021-08', 48500], ['2021-11', 46000]] },
  { key: 'resale', cls: 'physical', anchors: [['2021-11', 16000]] },
  // Crypto
  { key: 'exchange', cls: 'crypto', anchors: [['2019-11', 15000], ['2020-10', 60000], ['2021-04', 240000], ['2021-07', 150000], ['2021-11', 230000]] },
  { key: 'btc_wallet', cls: 'crypto', anchors: [['2020-01', 20000], ['2020-12', 120000], ['2021-04', 330000], ['2021-07', 200000], ['2021-11', 370000]] },
  { key: 'eth_wallet', cls: 'crypto', anchors: [['2020-01', 4000], ['2021-05', 95000], ['2021-07', 55000], ['2021-11', 90000]] },
  { key: 'futures', cls: 'crypto', anchors: [['2020-06', 10000], ['2021-01', 26000]], zeroFrom: '2021-02' },
  // Student loan: drawn while studying, then a repayment holiday until the persona months begin.
  { key: 'student_loan', cls: 'liability', anchors: [['2015-09', 6700], ['2019-06', 310000], ['2021-11', 310000]] },
]

/** Invented crypto index for Nov 2019 – Nov 2021, on the scale of `CRYPTO_INDEX` (Dec 2021 = 1.00). */
export const PRELUDE_CRYPTO_INDEX = [.17, .16, .19, .18, .13, .17, .19, .19, .22, .24, .22, .28, .40,
  .60, .70, .95, 1.22, 1.20, .78, .72, .86, .98, .91, 1.28, 1.20]

export interface PreludeMonth {
  /** Months before the first persona month: -107 for Jan 2013, -1 for Nov 2021. */
  i: number
  /** YYYY-MM */
  key: string
  /** SEK value per account key; an emptied account stays in the map at 0 from `zeroFrom` on. */
  values: Record<string, number>
  /** Accounts whose zero is recorded this month (their `zeroFrom`). */
  emptied: string[]
  v: Record<ClassKey, number>
  loan: number
  net: number
}

const index = (key: string) => (Number(key.slice(0, 4)) - START_YEAR) * 12 + Number(key.slice(5, 7)) - 1
const r100 = (value: number) => Math.round(value / 100) * 100

function valueAt(path: Path, n: number, order: number): number | undefined {
  const points = path.anchors.map(([month, value]) => [index(month), value] as const)
  if (n < points[0]![0]) return undefined
  if (path.zeroFrom && n >= index(path.zeroFrom)) return 0
  const last = points.at(-1)!
  if (n >= last[0]) return last[1]
  const next = points.findIndex(point => point[0] > n)
  const [x0, y0] = points[next - 1]!, [x1, y1] = points[next]!
  const line = y0 + (y1 - y0) * (n - x0) / (x1 - x0)
  // The ripple leaves the anchors themselves untouched, and the loan follows its schedule exactly.
  const ripple = n === x0 || path.cls === 'liability' ? 0 : .022 * Math.sin(n * .9 + order * 1.7)
  return r100(line * (1 + ripple))
}

export function buildPrelude(): PreludeMonth[] {
  const months: PreludeMonth[] = []
  for (let n = 0; n < PRELUDE_MONTHS; n++) {
    const key = `${START_YEAR + Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, '0')}`
    const values: Record<string, number> = {}
    const v: Record<ClassKey, number> = { cash: 0, broker: 0, company: 0, p2p: 0, physical: 0, crypto: 0 }
    let loan = 0
    PATHS.forEach((path, order) => {
      const value = valueAt(path, n, order)
      if (value === undefined) return
      values[path.key] = value
      if (path.cls === 'liability') loan += value
      else v[path.cls] += value
    })
    const total = v.cash + v.broker + v.company + v.p2p + v.physical + v.crypto
    months.push({ i: n - PRELUDE_MONTHS, key, values, emptied: PATHS.filter(path => path.zeroFrom === key).map(path => path.key), v, loan, net: total - loan })
  }
  return months
}
