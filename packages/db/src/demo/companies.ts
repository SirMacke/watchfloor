// Monthly books for the two demo companies. Demo Konsult AB follows design/rev5/company.js for
// Dec 2025 - Nov 2026; earlier months and Exempel Holding AB are derived so that the sum of both
// companies' book equity equals the persona's company class every month.
//
// Sign convention (README): balance lines are closing balances in their normal direction
// (assets, liabilities and equity positive); P&L lines are the month's amount with revenue
// positive and costs negative, so the P&L lines of a month sum to its result.
import type { PersonaMonth } from './persona'

export interface StatementLine { basAccount: string, label: string, section: string, amount: number }
export interface CompanyMonth { key: string, equity: number, result: number, lines: StatementLine[] }
export interface Contribution { company: 'holding' | 'konsult', date: string, amount: number, repaid: number, conditional: boolean, evidence: string }
export interface EquityMovement { company: 'holding' | 'konsult', date: string, kind: 'contribution' | 'repayment' | 'dividend' | 'share_capital', amount: number }

const round100 = (value: number) => Math.round(value / 100) * 100

// design/rev5/company.js, index 0 = Dec 2025 (opening), 11 = Nov 2026.
const REVENUE = [36100, 38400, 41900, 45200, 60800, 58100, 66300, 23700, 57400, 71900, 78300, 68000]
const COSTS = [0, 47300, 46100, 48400, 48900, 47200, 51800, 30600, 45300, 47900, 49200, 46300]
const LIABILITIES = [41200, 44300, 42800, 46100, 51700, 49600, 54900, 38200, 48700, 55800, 57900, 53600]
const EQUIPMENT = [30000, 28000, 26000, 60000, 58000, 56000, 54000, 52000, 50000, 48000, 46000, 44000]
const SAVINGS = [0, 0, 0, 0, 0, 0, 50000, 50000, 50000, 50000, 100000, 100000]
export const KONSULT_CAPITAL = 25000
export const KONSULT_EQUITY_LATEST = 229000

// Sep 2024 - Nov 2025: a loss-making first year (FY2024 -41 000, FY2025 -26 000, prior losses -67 000).
const EARLY_REVENUE = [0, 6000, 9500, 12000, 14000, 15500, 17800, 19200, 21000, 22400, 12600, 24800, 27500, 29900, 32400]
const EARLY_COSTS = [4000, 26000, 21000, 17500, 21000, 22500, 24300, 23900, 25400, 25100, 19800, 27200, 28900, 30100, 32700]
const FY2025_RESULT = -26000

export const HOLDING_CAPITAL = 25000
export const HOLDING_CONTRIBUTION = 200000
const HOLDING_COSTS = 1200

export const CONTRIBUTIONS: Contribution[] = [
  { company: 'holding', date: '2021-06-15', amount: HOLDING_CONTRIBUTION, repaid: 170000, conditional: true, evidence: 'Synthetic board minutes 2021-06' },
  { company: 'konsult', date: '2024-10-10', amount: 100000, repaid: 0, conditional: true, evidence: 'Synthetic board minutes 2024-10' },
  { company: 'konsult', date: '2026-03-12', amount: 70000, repaid: 0, conditional: true, evidence: 'Synthetic board minutes 2026-03' },
]
// Holding repays part of its conditional contribution and the owner contributes the cash to Konsult:
// net worth is unchanged, value moves between the two companies through personal cash (plan 15.7).
export const REPAYMENTS = [{ date: '2024-10-08', amount: 100000 }, { date: '2026-03-10', amount: 70000 }]

function konsultMonths(): CompanyMonth[] {
  const out: CompanyMonth[] = []
  let fyResult = 0, retained = 0, contributions = 0, equipment = 0
  const earlyResults = EARLY_REVENUE.map((r, i) => r - EARLY_COSTS[i]!)
  const fy2025JanNov = earlyResults.slice(4).reduce((a, b) => a + b, 0)
  const decCosts = REVENUE[0]! - (FY2025_RESULT - fy2025JanNov)
  for (let k = 0; k < 27; k++) {
    const year = 2024 + Math.floor((k + 8) / 12), month = (k + 8) % 12
    const key = `${year}-${String(month + 1).padStart(2, '0')}`
    if (month === 0) { retained += fyResult; fyResult = 0 }
    const late = k >= 15 ? k - 15 : -1 // index into the rev5 arrays (0 = Dec 2025)
    const revenue = late >= 0 ? REVENUE[late]! : EARLY_REVENUE[k]!
    const costs = late === 0 ? decCosts : late > 0 ? COSTS[late]! : EARLY_COSTS[k]!
    if (key === '2024-10') contributions += 100000
    if (key === '2026-03') contributions += 70000
    const depreciation = late > 0 ? 2000 : equipment > 0 ? 1000 : 0
    if (late >= 0) equipment = EQUIPMENT[late]!
    else if (key === '2025-06') equipment = 36000
    else if (equipment > 0) equipment -= 1000
    const result = revenue - costs
    fyResult += result
    const equity = KONSULT_CAPITAL + contributions + retained + fyResult
    const liabilities = late >= 0 ? LIABILITIES[late]! : round100(costs * 0.85) + 2400
    const payables = round100(liabilities * .35), tax = round100(liabilities * .38)
    const receivables = revenue > 0 ? round100(revenue * .7) + 6200 : 0
    const cash = equity + liabilities - equipment - receivables
    const savings = late >= 0 ? SAVINGS[late]! : 0
    const personnel = late >= 0 ? round100(costs * .62) : round100(costs * .55)
    out.push({ key, equity, result, lines: [
      { basAccount: '1220', label: 'Equipment', section: 'fixedAssets', amount: equipment },
      { basAccount: '1510', label: 'Accounts receivable', section: 'inventoryReceivables', amount: receivables },
      { basAccount: '1930', label: 'Operating account', section: 'cashAndBank', amount: cash - savings },
      { basAccount: '1940', label: 'Savings account', section: 'cashAndBank', amount: savings },
      { basAccount: '2081', label: 'Share capital', section: 'shareCapital', amount: KONSULT_CAPITAL },
      { basAccount: '2093', label: 'Conditional shareholder contributions', section: 'shareholderContributions', amount: contributions },
      { basAccount: '2091', label: 'Retained earnings', section: 'retainedEarnings', amount: retained },
      { basAccount: '2099', label: 'Result for the year', section: 'currentYearResult', amount: fyResult },
      { basAccount: '2440', label: 'Accounts payable', section: 'currentLiabilities', amount: payables },
      { basAccount: '2510', label: 'Tax liabilities', section: 'currentLiabilities', amount: tax },
      { basAccount: '2990', label: 'Accrued expenses', section: 'currentLiabilities', amount: liabilities - payables - tax },
      { basAccount: '3010', label: 'Consulting revenue', section: 'revenue', amount: revenue },
      { basAccount: '6540', label: 'IT services and other external costs', section: 'otherExternal', amount: -(costs - personnel - depreciation) },
      { basAccount: '7010', label: 'Salaries', section: 'personnel', amount: -personnel },
      { basAccount: '7832', label: 'Depreciation of equipment', section: 'depreciation', amount: -depreciation },
    ] })
  }
  return out
}

function holdingMonths(persona: PersonaMonth[], konsult: Map<string, CompanyMonth>): { months: CompanyMonth[], dividends: EquityMovement[] } {
  const months: CompanyMonth[] = [], dividends: EquityMovement[] = []
  let contributions = HOLDING_CONTRIBUTION, retained = 0, fyResult = 0, previous = 0
  for (const p of persona) {
    const equity = p.v.company - (konsult.get(p.key)?.equity ?? 0)
    let result = 0
    if (p.i === 0) {
      retained = equity - HOLDING_CAPITAL - contributions
    } else {
      if (p.m === 0) { retained += fyResult; fyResult = 0 }
      const repaid = REPAYMENTS.filter(r => r.date.slice(0, 7) === p.key).reduce((s, r) => s + r.amount, 0)
      // Gross dividend each April, as in base.js (the owner receives 80 % after tax).
      const dividend = p.m === 3 ? [66000, 78000, 98000, 118000, 138000][p.y - 2022]! : 0
      contributions -= repaid
      retained -= dividend
      if (dividend) dividends.push({ company: 'holding', date: `${p.key}-25`, kind: 'dividend', amount: dividend })
      result = equity - previous + repaid + dividend
      fyResult += result
    }
    previous = equity
    const tax = Math.max(0, round100(fyResult * 0.206))
    const assets = equity + tax
    const securities = round100(assets * 0.78)
    months.push({ key: p.key, equity, result, lines: [
      { basAccount: '1810', label: 'Listed securities', section: 'shortTermInvestments', amount: securities },
      { basAccount: '1930', label: 'Business account', section: 'cashAndBank', amount: assets - securities },
      { basAccount: '2081', label: 'Share capital', section: 'shareCapital', amount: HOLDING_CAPITAL },
      { basAccount: '2093', label: 'Conditional shareholder contributions', section: 'shareholderContributions', amount: contributions },
      { basAccount: '2091', label: 'Retained earnings', section: 'retainedEarnings', amount: retained },
      { basAccount: '2099', label: 'Result for the year', section: 'currentYearResult', amount: fyResult },
      { basAccount: '2510', label: 'Tax liabilities', section: 'currentLiabilities', amount: tax },
      { basAccount: '6570', label: 'Bank and accounting fees', section: 'otherExternal', amount: p.i === 0 ? 0 : -HOLDING_COSTS },
      { basAccount: '8220', label: 'Result from securities', section: 'financial', amount: p.i === 0 ? 0 : result + HOLDING_COSTS },
    ] })
  }
  return { months, dividends }
}

export function buildCompanies(persona: PersonaMonth[]) {
  const konsult = konsultMonths()
  const byKey = new Map(konsult.map(m => [m.key, m]))
  const holding = holdingMonths(persona, byKey)
  return { konsult, holding: holding.months, dividends: holding.dividends }
}
