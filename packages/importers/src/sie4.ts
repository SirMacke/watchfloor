import { Money, ZERO, daysInMonth, sha256, stableFingerprint } from './shared.js'
import type { ImportWarning, ObservationCandidate } from './shared.js'
import { decodeSie, readSie } from './sie4-read.js'
import type { SieDocument } from './sie4-read.js'
import {
  ASSET_SECTIONS, BAS_LABELS, EQUITY_SECTIONS, LIABILITY_SECTIONS, PROFIT_AND_LOSS_SECTIONS,
} from './sie4-types.js'
import type {
  BasSection, EquityMovement, Sie4AccountMapping, Sie4Options, Sie4Result, SieFiscalPeriod, SieFiscalYear, SieMonthlyStatement,
  SieReconciliation, SieStatementLine, SieStatementSection, SieVoucher,
} from './sie4-types.js'

export const SIE4_PARSER_VERSION = '1'

type Dec = InstanceType<typeof Money>
type Group = 'balance' | 'pnl'
interface AccountInfo { section: BasSection | null; group: Group | null; closingTransfer: boolean }

/** Default BAS grouping by the first four digits of the account code. */
export function defaultBasSection(code: string): AccountInfo {
  if (!/^\d{4,}$/u.test(code)) return { section: null, group: null, closingTransfer: false }
  const n = Number(code.slice(0, 4))
  const bs = (section: BasSection): AccountInfo => ({ section, group: 'balance', closingTransfer: false })
  const pl = (section: BasSection | null, closingTransfer = false): AccountInfo => ({ section, group: 'pnl', closingTransfer })
  if (n < 1000) return { section: null, group: null, closingTransfer: false }
  if (n < 1400) return bs('fixedAssets')
  if (n < 1800) return bs('inventoryReceivables')
  if (n < 1900) return bs('shortTermInvestments')
  if (n < 2000) return bs('cashAndBank')
  if (n < 2100) {
    if (n >= 2080 && n <= 2089) return bs('shareCapital')
    if (n === 2091) return bs('retainedEarnings')
    if (n === 2093) return bs('shareholderContributions')
    if (n === 2098) return bs('priorYearResult')
    if (n === 2099) return bs('currentYearResult')
    return bs('otherEquity')
  }
  if (n < 2200) return bs('untaxedReserves')
  if (n < 2300) return bs('provisions')
  if (n < 2400) return bs('longTermLiabilities')
  if (n < 3000) return bs('currentLiabilities')
  if (n < 4000) return pl('revenue')
  if (n < 5000) return pl('goods')
  if (n < 7000) return pl('otherExternal')
  if (n < 7700) return pl('personnel')
  if (n < 8000) return pl('depreciation')
  if (n < 8900) return pl('financial')
  if (n < 8990) return pl('tax')
  if (n < 9000) return pl(null, true)
  return { section: null, group: null, closingTransfer: false }
}

const isAssetSection = (s: BasSection) => ASSET_SECTIONS.includes(s)
const isEquitySection = (s: BasSection) => EQUITY_SECTIONS.includes(s)
const sectionGroup = (s: BasSection): Group => PROFIT_AND_LOSS_SECTIONS.includes(s) ? 'pnl' : 'balance'

interface Posting { account: string; date: string; amount: Dec; flow: EquityMovement | 'transfer' | null }

function monthsOf(period: SieFiscalPeriod): { month: string; periodStart: string; asOfDate: string }[] {
  const result = []
  let year = Number(period.startDate.slice(0, 4))
  let month = Number(period.startDate.slice(5, 7))
  for (let guard = 0; guard < 120; guard++) {
    const key = `${year}-${String(month).padStart(2, '0')}`
    if (`${key}-01` > period.endDate) break
    const first = `${key}-01`
    const last = `${key}-${String(daysInMonth(year, month)).padStart(2, '0')}`
    result.push({
      month: key,
      periodStart: first < period.startDate ? period.startDate : first,
      asOfDate: last > period.endDate ? period.endDate : last,
    })
    month++
    if (month > 12) { month = 1; year++ }
  }
  return result
}

const lastDayOf = (month: string) =>
  `${month}-${String(daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))).padStart(2, '0')}`

function add(map: Map<string, Dec>, key: string, amount: Dec) {
  map.set(key, (map.get(key) ?? ZERO).plus(amount))
}

function sum(values: Iterable<Dec>): Dec {
  let total = ZERO
  for (const value of values) total = total.plus(value)
  return total
}

export function parseSie4(input: Uint8Array | string, options: Sie4Options = {}): Sie4Result {
  const warnings: ImportWarning[] = []
  const { text, encoding } = decodeSie(input, options.encoding, warnings)
  const doc = readSie(text, encoding, warnings)
  if (doc.fiscalPeriods.length === 0) warnings.push({ code: 'missing-rar', message: 'File has no #RAR fiscal years' })

  // Account classification with validated user overrides.
  const infoCache = new Map<string, AccountInfo>()
  const unmapped = new Set<string>()
  const info = (code: string): AccountInfo => {
    let entry = infoCache.get(code)
    if (entry) return entry
    entry = defaultBasSection(code)
    const override = options.accountMappings?.[code]?.section
    if (override) {
      if (entry.group && sectionGroup(override) !== entry.group) {
        warnings.push({ code: 'mapping-ignored', message: `Mapping of ${code} to ${override} crosses statements; ignored` })
      } else {
        entry = { section: override, group: sectionGroup(override), closingTransfer: false }
      }
    }
    if (!entry.group) unmapped.add(code)
    infoCache.set(code, entry)
    return entry
  }
  const mapping = (code: string) => options.accountMappings?.[code]
  const name = (code: string) => doc.accounts.get(code)?.name ?? ''

  // Assign active postings to fiscal years by transaction date, classifying equity flows per voucher.
  const yearOf = (date: string) => doc.fiscalPeriods.find((p) => p.startDate <= date && date <= p.endDate)
  const voucherPostings = new Map<number, Posting[]>()
  let outside = 0
  for (const voucher of doc.vouchers) {
    const active = voucher.transactions.filter((t) => t.status === 'active')
    const total = sum(active.map((t) => new Money(t.amount)))
    if (!total.isZero()) {
      warnings.push({ code: 'unbalanced-voucher', line: voucher.line, message: `Voucher ${voucher.series}${voucher.number} is off by ${total.toFixed()}` })
    }
    const flow = classifyVoucher(voucher, active, info, mapping, options)
    for (const t of active) {
      const period = yearOf(t.date)
      if (!period) { outside++; continue }
      const list = voucherPostings.get(period.year) ?? []
      list.push({ account: t.account, date: t.date, amount: new Money(t.amount), flow: isEquity(t.account, info) ? flow : null })
      voucherPostings.set(period.year, list)
    }
  }
  if (outside > 0) warnings.push({ code: 'outside-fiscal-year', message: `${outside} transactions fall outside every #RAR year and were ignored` })

  const byYear = <T extends { year: number }>(rows: T[], year: number) => rows.filter((r) => r.year === year)
  const fiscalYears: SieFiscalYear[] = []

  for (const period of doc.fiscalPeriods) {
    const ib = new Map<string, Dec>()
    for (const b of byYear(doc.openingBalances, period.year)) add(ib, b.account, new Money(b.amount))
    const ub = byYear(doc.closingBalances, period.year)
    const res = byYear(doc.reportedResults, period.year)
    const psaldo = byYear(doc.periodBalances, period.year).filter((p) => p.objects.length === 0)
    const fromVouchers = voucherPostings.get(period.year) ?? []
    const openingSum = sum(ib.values())
    if (!openingSum.isZero()) {
      warnings.push({ code: 'opening-unbalanced', message: `#IB ${period.year} sums to ${openingSum.toFixed()}, not zero` })
    }

    let basis: SieFiscalYear['basis']
    let postings: Posting[]
    if (fromVouchers.length > 0) {
      basis = 'vouchers'
      postings = fromVouchers
      if (psaldo.length > 0) crossCheckPsaldo(psaldo, postings, ib, period, warnings)
    } else if (psaldo.length > 0) {
      basis = 'period-balances'
      postings = psaldoPostings(psaldo, ib, ub, info, warnings, period)
    } else if (ub.length > 0 || res.length > 0) {
      basis = 'closing-balances'
      postings = []
      const closing = new Map<string, Dec>()
      for (const b of ub) add(closing, b.account, new Money(b.amount))
      for (const [account, amount] of closing) {
        if (info(account).group === 'balance') postings.push({ account, date: period.endDate, amount: amount.minus(ib.get(account) ?? ZERO), flow: null })
      }
      for (const b of res) postings.push({ account: b.account, date: period.endDate, amount: new Money(b.amount), flow: null })
    } else {
      basis = 'none'
      postings = []
    }
    postings.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0)

    // Year-end reconciliation on raw SIE signs.
    const derivedEnd = new Map(ib)
    const derivedRes = new Map<string, Dec>()
    for (const p of postings) {
      const group = info(p.account).group
      if (group === 'pnl') add(derivedRes, p.account, p.amount)
      else add(derivedEnd, p.account, p.amount)
    }
    const reconcileWith = (rows: typeof ub, derived: Map<string, Dec>, group: Group): SieReconciliation => {
      if (rows.length === 0 || basis === 'closing-balances' || basis === 'none') return { status: 'unavailable', differences: [] }
      const expected = new Map<string, Dec>()
      for (const r of rows) add(expected, r.account, new Money(r.amount))
      const accounts = new Set([...expected.keys(), ...[...derived.keys()].filter((a) => info(a).group === group)])
      const differences = [...accounts].sort().flatMap((account) => {
        const e = expected.get(account) ?? ZERO
        const a = derived.get(account) ?? ZERO
        return e.eq(a) ? [] : [{ account, expected: e.toFixed(), actual: a.toFixed(), difference: a.minus(e).toFixed() }]
      })
      return { status: differences.length ? 'mismatch' : 'matched', differences }
    }
    const closingBalances = reconcileWith(ub, derivedEnd, 'balance')
    const results = reconcileWith(res, derivedRes, 'pnl')
    for (const [label, r] of [['#UB', closingBalances], ['#RES', results]] as const) {
      if (r.status === 'mismatch') {
        warnings.push({ code: 'reconciliation-mismatch', message: `Year ${period.year}: ${r.differences.length} accounts differ from ${label}` })
      }
    }

    const generated = doc.metadata.generated?.date
    const coverageThrough = options.coverageThrough?.[period.year]
      ?? ((period.year < 0 || (generated !== undefined && generated > period.endDate))
        && basis !== 'none' && closingBalances.status !== 'mismatch' && results.status !== 'mismatch'
        ? period.endDate : null)

    const months = basis === 'none' ? [] : buildMonths(
      period, basis, postings, ib, coverageThrough, info, name, mapping,
    )
    fiscalYears.push({ ...period, basis, coverageThrough, months, reconciliation: { closingBalances, results } })
  }

  // Opening continuity: #IB of a year against #UB of the year before.
  for (const period of doc.fiscalPeriods) {
    const prior = byYear(doc.closingBalances, period.year - 1)
    const opening = byYear(doc.openingBalances, period.year)
    if (prior.length === 0 || opening.length === 0) continue
    const a = new Map<string, Dec>(); const b = new Map<string, Dec>()
    for (const r of prior) add(a, r.account, new Money(r.amount))
    for (const r of opening) add(b, r.account, new Money(r.amount))
    const off = [...new Set([...a.keys(), ...b.keys()])].filter((k) => !(a.get(k) ?? ZERO).eq(b.get(k) ?? ZERO))
    if (off.length) {
      warnings.push({ code: 'opening-continuity', message: `#IB ${period.year} differs from #UB ${period.year - 1} on ${off.sort().join(', ')}` })
    }
  }
  if (unmapped.size) {
    warnings.push({ code: 'unmapped-accounts', message: `Accounts outside BAS 1000–8999 were left out: ${[...unmapped].sort().join(', ')}` })
  }

  const metadata = doc.metadata
  const accountRef = options.accountRef?.trim() || `sie4:${metadata.orgNumber ?? metadata.companyName ?? 'company'}`
  const candidates: ObservationCandidate[] = []
  let uncovered = 0
  for (const year of [...fiscalYears].reverse()) {
    for (const m of year.months) {
      if (m.coverage !== 'covered') { uncovered++; continue }
      const amount = m.balanceSheet.equity
      candidates.push({
        kind: 'observation', accountRef, scope: 'account_total', effectiveDate: m.asOfDate, unit: metadata.currency, amount,
        sourceFingerprint: stableFingerprint(['observation', accountRef, 'account_total', m.asOfDate, metadata.currency, amount]),
      })
    }
  }
  if (uncovered) {
    warnings.push({ code: 'uncovered-months', message: `${uncovered} months lack coverage evidence and produced no observation` })
  }

  return {
    parserId: 'sie4',
    parserVersion: SIE4_PARSER_VERSION,
    candidates,
    warnings,
    company: {
      metadata,
      accounts: [...doc.accounts.values()].sort((a, b) => a.code.localeCompare(b.code)),
      fiscalPeriods: doc.fiscalPeriods,
      openingBalances: doc.openingBalances,
      closingBalances: doc.closingBalances,
      reportedResults: doc.reportedResults,
      periodBalances: doc.periodBalances,
      vouchers: doc.vouchers,
      fiscalYears,
      contentFingerprint: contentFingerprint(doc),
    },
  }
}

function isEquity(account: string, info: (code: string) => AccountInfo) {
  const { section } = info(account)
  return section !== null && isEquitySection(section)
}

function classifyVoucher(
  voucher: SieVoucher,
  active: SieVoucher['transactions'],
  info: (code: string) => AccountInfo,
  mapping: (code: string) => Sie4AccountMapping | undefined,
  options: Sie4Options,
): EquityMovement | 'transfer' | null {
  const equityLines = active.filter((t) => isEquity(t.account, info))
  if (equityLines.length === 0) return null
  if (active.some((t) => info(t.account).closingTransfer)) return 'transfer'
  const explicit = options.equityEvents?.find((e) => e.series === voucher.series && e.number === voucher.number)
  if (explicit) return explicit.kind
  if (equityLines.length === active.length) return 'other'
  const change = sum(equityLines.map((t) => new Money(t.amount))).negated()
  const mapped = equityLines.map((t) => mapping(t.account)?.equityMovement).find((m) => m !== undefined)
  if (mapped) return mapped
  const sections = new Set(equityLines.map((t) => info(t.account).section))
  if (sections.has('shareholderContributions')) return change.gt(0) ? 'contribution' : 'contributionRepayment'
  if (sections.has('shareCapital') && change.gt(0)) return 'shareIssue'
  if (change.lt(0) && active.some((t) => t.account.startsWith('2898'))) return 'dividend'
  return 'other'
}

/** Turn account-level #PSALDO rows into dated postings. Balance accounts may hold changes or month-end balances. */
function psaldoPostings(
  rows: SieDocument['periodBalances'], ib: Map<string, Dec>, ub: SieDocument['closingBalances'],
  info: (code: string) => AccountInfo, warnings: ImportWarning[], period: SieFiscalPeriod,
): Posting[] {
  const balanceRows = rows.filter((r) => info(r.account).group === 'balance').sort((a, b) => a.month.localeCompare(b.month))
  let cumulative = false
  if (ub.length > 0 && balanceRows.length > 0) {
    const changes = new Map(ib); const last = new Map<string, Dec>()
    for (const r of balanceRows) { add(changes, r.account, new Money(r.amount)); last.set(r.account, new Money(r.amount)) }
    const matches = (derived: Map<string, Dec>) => ub.every((u) => info(u.account).group !== 'balance' ||
      !derived.has(u.account) || derived.get(u.account)!.eq(new Money(u.amount)))
    if (!matches(changes) && matches(last)) cumulative = true
  }
  if (cumulative) {
    warnings.push({ code: 'psaldo-cumulative', message: `Year ${period.year}: #PSALDO balance rows read as month-end balances` })
  }
  const previous = new Map(ib)
  return rows.map((r) => {
    const value = new Money(r.amount)
    let amount = value
    if (cumulative && info(r.account).group === 'balance') {
      amount = value.minus(previous.get(r.account) ?? ZERO)
      previous.set(r.account, value)
    }
    const end = lastDayOf(r.month)
    return { account: r.account, date: end > period.endDate ? period.endDate : end, amount, flow: null }
  })
}

function crossCheckPsaldo(
  rows: SieDocument['periodBalances'], postings: Posting[], ib: Map<string, Dec>, period: SieFiscalPeriod,
  warnings: ImportWarning[],
) {
  const change = new Map<string, Dec>()
  const balance = new Map<string, Dec>()
  const months = monthsOf(period)
  const running = new Map(ib)
  let i = 0
  const sorted = [...postings].sort((a, b) => a.date.localeCompare(b.date))
  for (const m of months) {
    while (i < sorted.length && sorted[i]!.date <= m.asOfDate) {
      const p = sorted[i++]!
      add(change, `${m.month}/${p.account}`, p.amount)
      add(running, p.account, p.amount)
    }
    for (const [account, value] of running) balance.set(`${m.month}/${account}`, value)
  }
  const off = rows.filter((r) => {
    const key = `${r.month}/${r.account}`
    const value = new Money(r.amount)
    return !value.eq(change.get(key) ?? ZERO) && !value.eq(balance.get(key) ?? ZERO)
  })
  if (off.length) {
    warnings.push({ code: 'psaldo-mismatch', line: off[0]!.line, message: `Year ${period.year}: ${off.length} #PSALDO rows disagree with the vouchers` })
  }
}

function buildMonths(
  period: SieFiscalPeriod, basis: SieFiscalYear['basis'], postings: Posting[], ib: Map<string, Dec>,
  coverageThrough: string | null, info: (code: string) => AccountInfo, name: (code: string) => string,
  mapping: (code: string) => { conditionalContribution?: boolean } | undefined,
): SieMonthlyStatement[] {
  const months = basis === 'closing-balances'
    ? [{ month: period.endDate.slice(0, 7), periodStart: period.startDate, asOfDate: period.endDate }]
    : monthsOf(period)
  const balances = new Map(ib)
  const ytd = new Map<string, Dec>()
  const flows = new Map<string, Dec>()
  const openingEquity = sum([...ib].filter(([a]) => isEquity(a, info)).map(([, v]) => v)).negated()
  let i = 0
  const result: SieMonthlyStatement[] = []

  for (const m of months) {
    const month = new Map<string, Dec>()
    while (i < postings.length && postings[i]!.date <= m.asOfDate) {
      const p = postings[i++]!
      const { group } = info(p.account)
      if (group === 'pnl') { add(ytd, p.account, p.amount); if (p.date >= m.periodStart) add(month, p.account, p.amount) }
      else add(balances, p.account, p.amount)
      if (p.flow && p.flow !== 'transfer') add(flows, p.flow, p.amount.negated())
    }
    if (basis === 'closing-balances') for (const [k, v] of ytd) month.set(k, v)

    const resultOf = (map: Map<string, Dec>) =>
      sum([...map].filter(([a]) => info(a).group === 'pnl' && !info(a).closingTransfer).map(([, v]) => v)).negated()
    const ytdResult = resultOf(ytd)
    const transferred = sum([...ytd].filter(([a]) => info(a).closingTransfer).map(([, v]) => v))
    const unposted = ytdResult.minus(transferred)

    // Balance sheet sections.
    const lines = new Map<BasSection, SieStatementLine[]>()
    const push = (section: BasSection, line: SieStatementLine) => {
      const list = lines.get(section) ?? []
      list.push(line)
      lines.set(section, list)
    }
    for (const [account, value] of [...balances].sort(([a], [b]) => a.localeCompare(b))) {
      const { section, group } = info(account)
      if (!section || group !== 'balance') continue
      const presented = isAssetSection(section) ? value : value.negated()
      if (section === 'currentYearResult') {
        const prior = presented.minus(transferred)
        if (!prior.isZero()) push('priorYearResult', { account, name: `${name(account)} (undisposed prior years)`.trim(), amount: prior.toFixed() })
        if (!transferred.isZero()) push('currentYearResult', { account, name: `${name(account)} (transferred)`.trim(), amount: transferred.toFixed() })
        continue
      }
      if (value.isZero()) continue
      const conditional = mapping(account)?.conditionalContribution
      push(section, { account, name: name(account), amount: presented.toFixed(), ...(conditional ? { conditionalContribution: true } : {}) })
    }
    if (!unposted.isZero()) push('currentYearResult', { account: null, name: 'Result not yet transferred', amount: unposted.toFixed() })
    const bsSections = [...ASSET_SECTIONS, ...EQUITY_SECTIONS, ...LIABILITY_SECTIONS].map((id) => section(id, lines.get(id) ?? []))
    const total = (ids: readonly BasSection[]) => sum(bsSections.filter((s) => ids.includes(s.id)).map((s) => new Money(s.total)))
    const assets = total(ASSET_SECTIONS)
    const liabilities = total(LIABILITY_SECTIONS)
    const equity = total(EQUITY_SECTIONS)

    // P&L sections for the month.
    const plLines = new Map<BasSection, SieStatementLine[]>()
    for (const [account, value] of [...month].sort(([a], [b]) => a.localeCompare(b))) {
      const { section, group } = info(account)
      if (!section || group !== 'pnl' || value.isZero()) continue
      const list = plLines.get(section) ?? []
      list.push({ account, name: name(account), amount: value.negated().toFixed() })
      plLines.set(section, list)
    }

    // Equity bridge, fiscal year to date.
    const flow = (k: EquityMovement) => flows.get(k) ?? ZERO
    let other = flow('other')
    let contributions = flow('contribution')
    let shareIssues = flow('shareIssue')
    let dividends = flow('dividend').negated()
    let repayments = flow('contributionRepayment').negated()
    if (basis !== 'vouchers') {
      // No voucher evidence: classify by account deltas and keep the residual as other changes.
      const delta = (pred: (s: BasSection) => boolean) => sum([...balances]
        .filter(([a]) => { const s = info(a).section; return s !== null && info(a).group === 'balance' && pred(s) })
        .map(([a, v]) => v.minus(ib.get(a) ?? ZERO))).negated()
      const contributed = delta((s) => s === 'shareholderContributions')
      contributions = contributed.gt(0) ? contributed : ZERO
      repayments = contributed.lt(0) ? contributed.negated() : ZERO
      const issued = delta((s) => s === 'shareCapital')
      shareIssues = issued.gt(0) ? issued : ZERO
      dividends = ZERO
      other = equity.minus(openingEquity).minus(ytdResult).minus(contributions).minus(shareIssues).plus(repayments)
    }
    const bridgeDifference = openingEquity.plus(contributions).plus(shareIssues).plus(ytdResult)
      .minus(dividends).minus(repayments).plus(other).minus(equity)
    const conditional = sum([...balances].filter(([a]) => mapping(a)?.conditionalContribution).map(([, v]) => v)).negated()

    const coverage: SieMonthlyStatement['coverage'] = coverageThrough === null ? 'unverified'
      : m.asOfDate <= coverageThrough ? 'covered' : m.periodStart <= coverageThrough ? 'partial' : 'unverified'

    result.push({
      month: m.month,
      periodStart: m.periodStart,
      asOfDate: m.asOfDate,
      coverage,
      balanceSheet: {
        sections: bsSections,
        assets: assets.toFixed(),
        liabilities: liabilities.toFixed(),
        equity: equity.toFixed(),
        unpostedResult: unposted.toFixed(),
        difference: assets.minus(liabilities).minus(equity).toFixed(),
      },
      profitAndLoss: {
        sections: PROFIT_AND_LOSS_SECTIONS.map((id) => section(id, plLines.get(id) ?? [])),
        result: resultOf(month).toFixed(),
        yearToDateResult: ytdResult.toFixed(),
      },
      equityBridge: {
        openingEquity: openingEquity.toFixed(),
        contributions: contributions.toFixed(),
        shareIssues: shareIssues.toFixed(),
        result: ytdResult.toFixed(),
        dividends: dividends.toFixed(),
        contributionRepayments: repayments.toFixed(),
        otherEquityChanges: other.toFixed(),
        closingEquity: equity.toFixed(),
        difference: bridgeDifference.toFixed(),
        conditionalContributions: conditional.toFixed(),
      },
    })
  }
  return result
}

function section(id: BasSection, accounts: SieStatementLine[]): SieStatementSection {
  return { id, label: BAS_LABELS[id], total: sum(accounts.map((a) => new Money(a.amount))).toFixed(), accounts }
}

function contentFingerprint(doc: SieDocument): string {
  const balances = (rows: SieDocument['openingBalances']) =>
    rows.map((r) => [r.year, r.account, r.amount, r.quantity ?? null]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  return sha256(JSON.stringify({
    currency: doc.metadata.currency,
    fiscalPeriods: doc.fiscalPeriods.map((p) => [p.year, p.startDate, p.endDate]),
    ib: balances(doc.openingBalances),
    ub: balances(doc.closingBalances),
    res: balances(doc.reportedResults),
    psaldo: doc.periodBalances.map((r) => [r.year, r.month, r.account, r.objects, r.amount]),
    vouchers: doc.vouchers.map((v) => [v.series, v.number, v.date, v.description ?? null,
      v.transactions.filter((t) => t.status === 'active').map((t) => [t.account, t.objects, t.amount, t.date, t.description ?? null])]),
  }))
}
