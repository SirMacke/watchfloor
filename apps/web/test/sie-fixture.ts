// Synthetic SIE4 files for a fictional company. Amounts are invented; balances are computed from the vouchers.

export type Voucher = [date: string, lines: [account: string, amount: number][]]

const ACCOUNTS: Record<string, string> = {
  1930: 'Bank', 2081: 'Share capital', 2091: 'Retained earnings', 2099: 'Result for the year', 2110: 'Tax allocation reserve',
  2510: 'Tax liability', 3010: 'Sales', 4010: 'Goods purchased', 5010: 'Rent', 8311: 'Interest income', 8811: 'Appropriation to reserve',
  8910: 'Income tax', 8999: 'Result for the year',
}

const isBalance = (account: string) => account < '3000'

/** Per-account totals of the vouchers, added to an opening balance. */
function totals(vouchers: Voucher[], opening: Record<string, number> = {}) {
  const out = new Map<string, number>(Object.entries(opening))
  for (const [, lines] of vouchers) for (const [a, v] of lines) out.set(a, Math.round(((out.get(a) ?? 0) + v) * 100) / 100)
  return out
}

/** Closing balances of a year: opening plus the balance-account postings. */
export function closingOf(vouchers: Voucher[], opening: Record<string, number>) {
  return Object.fromEntries([...totals(vouchers, opening)].filter(([a]) => isBalance(a)))
}

const ymd = (date: string) => date.replaceAll('-', '')
const amt = (n: number) => n.toFixed(2)

export interface Year { year: number, opening: Record<string, number>, vouchers: Voucher[] }

/**
 * One SIE4 file. `current` gets `#RAR 0` with vouchers; `prior` (optional) gets `#RAR -1` with only #IB/#UB/#RES,
 * the way accounting programs export the comparison year.
 */
export function sieFile(current: Year, prior?: Year, { generated = `${current.year + 1}0215`, vouchers = true } = {}): string {
  const out = ['#FLAGGA 0', '#PROGRAM "Watchfloor test" 1.0', '#FORMAT PC8', `#GEN ${generated}`, '#SIETYP 4',
    '#FNAMN "Example Trading AB"', '#ORGNR 000000-0001', `#RAR 0 ${current.year}0101 ${current.year}1231`]
  if (prior) out.push(`#RAR -1 ${prior.year}0101 ${prior.year}1231`)
  out.push('#KPTYP BAS2024', '#VALUTA SEK')
  for (const [code, name] of Object.entries(ACCOUNTS)) out.push(`#KONTO ${code} "${name}"`)
  const balances = (index: number, y: Year) => {
    for (const [a, v] of Object.entries(y.opening)) if (v) out.push(`#IB ${index} ${a} ${amt(v)}`)
    for (const [a, v] of Object.entries(closingOf(y.vouchers, y.opening))) if (v) out.push(`#UB ${index} ${a} ${amt(v)}`)
    for (const [a, v] of totals(y.vouchers)) if (!isBalance(a) && v) out.push(`#RES ${index} ${a} ${amt(v)}`)
  }
  balances(0, current)
  if (prior) balances(-1, prior)
  if (vouchers) current.vouchers.forEach(([date, lines], i) => {
    out.push(`#VER A ${i + 1} ${ymd(date)} "Voucher ${i + 1}"`, '{')
    for (const [a, v] of lines) out.push(`   #TRANS ${a} {} ${amt(v)} ${ymd(date)}`)
    out.push('}')
  })
  return out.join('\r\n') + '\r\n'
}

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * Year 1: monthly sales, goods and rent; December adds interest income, an appropriation, income tax and the
 * closing entry to 2099. Result 69 000.
 */
export function firstYear(year: number): Year {
  const vouchers: Voucher[] = []
  for (let m = 1; m <= 12; m++) {
    const d = `${year}-${pad(m)}-15`
    const sales = 10_000 + m * 100
    vouchers.push([d, [['1930', sales], ['3010', -sales]]], [d, [['4010', 3000], ['1930', -3000]]], [d, [['5010', 1500], ['1930', -1500]]])
  }
  const dec = `${year}-12-31`
  vouchers.push([dec, [['1930', 200], ['8311', -200]]], [dec, [['8811', 2000], ['2110', -2000]]], [dec, [['8910', 3000], ['2510', -3000]]],
    [dec, [['8999', 69_000], ['2099', -69_000]]])
  return { year, opening: { 1930: 25_000, 2081: -25_000 }, vouchers }
}

/** Year 2: sales and goods in January to March; the prior result moves from 2099 to 2091 in March. */
export function secondYear(year: number, previous: Year): Year {
  const vouchers: Voucher[] = []
  for (let m = 1; m <= 3; m++) {
    const d = `${year}-${pad(m)}-10`
    vouchers.push([d, [['1930', 5000], ['3010', -5000]]], [d, [['4010', 1000], ['1930', -1000]]])
  }
  vouchers.push([`${year}-03-31`, [['2099', 69_000], ['2091', -69_000]]])
  return { year, opening: closingOf(previous.vouchers, previous.opening), vouchers }
}
