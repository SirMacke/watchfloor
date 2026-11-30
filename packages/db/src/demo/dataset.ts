// Deterministic synthetic demo dataset. Pure: no database access, no clock, no global RNG, so the
// same rows come out on every run. All names, amounts and rates are invented.
import { createHash } from 'node:crypto'
import Decimal from 'decimal.js'
import type * as s from '../schema'
import { assignSlugs } from '../slug'
import { buildCompanies, CONTRIBUTIONS, REPAYMENTS } from './companies'
import { buildPersona, CRYPTO_INDEX, LATEST_QUOTES, splitClass, type ClassKey, type PersonaMonth } from './persona'
import { buildPrelude, PRELUDE_CRYPTO_INDEX } from './prelude'

type Insert<T extends { $inferInsert: unknown }> = T['$inferInsert']
export interface DemoDataset {
  persona: PersonaMonth[]
  person: Insert<typeof s.person>[]
  entity: Insert<typeof s.entity>[]
  institution: Insert<typeof s.institution>[]
  connection: Insert<typeof s.connection>[]
  account: Insert<typeof s.account>[]
  accountValuationMode: Insert<typeof s.accountValuationMode>[]
  pocket: Insert<typeof s.pocket>[]
  instrument: Insert<typeof s.instrument>[]
  importFile: Insert<typeof s.importFile>[]
  observation: Insert<typeof s.observation>[]
  price: Insert<typeof s.price>[]
  fxRate: Insert<typeof s.fxRate>[]
  rule: Insert<typeof s.rule>[]
  movement: Insert<typeof s.movement>[]
  movementSplit: Insert<typeof s.movementSplit>[]
  tag: Insert<typeof s.tag>[]
  movementTag: Insert<typeof s.movementTag>[]
  milestone: Insert<typeof s.milestone>[]
  coverageInterval: Insert<typeof s.coverageInterval>[]
  asset: Insert<typeof s.asset>[]
  ownershipInterest: Insert<typeof s.ownershipInterest>[]
  assetEvent: Insert<typeof s.assetEvent>[]
  companyStatementLine: Insert<typeof s.companyStatementLine>[]
  shareholderContribution: Insert<typeof s.shareholderContribution>[]
  loanBookStatement: Insert<typeof s.loanBookStatement>[]
  loanBookEvent: Insert<typeof s.loanBookEvent>[]
  closeRevision: (Pick<Insert<typeof s.closeRevision>, 'month' | 'policyVersion' | 'inputs' | 'results' | 'reason'> & { id: string, createdAt: string })[]
  auditEvent: Insert<typeof s.auditEvent>[]
  plan: Insert<typeof s.plan>[]
  scenario: Insert<typeof s.scenario>[]
  assumption: Insert<typeof s.assumption>[]
  goal: Insert<typeof s.goal>[]
}

export const DEMO_SOURCE_SCOPE = 'demo'
export const DEMO_POLICY_VERSION = 'demo-policy-1'
export const DEMO_PERSON_ID = 'demo_person'
const SEK = 'SEK'

const hashId = (prefix: string, ...parts: (string | number)[]) =>
  prefix + '_' + createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 20)
const dec = (value: Decimal.Value, dp = 6) => new Decimal(value).toDecimalPlaces(dp).toFixed()
const round2 = (value: number) => Math.round(value * 100) / 100
const pad = (n: number) => String(n).padStart(2, '0')
function monthEnd(key: string) {
  const [y, m] = key.split('-').map(Number) as [number, number]
  return `${key}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`
}
function nextDay(date: string) {
  const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10)
}
const at = (date: string, time = '06:00:00') => `${date}T${time}Z`
/** The open month is observed on 26 Nov 2026 rather than at month-end. */
export const LATEST_DATE = '2026-11-26'
/** Yearly interest on the savings account, paid out on 31 December. */
const SAVINGS_RATE = 0.03

// ─── Accounts ────────────────────────────────────────────────────────────────
interface AccountSpec {
  id: string, key: string, cls: ClassKey | 'liability', name: string, type: string, holder: string, institution: string,
  connection?: string, tier: string, freshness: number, opened: string, mode: 'total' | 'components', unit: string,
  sourceKind: Insert<typeof s.observation>['sourceKind'], maturity?: string,
  /** Closing date of an account that no longer exists. */
  closed?: string
  /** Company entity whose shares the account holds (`company` accounts only). */
  company?: string
}
const ACCOUNTS: AccountSpec[] = [
  { id: 'acc_spending', key: 'spending', cls: 'cash', name: 'Demo Bank · Spending', type: 'current', holder: 'ent_person', institution: 'inst_bank', connection: 'conn_bank', tier: 'immediate', freshness: 45, opened: '2016-08-01', mode: 'total', unit: SEK, sourceKind: 'psd2' },
  { id: 'acc_savings', key: 'savings', cls: 'cash', name: 'Demo Bank · Savings', type: 'savings', holder: 'ent_person', institution: 'inst_bank', connection: 'conn_bank', tier: 'immediate', freshness: 45, opened: '2017-02-01', mode: 'total', unit: SEK, sourceKind: 'psd2' },
  { id: 'acc_fx_buffer', key: 'fx_buffer', cls: 'cash', name: 'Demo Bank · EUR buffer', type: 'multi_currency', holder: 'ent_person', institution: 'inst_bank', connection: 'conn_bank', tier: 'immediate', freshness: 45, opened: '2020-04-01', mode: 'components', unit: SEK, sourceKind: 'psd2' },
  { id: 'acc_isk', key: 'isk', cls: 'broker', name: 'Demo Broker · ISK', type: 'isk', holder: 'ent_person', institution: 'inst_broker', connection: 'conn_broker', tier: 'days', freshness: 7, opened: '2017-05-01', mode: 'total', unit: SEK, sourceKind: 'api' },
  { id: 'acc_kf', key: 'kf', cls: 'broker', name: 'Demo Broker · KF', type: 'endowment_insurance', holder: 'ent_person', institution: 'inst_broker', connection: 'conn_broker', tier: 'days', freshness: 7, opened: '2019-01-01', mode: 'total', unit: SEK, sourceKind: 'api' },
  { id: 'acc_social', key: 'social', cls: 'broker', name: 'Social trading · USD portfolio', type: 'brokerage', holder: 'ent_person', institution: 'inst_social', tier: 'days', freshness: 7, opened: '2020-09-01', mode: 'total', unit: 'USD', sourceKind: 'import' },
  { id: 'acc_holding', key: 'holding', cls: 'company', name: 'Exempel Holding AB', type: 'company_equity', holder: 'ent_person', institution: 'inst_books', tier: 'illiquid', freshness: 62, opened: '2021-03-01', mode: 'total', unit: SEK, sourceKind: 'import', company: 'ent_holding' },
  { id: 'acc_konsult', key: 'konsult', cls: 'company', name: 'Demo Konsult AB', type: 'company_equity', holder: 'ent_person', institution: 'inst_books', tier: 'illiquid', freshness: 62, opened: '2024-09-02', mode: 'total', unit: SEK, sourceKind: 'import', company: 'ent_konsult' },
  { id: 'acc_p2p', key: 'p2p', cls: 'p2p', name: 'Demo P2P · Loan book', type: 'p2p_loan_book', holder: 'ent_person', institution: 'inst_p2p', tier: 'months', freshness: 45, opened: '2020-02-01', mode: 'total', unit: SEK, sourceKind: 'statement' },
  // Followed by its value alone: no loan-book statement, so its page has no balances, maturity or status to show.
  { id: 'acc_crowd', key: 'crowd', cls: 'p2p', name: 'Demo Crowd · Business loans', type: 'p2p_loan_book', holder: 'ent_person', institution: 'inst_crowd', tier: 'months', freshness: 45, opened: '2024-06-01', mode: 'total', unit: SEK, sourceKind: 'import' },
  { id: 'acc_rigs', key: 'rigs', cls: 'physical', name: 'Mining rigs (3)', type: 'physical_register', holder: 'ent_person', institution: 'inst_register', tier: 'months', freshness: 30, opened: '2023-08-18', mode: 'total', unit: SEK, sourceKind: 'derived' },
  { id: 'acc_camera', key: 'camera', cls: 'physical', name: 'Camera & audio kit', type: 'physical_register', holder: 'ent_person', institution: 'inst_register', tier: 'months', freshness: 30, opened: '2021-05-21', mode: 'total', unit: SEK, sourceKind: 'derived' },
  { id: 'acc_resale', key: 'resale', cls: 'physical', name: 'Resale stock', type: 'physical_register', holder: 'ent_person', institution: 'inst_register', tier: 'months', freshness: 30, opened: '2021-11-05', mode: 'total', unit: SEK, sourceKind: 'derived' },
  { id: 'acc_exchange', key: 'exchange', cls: 'crypto', name: 'Demo Exchange · Spot & staking', type: 'crypto_exchange', holder: 'ent_person', institution: 'inst_exchange', connection: 'conn_exchange', tier: 'immediate', freshness: 7, opened: '2019-11-01', mode: 'components', unit: SEK, sourceKind: 'api' },
  { id: 'acc_btc_wallet', key: 'btc_wallet', cls: 'crypto', name: 'Cold wallet · BTC', type: 'crypto_wallet', holder: 'ent_person', institution: 'inst_chain', tier: 'days', freshness: 7, opened: '2020-01-01', mode: 'components', unit: SEK, sourceKind: 'api' },
  { id: 'acc_eth_wallet', key: 'eth_wallet', cls: 'crypto', name: 'Cold wallet · ETH', type: 'crypto_wallet', holder: 'ent_person', institution: 'inst_chain', tier: 'days', freshness: 7, opened: '2020-01-01', mode: 'components', unit: SEK, sourceKind: 'api' },
  // Earlier years (prelude.ts): accounts that were closed, and accounts that were emptied but still exist.
  { id: 'acc_youth', key: 'youth', cls: 'cash', name: 'Demo Bank · Youth account', type: 'savings', holder: 'ent_person', institution: 'inst_bank', tier: 'immediate', freshness: 45, opened: '2013-01-01', closed: '2017-03-31', mode: 'total', unit: SEK, sourceKind: 'import' },
  { id: 'acc_travel', key: 'travel', cls: 'cash', name: 'Demo Bank · Travel account', type: 'current', holder: 'ent_person', institution: 'inst_bank', connection: 'conn_bank', tier: 'immediate', freshness: 45, opened: '2018-04-01', mode: 'total', unit: SEK, sourceKind: 'import' },
  { id: 'acc_old_savings', key: 'old_savings', cls: 'cash', name: 'Old Bank · Savings', type: 'savings', holder: 'ent_person', institution: 'inst_old_bank', tier: 'immediate', freshness: 45, opened: '2013-01-01', closed: '2019-06-30', mode: 'total', unit: SEK, sourceKind: 'import' },
  { id: 'acc_old_funds', key: 'old_funds', cls: 'broker', name: 'Old Bank · Fund account', type: 'brokerage', holder: 'ent_person', institution: 'inst_old_bank', tier: 'days', freshness: 7, opened: '2014-03-01', closed: '2018-12-31', mode: 'total', unit: SEK, sourceKind: 'import' },
  { id: 'acc_depot', key: 'depot', cls: 'broker', name: 'Demo Broker · Share depot', type: 'brokerage', holder: 'ent_person', institution: 'inst_broker', connection: 'conn_broker', tier: 'days', freshness: 7, opened: '2017-05-01', mode: 'total', unit: SEK, sourceKind: 'import' },
  { id: 'acc_old_p2p', key: 'old_p2p', cls: 'p2p', name: 'Old P2P · Loan book', type: 'p2p_loan_book', holder: 'ent_person', institution: 'inst_old_p2p', tier: 'months', freshness: 45, opened: '2018-05-01', closed: '2021-06-30', mode: 'total', unit: SEK, sourceKind: 'import' },
  { id: 'acc_futures', key: 'futures', cls: 'crypto', name: 'Demo Exchange · Futures', type: 'crypto_exchange', holder: 'ent_person', institution: 'inst_exchange', connection: 'conn_exchange', tier: 'immediate', freshness: 7, opened: '2020-06-01', mode: 'total', unit: SEK, sourceKind: 'import' },
  { id: 'acc_student_loan', key: 'student_loan', cls: 'liability', name: 'Demo Lender · Student loan', type: 'student_loan', holder: 'ent_person', institution: 'inst_lender', tier: 'n/a', freshness: 400, opened: '2015-09-01', mode: 'total', unit: SEK, sourceKind: 'statement', maturity: '2031-12-31' },
]
const accountId = (key: string) => ACCOUNTS.find(a => a.key === key)!.id

/**
 * The second P2P account: part of the loan book moved to another platform in June 2024 and topped up in August
 * 2025, growing by its interest since. It is carved out of the persona's P2P class, so the class totals stay
 * those of the mockups; the loan book is the rest.
 */
const CROWD_MOVES: [i: number, amount: number][] = [[30, 15000], [44, 3000]]
const CROWD_MONTHLY = 1.007
const crowdValue = (i: number) => Math.round(CROWD_MOVES.reduce((sum, [from, amount]) => sum + (i < from ? 0 : amount * CROWD_MONTHLY ** (i - from)), 0))

/** Deterministic reference rates at each month-end, anchored on the latest REFERENCE quotes. Negative `i` is the prelude. */
function quotes(i: number) {
  const crypto = i >= 0 ? CRYPTO_INDEX[i]! : PRELUDE_CRYPTO_INDEX.at(i) ?? PRELUDE_CRYPTO_INDEX[0]!
  return {
    EUR: new Decimal(LATEST_QUOTES.EUR + 0.38 * (Math.sin(i / 6.5) - Math.sin(59 / 6.5))).toDecimalPlaces(4).toNumber(),
    USD: new Decimal(LATEST_QUOTES.USD + 0.75 * (Math.cos(i / 8) - Math.cos(59 / 8))).toDecimalPlaces(4).toNumber(),
    // Only for the GBP pocket that was opened and never used.
    GBP: new Decimal(12.61 + 0.3 * (Math.sin(i / 9) - Math.sin(59 / 9))).toDecimalPlaces(4).toNumber(),
    // Only for the part of the P2P loan book that is lent out in NOK.
    NOK: new Decimal(0.95 + 0.03 * (Math.sin(i / 7) - Math.sin(59 / 7))).toDecimalPlaces(4).toNumber(),
    BTC: Math.round(LATEST_QUOTES.BTC * crypto / CRYPTO_INDEX[59]!),
    ETH: round2(LATEST_QUOTES.ETH * crypto / CRYPTO_INDEX[59]! * (1 + 0.08 * (Math.sin(i / 4) - Math.sin(59 / 4)))),
  }
}

/** Physical class split: rigs exist from Aug 2023; the rest declines smoothly to the register values. */
function physicalSplit(p: PersonaMonth, before: number) {
  const nonRigLatest = 20375 + 10595
  const nonRig = p.i < 20 ? p.v.physical : Math.round(before + (nonRigLatest - before) * (p.i - 19) / 40)
  const resale = Math.round(nonRig * 10595 / nonRigLatest)
  return { rigs: p.v.physical - nonRig, camera: nonRig - resale, resale }
}

export function buildDemoDataset(): DemoDataset {
  const persona = buildPersona()
  const companies = buildCompanies(persona)
  const konsultEquity = new Map(companies.konsult.map(m => [m.key, m.equity]))
  const holdingEquity = new Map(companies.holding.map(m => [m.key, m.equity]))
  const d: DemoDataset = {
    persona, person: [], entity: [], institution: [], connection: [], account: [], accountValuationMode: [], pocket: [], instrument: [],
    importFile: [], observation: [], price: [], fxRate: [], rule: [], movement: [], movementSplit: [], tag: [], movementTag: [],
    milestone: [], coverageInterval: [], asset: [], ownershipInterest: [], assetEvent: [], companyStatementLine: [],
    shareholderContribution: [], loanBookStatement: [], loanBookEvent: [], closeRevision: [], auditEvent: [], plan: [], scenario: [],
    assumption: [], goal: [],
  }

  // ─── Parties, institutions, connections ──────────────────────────────────────
  d.person.push({ id: DEMO_PERSON_ID, name: 'Demo Person' }, { id: 'demo_co_owner', name: 'Demo Co-owner' })
  d.entity.push(
    { id: 'ent_person', name: 'Demo Person', kind: 'person', personId: DEMO_PERSON_ID },
    { id: 'ent_holding', name: 'Exempel Holding AB', kind: 'company' },
    { id: 'ent_konsult', name: 'Demo Konsult AB', kind: 'company' },
    { id: 'ent_co_owner', name: 'Demo Co-owner', kind: 'person', personId: 'demo_co_owner' },
  )
  d.ownershipInterest.push(
    { id: 'own_holding', holderEntityId: 'ent_person', entityId: 'ent_holding', share: '1', effectiveFrom: '2021-03-01' },
    { id: 'own_konsult', holderEntityId: 'ent_person', entityId: 'ent_konsult', share: '1', effectiveFrom: '2024-09-02' },
  )
  for (const [id, name] of [['inst_bank', 'Demo Bank'], ['inst_broker', 'Demo Broker'], ['inst_social', 'Social trading'],
    ['inst_books', 'Company books'], ['inst_p2p', 'Demo P2P'], ['inst_register', 'Physical assets'], ['inst_exchange', 'Demo Exchange'],
    ['inst_chain', 'Cold wallets (on-chain)'], ['inst_lender', 'Demo Lender'], ['inst_old_bank', 'Old Bank'], ['inst_old_p2p', 'Old P2P'],
    ['inst_crowd', 'Demo Crowd']] as const) d.institution.push({ id, name })
  d.connection.push(
    { id: 'conn_bank', institutionId: 'inst_bank', name: 'Demo Bank via PSD2 (demo)', authState: 'consent_expired', consentExpiry: at('2026-11-17', '09:00:00'), verifiedReadOnly: true },
    { id: 'conn_broker', institutionId: 'inst_broker', name: 'Demo Broker read-only API (demo)', authState: 'ok', verifiedReadOnly: true },
    { id: 'conn_exchange', institutionId: 'inst_exchange', name: 'Demo Exchange view-only key (demo)', authState: 'ok', verifiedReadOnly: true },
  )
  const slugs = assignSlugs(ACCOUNTS.map(a => a.name))
  for (const [index, a] of ACCOUNTS.entries()) {
    d.account.push({ id: a.id, name: a.name, slug: slugs[index]!, type: a.type, holderEntityId: a.holder, institutionId: a.institution, connectionId: a.connection ?? null,
      reportingClass: a.cls, liquidityTier: a.tier, freshnessDays: a.freshness, openedOn: a.opened, closedOn: a.closed ?? null, maturityDate: a.maturity ?? null,
      companyEntityId: a.company ?? null })
    d.accountValuationMode.push({ id: `mode_${a.key}`, accountId: a.id, mode: a.mode, effectiveFrom: a.opened })
  }
  // The GBP pocket was opened with the account and never held anything: pages must not list it as a holding.
  for (const currency of ['SEK', 'EUR', 'USD', 'GBP']) d.pocket.push({ id: `pocket_fx_${currency.toLowerCase()}`, accountId: 'acc_fx_buffer', currency })
  d.instrument.push(
    { id: 'ins_btc', name: 'Bitcoin', kind: 'token', symbol: 'BTC', chain: 'bitcoin', quoteUnit: SEK },
    { id: 'ins_eth', name: 'Ether', kind: 'token', symbol: 'ETH', chain: 'ethereum', quoteUnit: SEK },
  )
  const importFile = (id: string, parser: string, created: string) =>
    d.importFile.push({ id, checksum: createHash('sha256').update(id).digest('hex'), parser, parserVersion: '1.0.0', status: 'committed', createdAt: created })
  importFile('imp_p2p_2026_11', 'demo-p2p-statement', at('2026-11-24'))
  importFile('imp_sie_holding', 'sie4', at('2026-11-05'))
  importFile('imp_sie_konsult', 'sie4', at('2026-11-05'))
  importFile('imp_social_csv', 'generic-csv', at('2026-11-02'))
  importFile('imp_crowd_csv', 'generic-csv', at('2026-11-20'))

  // ─── Prices and FX ───────────────────────────────────────────────────────────
  const quoteRows = new Map<number, { fx: Record<'EUR' | 'USD' | 'GBP', string | null>, price: Record<'BTC' | 'ETH', string> }>()
  for (const p of persona) {
    const date = p.i === 59 ? LATEST_DATE : monthEnd(p.key), q = quotes(p.i), recorded = at(p.i === 59 ? date : nextDay(date), '05:00:00')
    const ids = { fx: { EUR: hashId('fx', 'EUR', date), USD: hashId('fx', 'USD', date) as string | null, GBP: hashId('fx', 'GBP', date) }, price: { BTC: hashId('px', 'BTC', date), ETH: hashId('px', 'ETH', date) } }
    d.fxRate.push({ id: ids.fx.EUR, base: 'EUR', quote: SEK, effectiveDate: date, provider: 'demo-central-bank', rate: dec(q.EUR, 10), recordedAt: recorded })
    d.fxRate.push({ id: ids.fx.GBP, base: 'GBP', quote: SEK, effectiveDate: date, provider: 'demo-central-bank', rate: dec(q.GBP, 10), recordedAt: recorded })
    // NOK converts the P2P loan book's NOK lines on its page. No value is in NOK, so no close has it as an input.
    d.fxRate.push({ id: hashId('fx', 'NOK', date), base: 'NOK', quote: SEK, effectiveDate: date, provider: 'demo-central-bank', rate: dec(q.NOK, 10), recordedAt: recorded })
    // July 2026: the USD/SEK fix is missing at month-end (the "incomplete" month in the mockups).
    if (p.gap?.key === 'broker') ids.fx.USD = null
    else d.fxRate.push({ id: ids.fx.USD!, base: 'USD', quote: SEK, effectiveDate: date, provider: 'demo-central-bank', rate: dec(q.USD, 10), recordedAt: recorded })
    d.price.push({ id: ids.price.BTC, instrumentId: 'ins_btc', effectiveDate: date, provider: 'demo-market-data', unit: SEK, amount: dec(q.BTC, 10), recordedAt: recorded })
    d.price.push({ id: ids.price.ETH, instrumentId: 'ins_eth', effectiveDate: date, provider: 'demo-market-data', unit: SEK, amount: dec(q.ETH, 10), recordedAt: recorded })
    quoteRows.set(p.i, ids)
  }

  // ─── Observations ────────────────────────────────────────────────────────────
  const monthObs = new Map<number, string[]>()
  const observe = (p: PersonaMonth, key: string, o: Partial<Insert<typeof s.observation>> & { amount?: string | null, quantity?: string | null, unit: string }, part = 'total') => {
    const spec = ACCOUNTS.find(a => a.key === key)!
    const date = p.i === 59 ? LATEST_DATE : monthEnd(p.key)
    const fingerprint = `${spec.id}:${p.key}:${part}`
    const sourceKind = spec.cls === 'cash' && p.i <= 18 ? 'import' : spec.sourceKind
    const row: Insert<typeof s.observation> = {
      id: hashId('obs', fingerprint, o.revisionOf ?? ''), accountId: spec.id, scope: 'account_total', effectiveDate: date,
      recordedAt: at(p.i === 59 ? date : nextDay(date)), sourceKind, sourceScope: DEMO_SOURCE_SCOPE, sourceFingerprint: fingerprint,
      parserVersion: sourceKind === 'import' || sourceKind === 'statement' ? '1.0.0' : null,
      confidence: p.i <= 18 ? 'backfilled' : 'reported', ...o,
    }
    d.observation.push(row)
    if (!monthObs.has(p.i)) monthObs.set(p.i, [])
    monthObs.get(p.i)!.push(row.id!)
    return row
  }
  const money = (n: number) => dec(n)
  let physicalBefore = 0
  let savingsAccrued = 0
  const iskValue = new Map<number, number>(), kfValue = new Map<number, number>()
  for (const p of persona) {
    const latest = p.i === 59
    const q = quotes(p.i)
    // Cash: three accounts; the EUR buffer is held as SEK, EUR and USD pockets.
    const [spending, savings, buffer] = splitClass('cash', p, latest)
    observe(p, 'spending', { amount: money(spending!), unit: SEK })
    // Savings pays interest once a year from 2026: it accrues month by month and is part of the balance the
    // statement shows, but cannot be withdrawn before the bank credits it on 31 December (D-0030).
    if (p.y === 2026) savingsAccrued += round2(savings! * SAVINGS_RATE / 12)
    observe(p, 'savings', { amount: money(savings!), unit: SEK, ...(p.y === 2026 ? { accrued: dec(savingsAccrued) } : {}) })
    const eur = latest ? 8400.50 : round2(buffer! * .76 / q.EUR)
    const usd = latest ? 2640.25 : round2(buffer! * .21 / q.USD)
    const sekPocket = new Decimal(buffer!).minus(new Decimal(eur).times(q.EUR)).minus(new Decimal(usd).times(q.USD)).toDecimalPlaces(2)
    const snapshot = `snap:acc_fx_buffer:${p.key}`
    for (const [currency, amount] of [['SEK', sekPocket], ['EUR', eur], ['USD', usd], ['GBP', 0]] as const) {
      observe(p, 'fx_buffer', { scope: 'pocket', pocketId: `pocket_fx_${currency.toLowerCase()}`, amount: dec(amount), unit: currency,
        snapshotSetId: snapshot, complete: true }, `pocket:${currency}`)
    }
    // Brokerage: ISK and KF in SEK, the social-trading portfolio in USD.
    const [isk, kf, social] = splitClass('broker', p, latest, p.brokerFull)
    observe(p, 'isk', { amount: money(isk!), unit: SEK })
    iskValue.set(p.i, isk!)
    observe(p, 'kf', { amount: money(kf!), unit: SEK })
    kfValue.set(p.i, kf!)
    observe(p, 'social', { amount: dec(round2(social! / q.USD)), unit: 'USD', importRef: latest ? 'imp_social_csv' : null })
    // Companies: equity mode, book equity from the monthly statements.
    observe(p, 'holding', { amount: money(holdingEquity.get(p.key)!), unit: SEK, importRef: 'imp_sie_holding' })
    if (konsultEquity.has(p.key)) observe(p, 'konsult', { amount: money(konsultEquity.get(p.key)!), unit: SEK, importRef: 'imp_sie_konsult' })
    // P2P: months 3 and 4 have no statement (unknown, shown as a gap). The loan book is the class less the
    // account at the second platform, which is known by its value alone.
    const crowd = crowdValue(p.i), book = p.v.p2p - crowd
    if (p.gap?.key !== 'p2p') {
      if (p.revised) {
        const first = observe(p, 'p2p', { amount: money(book + 1800), unit: SEK })
        observe(p, 'p2p', { amount: money(book), unit: SEK, revisionOf: first.id!, sourceFingerprint: `acc_p2p:${p.key}:total:rev2`,
          recordedAt: at('2026-04-21'), reason: 'Late statement corrected a double-counted repayment' }, 'total:rev2')
      } else {
        observe(p, 'p2p', { amount: money(book), unit: SEK, importRef: latest ? 'imp_p2p_2026_11' : null })
      }
    }
    if (crowd) observe(p, 'crowd', { amount: money(crowd), unit: SEK, importRef: latest ? 'imp_crowd_csv' : null })
    // Physical register accounts.
    if (p.i === 19) physicalBefore = p.v.physical
    const phys = physicalSplit(p, physicalBefore || p.v.physical)
    if (p.i >= 20) observe(p, 'rigs', { amount: money(phys.rigs), unit: SEK })
    observe(p, 'camera', { amount: money(phys.camera), unit: SEK })
    observe(p, 'resale', { amount: money(phys.resale), unit: SEK })
    // Crypto: positions priced at month-end. BTC share of the class drifts as in design/rev5/crypto-p2p.js.
    const [exchange, btcWallet, ethWallet] = splitClass('crypto', p, latest)
    const btcTotal = Math.round(p.v.crypto * (.72 + .055 * Math.sin((p.i - 59) / 7)))
    const positions: [string, 'BTC' | 'ETH', number][] = [
      ['exchange', 'BTC', btcTotal - btcWallet!], ['exchange', 'ETH', exchange! - (btcTotal - btcWallet!)],
      ['btc_wallet', 'BTC', btcWallet!], ['eth_wallet', 'ETH', ethWallet!],
    ]
    for (const [key, coin, value] of positions) {
      observe(p, key, { scope: 'position', instrumentId: coin === 'BTC' ? 'ins_btc' : 'ins_eth', amount: null,
        quantity: new Decimal(value).dividedBy(q[coin]).toDecimalPlaces(10).toFixed(), unit: coin,
        snapshotSetId: `snap:${accountId(key)}:${p.key}`, complete: true }, `position:${coin}`)
    }
    // Liability: outstanding principal, positive.
    observe(p, 'student_loan', { amount: money(p.loan), unit: SEK })
  }

  // ─── Earlier years, Jan 2013 – Nov 2021 (prelude.ts) ─────────────────────────
  // Month-end balances from old statements: backfilled totals per account, rates and prices from the
  // month the first foreign or priced holding appears, and a recorded zero where an account was emptied.
  const prelude = buildPrelude()
  const earlyObs = new Map<string, string[]>()
  const earlyQuotes = new Map<string, { fx: string[], prices: string[] }>()
  for (const m of prelude) {
    const date = monthEnd(m.key), q = quotes(m.i), recorded = at(nextDay(date), '05:00:00')
    const ids = { fx: [] as string[], prices: [] as string[] }
    if (m.key >= '2020-04') {
      for (const currency of ['EUR', 'USD', 'GBP'] as const) {
        ids.fx.push(hashId('fx', currency, date))
        d.fxRate.push({ id: ids.fx.at(-1)!, base: currency, quote: SEK, effectiveDate: date, provider: 'demo-central-bank', rate: dec(q[currency], 10), recordedAt: recorded })
      }
    }
    if (m.key >= '2019-11') {
      for (const coin of ['BTC', 'ETH'] as const) {
        ids.prices.push(hashId('px', coin, date))
        d.price.push({ id: ids.prices.at(-1)!, instrumentId: coin === 'BTC' ? 'ins_btc' : 'ins_eth', effectiveDate: date, provider: 'demo-market-data', unit: SEK, amount: dec(q[coin], 10), recordedAt: recorded })
      }
    }
    earlyQuotes.set(m.key, ids)
    const record = (key: string, o: Partial<Insert<typeof s.observation>> & { unit: string }, part = 'total') => {
      const id = accountId(key), fingerprint = `${id}:${m.key}:${part}`
      const row: Insert<typeof s.observation> = { id: hashId('obs', fingerprint, ''), accountId: id, scope: 'account_total', effectiveDate: date,
        recordedAt: at(nextDay(date)), sourceKind: 'import', sourceScope: DEMO_SOURCE_SCOPE, sourceFingerprint: fingerprint, parserVersion: '1.0.0',
        confidence: 'backfilled', ...o }
      d.observation.push(row)
      earlyObs.set(m.key, [...(earlyObs.get(m.key) ?? []), row.id!])
    }
    for (const [key, value] of Object.entries(m.values)) {
      // The register values physical assets from their purchase events; no statement is needed.
      if (key === 'camera' || key === 'resale') continue
      if (value === 0) {
        if (m.emptied.includes(key)) record(key, { status: 'explicit_zero', unit: SEK, reason: 'Balance moved out' })
      } else if (key === 'fx_buffer') {
        const eur = round2(value * .76 / q.EUR), usd = round2(value * .21 / q.USD)
        const sek = new Decimal(value).minus(new Decimal(eur).times(q.EUR)).minus(new Decimal(usd).times(q.USD)).toDecimalPlaces(2)
        for (const [currency, amount] of [['SEK', sek], ['EUR', eur], ['USD', usd], ['GBP', 0]] as const) {
          record(key, { scope: 'pocket', pocketId: `pocket_fx_${currency.toLowerCase()}`, amount: dec(amount), unit: currency,
            snapshotSetId: `snap:acc_fx_buffer:${m.key}`, complete: true }, `pocket:${currency}`)
        }
      } else if (key === 'exchange' || key === 'btc_wallet' || key === 'eth_wallet') {
        const coins: ['BTC' | 'ETH', number][] = key === 'exchange' ? [['BTC', value * .7], ['ETH', value * .3]] : [[key === 'btc_wallet' ? 'BTC' : 'ETH', value]]
        for (const [coin, part] of coins) {
          record(key, { scope: 'position', instrumentId: coin === 'BTC' ? 'ins_btc' : 'ins_eth', amount: null,
            quantity: new Decimal(part).dividedBy(q[coin]).toDecimalPlaces(10).toFixed(), unit: coin,
            snapshotSetId: `snap:${accountId(key)}:${m.key}`, complete: true }, `position:${coin}`)
        }
      } else if (key === 'social') {
        record(key, { amount: dec(round2(value / q.USD)), unit: 'USD' })
      } else {
        record(key, { amount: money(value), unit: SEK })
      }
    }
  }

  // ─── ISK holdings (design/rev5/account-broker.js) ────────────────────────────
  // Informational positions on the ISK, which stays in `total` mode: the account total remains the valued
  // figure and the positions explain it. Prices a year apart give each holding's one-year return.
  const ISK_POSITIONS: [id: string, name: string, kind: 'fund' | 'stock', symbol: string, units: number, price: number, change: number, currency: string][] = [
    ['ins_global_a', 'Global Index Fund A', 'fund', 'GIFA', 1880, 312.48, .482, SEK],
    ['ins_nordic', 'Nordic Index Fund', 'fund', 'NOIF', 1557, 188.92, .315, SEK],
    ['ins_demo_industri', 'Demo Industri AB', 'stock', 'DIND', 840, 246.50, .660, SEK],
    ['ins_nordtech', 'Nordtech AB', 'stock', 'NTEC', 580, 298, -.083, SEK],
    ['ins_emerging', 'Emerging Markets Fund', 'fund', 'EMMF', 980, 141.07, .124, SEK],
    ['ins_exempel_fast', 'Exempel Fastigheter AB', 'stock', 'EXFA', 1385, 87.35, .217, SEK],
    ['ins_demo_health', 'Demo Health Corp', 'stock', 'DHC', 170, 64.20, .359, 'USD'],
    ['ins_short_bond', 'Short Bond Fund', 'fund', 'SBFD', 655, 104.66, .031, SEK],
  ]
  for (const [id, name, kind, symbol, units, price, change, currency] of ISK_POSITIONS) {
    d.instrument.push({ id, name, kind, symbol, quoteUnit: currency })
    for (const [date, amount] of [['2025-11-28', price / (1 + change)], [LATEST_DATE, price]] as const) {
      d.price.push({ id: hashId('px', symbol, date), instrumentId: id, effectiveDate: date, provider: 'demo-market-data', unit: currency,
        amount: dec(amount, 4), recordedAt: at(date, '17:30:00') })
    }
    const fingerprint = `acc_isk:2026-11:position:${symbol}`
    d.observation.push({ id: hashId('obs', fingerprint, ''), accountId: 'acc_isk', scope: 'position', instrumentId: id, effectiveDate: LATEST_DATE,
      recordedAt: at(LATEST_DATE), quantity: dec(units, 10), unit: symbol, sourceKind: 'api', sourceScope: DEMO_SOURCE_SCOPE,
      sourceFingerprint: fingerprint, snapshotSetId: 'snap:acc_isk:2026-11', complete: true })
  }
  // Month-end positions from June 2023, when the broker's API was connected: the account page stacks its history by
  // holding from there, and shows the undivided total before. Some holdings were bought along the way (`from`),
  // one was weighted down (`past`), and Demo Skog AB was sold in 2025 and is in no later snapshot.
  const ISK_FIRST = 18
  const ISK_PAST: Record<string, { from?: number, past?: number }> = {
    ins_demo_health: { from: 40 }, ins_short_bond: { from: 30 }, ins_nordtech: { past: 1.7 }, ins_emerging: { from: 24 },
  }
  // The broker's API also reports the money in the account: a cash balance next to every set of positions.
  d.pocket.push({ id: 'pocket_isk_sek', accountId: 'acc_isk', currency: SEK })
  const iskCash = (month: string, date: string, recorded: string, cash: Decimal) => {
    const fingerprint = `acc_isk:${month}:pocket:SEK`
    d.observation.push({ id: hashId('obs', fingerprint, ''), accountId: 'acc_isk', scope: 'pocket', pocketId: 'pocket_isk_sek', effectiveDate: date,
      recordedAt: recorded, amount: dec(Decimal.max(0, cash), 2), unit: SEK, sourceKind: 'api', sourceScope: DEMO_SOURCE_SCOPE,
      sourceFingerprint: fingerprint, snapshotSetId: `snap:acc_isk:${month}`, complete: true })
  }
  const SKOG = { id: 'ins_demo_skog', symbol: 'DSKG', price: 132.4, change: .09, until: 44, weight: 150_000 }
  d.instrument.push({ id: SKOG.id, name: 'Demo Skog AB', kind: 'stock', symbol: SKOG.symbol, quoteUnit: SEK })
  const iskPrice = (price: number, change: number, i: number, wobble: number) =>
    price * (1 + change) ** ((i - 59) / 12) * (1 + .035 * Math.sin(i * wobble) - .035 * Math.sin(59 * wobble))
  for (const p of persona) {
    if (p.i < ISK_FIRST || p.i === 59) continue
    const date = monthEnd(p.key), usd = quotes(p.i).USD
    const lots = [
      ...ISK_POSITIONS.map(([id, , , symbol, units, price, change, currency], n) => {
        const { from = 0, past = 1 } = ISK_PAST[id] ?? {}
        // Weight: today's value, faded in over the half year after the purchase, or heavier in the past.
        const weight = p.i < from ? 0 : units * price * (currency === 'USD' ? LATEST_QUOTES.USD : 1)
          * Math.min(1, (p.i - from + 1) / 6) * (1 + (past - 1) * (59 - p.i) / (59 - ISK_FIRST))
        return { id, symbol, currency, weight, price: iskPrice(price, change, p.i, .9 + n * .23) }
      }),
      { id: SKOG.id, symbol: SKOG.symbol, currency: SEK, weight: p.i > SKOG.until ? 0 : SKOG.weight * Math.min(1, (SKOG.until - p.i + 1) / 4),
        price: iskPrice(SKOG.price, SKOG.change, p.i, 1.7) },
    ]
    const invested = iskValue.get(p.i)! * (.955 + .02 * Math.sin(p.i / 3))
    const weights = lots.reduce((total, lot) => total + lot.weight, 0)
    // What the positions come to at the prices and the rate on record for the month-end (July 2026 has no USD
    // rate of its own and is read at June's): the broker's cash balance is the rest of the account's value.
    const usdOnRecord = p.gap?.key === 'broker' ? quotes(p.i - 1).USD : usd
    let explained = new Decimal(0)
    for (const lot of lots) {
      // November 2025 keeps its one price from the 28th: the holdings' one-year return is measured from it.
      if (p.key !== '2025-11' && (lot.weight || p.i <= SKOG.until + 1 || lot.id !== SKOG.id)) {
        d.price.push({ id: hashId('px', lot.symbol, date), instrumentId: lot.id, effectiveDate: date, provider: 'demo-market-data', unit: lot.currency,
          amount: dec(lot.price, 4), recordedAt: at(nextDay(date), '05:00:00') })
      }
      if (!lot.weight) continue
      const fingerprint = `acc_isk:${p.key}:position:${lot.symbol}`
      const priced = p.key === '2025-11' && lot.id !== SKOG.id ? ISK_POSITIONS.find(([id]) => id === lot.id)![5] / (1 + ISK_POSITIONS.find(([id]) => id === lot.id)![6]) : lot.price
      const quantity = invested * lot.weight / weights / (priced * (lot.currency === 'USD' ? usd : 1))
      explained = explained.plus(new Decimal(dec(quantity, 4)).times(dec(priced, 4)).times(lot.currency === 'USD' ? dec(usdOnRecord, 10) : 1))
      d.observation.push({ id: hashId('obs', fingerprint, ''), accountId: 'acc_isk', scope: 'position', instrumentId: lot.id, effectiveDate: date,
        recordedAt: at(nextDay(date)), quantity: dec(quantity, 4), unit: lot.symbol, sourceKind: 'api', sourceScope: DEMO_SOURCE_SCOPE,
        sourceFingerprint: fingerprint, snapshotSetId: `snap:acc_isk:${p.key}`, complete: true })
    }
    iskCash(p.key, date, at(nextDay(date)), new Decimal(iskValue.get(p.i)!).minus(explained))
  }
  iskCash('2026-11', LATEST_DATE, at(LATEST_DATE), ISK_POSITIONS.reduce((left, [, , , , units, price, , currency]) =>
    left.minus(new Decimal(units).times(dec(price, 4)).times(currency === 'USD' ? dec(quotes(59).USD, 10) : 1)), new Decimal(iskValue.get(59)!)))

  // ─── KF holdings: rebuilt from the trades of an imported file ────────────────
  // The KF is followed by its total. A transactions file gave its positions from June 2026 and, as the only
  // prices, those of its trades: there is no cash balance and no price since the last trade of each fund. Its page
  // shows the funds at those prices and the rest of the value as "Price change and cash", never as cash alone.
  const KF_FUNDS: { id: string, name: string, symbol: string, share: number, trades: [i: number, date: string, price: number][] }[] = [
    { id: 'ins_kf_world', name: 'Demo World Equity Fund', symbol: 'DWEF', share: .68, trades: [[53, '2026-05-20', 241.10], [56, '2026-08-14', 252.70]] },
    { id: 'ins_kf_bond', name: 'Demo Nordic Bond Fund', symbol: 'DNBF', share: .27, trades: [[53, '2026-05-20', 118.40], [58, '2026-10-09', 119.85]] },
  ]
  for (const fund of KF_FUNDS) {
    d.instrument.push({ id: fund.id, name: fund.name, kind: 'fund', symbol: fund.symbol, quoteUnit: SEK })
    for (const [, date, price] of fund.trades) {
      d.price.push({ id: hashId('px', fund.symbol, date), instrumentId: fund.id, effectiveDate: date, provider: 'trade:demo', unit: SEK,
        amount: dec(price, 4), recordedAt: at('2026-11-02', '09:00:00') })
    }
    for (const p of persona) {
      if (p.i < 54) continue
      // Units change only with a trade: each one put the fund's share of the account's value then into it.
      const [bought, , price] = fund.trades.findLast(([i]) => i <= p.i)!
      const date = p.i === 59 ? LATEST_DATE : monthEnd(p.key), fingerprint = `acc_kf:${p.key}:position:${fund.symbol}`
      d.observation.push({ id: hashId('obs', fingerprint, ''), accountId: 'acc_kf', scope: 'position', instrumentId: fund.id, effectiveDate: date,
        recordedAt: at('2026-11-02', '09:00:00'), quantity: dec(kfValue.get(bought)! * fund.share / price, 4), unit: fund.symbol,
        sourceKind: 'reconstructed', sourceScope: DEMO_SOURCE_SCOPE, sourceFingerprint: fingerprint, confidence: 'estimated',
        reason: `Rebuilt from the trades since ${fund.trades[0]![1]}` })
    }
  }

  // ─── P2P loan book ───────────────────────────────────────────────────────────
  for (const p of persona) {
    if (p.gap?.key === 'p2p') continue
    // The book is lent out in three currencies: mostly kronor, a part in EUR and a part in NOK.
    const date = p.i === 59 ? '2026-11-23' : monthEnd(p.key), fx = quotes(p.i).EUR, nok = quotes(p.i).NOK
    // What the statement adds up to: the account's value, which is the class less the second platform.
    const book = p.v.p2p - crowdValue(p.i)
    const impairment = p.key >= '2026-08' ? 3700 : 0
    const evidence = impairment ? 'Demo P2P impairment schedule (claim 12 in default)' : null
    if (p.i === 59) {
      // Principal is what is left of the value after the EUR and NOK parts, the cash and the impairment; the bands add up
      // to what performs. The uninvested cash is 4 590 kronor in all, 1 200 NOK of it on the NOK account.
      const cash = 4590 - Math.round(1200 * nok)
      const principal = Math.round(book - 2500 * fx - 8000 * nok - cash + 3700)
      d.loanBookStatement.push(
        { id: hashId('lb', p.key, 'SEK'), accountId: 'acc_p2p', effectiveDate: date, currency: SEK, cash: String(cash), principal: String(principal), impairment: '3700',
          impairmentEvidence: evidence, latePrincipal: '5900',
          maturityBands: { '<=3m': '21800', '3-6m': '17600', '6-12m': '11200', '>12m': String(principal + Math.round(2250 * fx) + Math.round(6800 * nok) - 5900 - 3700 - 50600) } },
        { id: hashId('lb', p.key, 'EUR'), accountId: 'acc_p2p', effectiveDate: date, currency: 'EUR', cash: '250', principal: '2250', impairment: '0' },
        { id: hashId('lb', p.key, 'NOK'), accountId: 'acc_p2p', effectiveDate: date, currency: 'NOK', cash: '1200', principal: '6800', impairment: '0' },
      )
      continue
    }
    const eurNet = round2(2500 * p.v.p2p / 91300), nokNet = round2(8000 * p.v.p2p / 91300)
    const sekNet = new Decimal(book).minus(new Decimal(eurNet).times(fx)).minus(new Decimal(nokNet).times(nok)).toDecimalPlaces(2).toNumber()
    const sekCash = Math.round(sekNet * .07), eurCash = round2(eurNet * .1), nokCash = round2(nokNet * .15)
    d.loanBookStatement.push(
      { id: hashId('lb', p.key, 'SEK'), accountId: 'acc_p2p', effectiveDate: date, currency: SEK, cash: dec(sekCash),
        principal: dec(new Decimal(sekNet).minus(sekCash).plus(impairment)), impairment: dec(impairment), impairmentEvidence: evidence },
      { id: hashId('lb', p.key, 'EUR'), accountId: 'acc_p2p', effectiveDate: date, currency: 'EUR', cash: dec(eurCash),
        principal: dec(new Decimal(eurNet).minus(eurCash)), impairment: '0' },
      { id: hashId('lb', p.key, 'NOK'), accountId: 'acc_p2p', effectiveDate: date, currency: 'NOK', cash: dec(nokCash),
        principal: dec(new Decimal(nokNet).minus(nokCash)), impairment: '0' },
    )
  }

  // ─── Rules, tags, milestones ─────────────────────────────────────────────────
  const COUNTERPARTY = { housing: 'Demo Housing Co-op', groceries: 'Demo Grocer', leisure: 'Demo Cinema & Sports', transport: 'Demo Rail',
    other: 'Demo Department Store', health: 'Demo Pharmacy' } as const
  type Category = keyof typeof COUNTERPARTY
  d.rule.push({ id: 'rule_salary', name: 'Salary', priority: 10, matchers: [{ field: 'payer', pattern: 'Demo Employer AB' }], flowType: 'income' })
  d.rule.push({ id: 'rule_loan', name: 'Student loan principal', priority: 20, matchers: [{ field: 'payee', pattern: 'Demo Lender' }], flowType: 'debt_principal' })
  Object.entries(COUNTERPARTY).forEach(([category, payee], n) => d.rule.push({ id: `rule_${category}`, name: `${payee} is ${category}`,
    priority: 30 + n * 10, matchers: [{ field: 'payee', pattern: payee }], flowType: 'spending', category: category as Category }))
  d.tag.push({ id: 'tag_motorcycle', name: 'Motorcycle' }, { id: 'tag_holiday_2025', name: 'Holiday 2025' })
  const TAGGED: { month: string, day: number, label: string, cost: number, tag: string, category: Category, payee: string }[] = [
    { month: '2026-05', day: 20, label: 'Motorcycle licence', cost: 23800, tag: 'tag_motorcycle', category: 'transport', payee: 'Demo Driving School' },
    { month: '2026-06', day: 6, label: 'Helmet & gear', cost: 12400, tag: 'tag_motorcycle', category: 'transport', payee: 'Demo Moto Shop' },
    { month: '2026-09', day: 14, label: 'Protective gear', cost: 5900, tag: 'tag_motorcycle', category: 'transport', payee: 'Demo Moto Shop' },
    { month: '2025-04', day: 3, label: 'Flights', cost: 8400, tag: 'tag_holiday_2025', category: 'leisure', payee: 'Demo Airline' },
    { month: '2025-07', day: 2, label: 'Accommodation', cost: 14700, tag: 'tag_holiday_2025', category: 'leisure', payee: 'Demo Holiday Rentals' },
    { month: '2025-08', day: 11, label: 'Local spending', cost: 9800, tag: 'tag_holiday_2025', category: 'leisure', payee: 'Demo Travel Card' },
  ]
  d.milestone.push(
    { id: 'ms_rigs', date: '2023-08-18', label: 'First mining rigs' },
    { id: 'ms_company', date: '2024-09-02', label: 'Founded company' },
    { id: 'ms_rig_sold', date: '2025-12-12', label: 'First rig sold' },
    { id: 'ms_licence', date: '2026-05-20', label: 'Motorcycle licence', tagId: 'tag_motorcycle' },
    { id: 'ms_motorcycle', date: '2027-05-15', label: 'Motorcycle', tagId: 'tag_motorcycle', planned: true },
  )

  // ─── Movements ───────────────────────────────────────────────────────────────
  const move = (account: string, date: string, amount: number, flowType: Insert<typeof s.movement>['flowType'], description: string,
    extra: Partial<Insert<typeof s.movement>> = {}) => {
    const fingerprint = `${account}:${date}:${description}:${amount}`
    const row: Insert<typeof s.movement> = { id: hashId('mov', fingerprint), accountId: account, effectiveDate: date, amount: dec(amount), unit: SEK,
      flowType, description, sourceKind: 'import', sourceScope: DEMO_SOURCE_SCOPE, sourceFingerprint: fingerprint, ...extra }
    d.movement.push(row)
    return row.id!
  }
  let transferNo = 0
  const transfer = (from: string, to: string, outDate: string, inDate: string, amount: number, description: string) => {
    const group = `tg_${String(++transferNo).padStart(4, '0')}`
    move(from, outDate, -amount, 'transfer', description, { transferGroup: group, classification: 'transfer_link' })
    move(to, inDate, amount, 'transfer', description, { transferGroup: group, classification: 'transfer_link' })
  }
  const SHARES: [Category, number, number][] = [['housing', .4, 1], ['groceries', .19, 12], ['leisure', .16, 18], ['transport', .09, 9], ['other', .12, 21], ['health', .04, 15]]
  for (const p of persona) {
    if (!p.flow) continue
    const day = (n: number) => `${p.key}-${pad(Math.min(n, Number(monthEnd(p.key).slice(8))))}`
    const spending = accountId('spending'), savings = accountId('savings')
    move(spending, day(25), p.flow.salary, 'income', 'Salary', { counterparty: 'Demo Employer AB', classification: 'rule', ruleId: 'rule_salary' })
    if (p.m === 11) move(spending, day(23), p.flow.other, 'income', 'Year-end bonus', { counterparty: 'Demo Employer AB', classification: 'rule', ruleId: 'rule_salary' })
    if (p.m === 5) move(spending, day(8), p.flow.other, 'tax', 'Income tax refund', { counterparty: 'Demo Tax Agency' })
    if (p.flow.dividend) move(savings, day(28), p.flow.dividend, 'dividend', 'Dividend after tax', { counterparty: 'Exempel Holding AB' })
    move(spending, day(27), -p.flow.amort, 'debt_principal', 'Student loan instalment', { counterparty: 'Demo Lender', classification: 'rule', ruleId: 'rule_loan' })
    move(accountId('student_loan'), day(27), -p.flow.amort, 'debt_principal', 'Instalment received', { counterparty: 'Demo Person' })
    // Spending: tagged purchases first, the rest split over the fixed categories.
    const tagged = TAGGED.filter(t => t.month === p.key)
    for (const t of tagged) {
      const id = move(spending, day(t.day), -t.cost, 'spending', t.label, { category: t.category, counterparty: t.payee })
      d.movementTag.push({ movementId: id, tagId: t.tag })
    }
    const rest = p.flow.spend - tagged.reduce((sum, t) => sum + t.cost, 0)
    let left = rest
    SHARES.forEach(([category, share, dayOfMonth], n) => {
      const amount = n === SHARES.length - 1 ? left : Math.round(rest * share)
      left -= amount
      // Feb 2025: the card feed was down for part of the month, so groceries and other purchases are missing.
      if (p.key === '2025-02' && (category === 'groceries' || category === 'other')) return
      if (amount <= 0) return
      if (category === 'other' && p.m === 11) {
        const id = move(spending, day(dayOfMonth), -amount, 'spending', 'Card purchases', { counterparty: COUNTERPARTY.other })
        const gifts = Math.round(amount * .4)
        d.movementSplit.push({ id: hashId('split', id, 'leisure'), movementId: id, amount: dec(-gifts), flowType: 'spending', category: 'leisure' },
          { id: hashId('split', id, 'other'), movementId: id, amount: dec(-(amount - gifts)), flowType: 'spending', category: 'other' })
        return
      }
      move(spending, day(dayOfMonth), -amount, 'spending', 'Card purchases', { category, counterparty: COUNTERPARTY[category],
        classification: 'rule', ruleId: `rule_${category}` })
    })
    // Own-account transfers: new money to savings, then monthly purchases from savings.
    transfer(spending, savings, day(26), day(26), p.contribution, 'Monthly savings')
    const isk = Math.round(p.buy * .6 / 100) * 100
    if (p.key === '2026-01') transfer(savings, accountId('isk'), '2026-01-31', '2026-02-02', isk, 'Fund purchase (in transit)')
    else transfer(savings, accountId('isk'), day(27), day(27), isk, 'Fund purchase')
    transfer(savings, accountId('kf'), day(27), day(27), p.buy - isk, 'Fund purchase')
    transfer(savings, accountId('exchange'), day(5), day(5), p.dca, 'Crypto savings plan')
    if (p.sweep) { transfer(savings, accountId('isk'), day(28), day(28), p.sweep * .6, 'Cash sweep'); transfer(savings, accountId('kf'), day(28), day(28), p.sweep * .4, 'Cash sweep') }
    if (p.cryptoSale) transfer(accountId('exchange'), savings, day(15), day(16), Math.round(p.cryptoSale), 'Crypto profit-taking')
    if (p.p2pWindDown) transfer(accountId('p2p'), savings, day(3), day(4), Math.round(p.p2pWindDown), 'P2P withdrawal')
    for (const [i, amount] of CROWD_MOVES) if (i === p.i) transfer(accountId('p2p'), accountId('crowd'), day(10), day(12), amount, 'Moved to Demo Crowd')
  }
  // The social-trading portfolio is followed by its total: no holdings, only what its export lists, in USD. Its
  // page shows the money in and out: two dividends of one day as one row, and not the rows that are no such
  // thing (a position opened, a fee) or that moved nothing (a dividend rounded to nothing).
  const social = accountId('social'), usd = { unit: 'USD', importRef: 'imp_social_csv' }
  for (const [date, amount] of [['2020-09-14', 3300], ['2021-03-08', 2000]] as const) move(social, date, amount, 'transfer', 'Deposit', { ...usd, counterparty: 'Card deposit' })
  for (const [date, amount, payer] of [['2025-12-15', 21.4, 'Demo Health Corp'], ['2026-03-16', 18.75, 'Example Utilities Inc'], ['2026-06-15', 24.1, 'Demo Health Corp'],
    ['2026-09-14', 19.6, 'Example Utilities Inc'], ['2026-09-14', 0.35, 'Demo Robotics Inc'], ['2026-09-30', 0, 'Demo Robotics Inc']] as const) move(social, date, amount, 'dividend', 'Dividend', { ...usd, counterparty: payer })
  for (const [date, name] of [['2026-08-04', 'Demo Robotics Inc'], ['2026-10-12', 'Example Utilities Inc'], ['2026-11-09', 'Demo Health Corp']] as const)
    move(social, date, 0, 'investment_reallocation', 'Open Position', { ...usd, counterparty: name })
  move(social, '2026-10-01', -4.2, 'fee', 'Overnight fee', { ...usd, counterparty: 'Social trading' })
  // Company capital flows (net worth unchanged).
  move(accountId('savings'), '2024-09-02', -25000, 'investment_reallocation', 'Share capital Demo Konsult AB', { counterparty: 'Demo Konsult AB' })
  for (const r of REPAYMENTS) move(accountId('savings'), r.date, r.amount, 'investment_reallocation', 'Repaid conditional contribution', { counterparty: 'Exempel Holding AB' })
  for (const c of CONTRIBUTIONS.filter(c => c.company === 'konsult')) move(accountId('savings'), c.date, -c.amount, 'investment_reallocation', 'Conditional shareholder contribution', { counterparty: 'Demo Konsult AB' })

  d.coverageInterval.push(
    { id: 'cov_spending_1', accountId: 'acc_spending', from: '2022-01-01', to: '2025-01-31', complete: true, evidence: 'Bank CSV export' },
    { id: 'cov_spending_2', accountId: 'acc_spending', from: '2025-02-01', to: '2025-02-28', complete: false, evidence: 'Card feed outage, partial month' },
    { id: 'cov_spending_3', accountId: 'acc_spending', from: '2025-03-01', to: '2026-10-31', complete: true, evidence: 'PSD2 transactions' },
    { id: 'cov_savings_1', accountId: 'acc_savings', from: '2022-01-01', to: '2026-10-31', complete: true, evidence: 'Bank CSV export and PSD2' },
    { id: 'cov_fx_buffer_1', accountId: 'acc_fx_buffer', from: '2022-01-01', to: '2026-10-31', complete: true, evidence: 'PSD2 transactions' },
    { id: 'cov_travel_1', accountId: 'acc_travel', from: '2022-01-01', to: '2026-10-31', complete: true, evidence: 'PSD2 transactions' },
  )

  // ─── Physical register (design/rev5/account-physical.js) ─────────────────────
  const assets: (Insert<typeof s.asset> & { share: number })[] = [
    { id: 'asset_rtx3070', accountId: 'acc_rigs', name: 'RTX 3070 rig', quantity: '2', cost: '172000', unit: SEK, purchaseDate: '2023-08-18', depreciationRule: { method: 'straight_line', months: 48 }, share: .5 },
    { id: 'asset_rtx3080', accountId: 'acc_rigs', name: 'RTX 3080 rig', quantity: '2', cost: '248000', unit: SEK, purchaseDate: '2024-02-09', depreciationRule: { method: 'comps', unitsPerRig: 12 }, share: .5 },
    { id: 'asset_camera', accountId: 'acc_camera', name: 'Camera kit', quantity: '1', cost: '27000', unit: SEK, purchaseDate: '2021-05-21', depreciationRule: { method: 'manual' }, share: 1 },
    { id: 'asset_lens', accountId: 'acc_camera', name: 'Lens', quantity: '1', cost: '8000', unit: SEK, purchaseDate: '2021-06-10', depreciationRule: { method: 'straight_line', months: 72 }, share: 1 },
    { id: 'asset_audio', accountId: 'acc_camera', name: 'Audio kit', quantity: '1', cost: '14000', unit: SEK, purchaseDate: '2021-08-12', depreciationRule: { method: 'straight_line', months: 72 }, share: 1 },
    { id: 'asset_resale', accountId: 'acc_resale', name: 'Resale stock', quantity: '4', cost: '16000', unit: SEK, purchaseDate: '2021-11-05', depreciationRule: { method: 'manual' }, share: 1 },
  ]
  for (const { share, ...a } of assets) {
    d.asset.push({ ...a, evidence: 'Synthetic receipt' })
    d.ownershipInterest.push({ id: `own_${a.id}`, holderEntityId: 'ent_person', assetId: a.id, share: String(share), effectiveFrom: a.purchaseDate })
    if (share < 1) d.ownershipInterest.push({ id: `own_${a.id}_co`, holderEntityId: 'ent_co_owner', assetId: a.id, share: String(1 - share), effectiveFrom: a.purchaseDate })
  }
  const event = (assetId: string, date: string, kind: Insert<typeof s.assetEvent>['kind'], fields: Partial<Insert<typeof s.assetEvent>>) =>
    d.assetEvent.push({ id: hashId('ae', assetId, date, kind, String(fields.amount ?? fields.carryingAmount ?? '')), assetId, effectiveDate: date, kind, ...fields })
  for (const a of assets) {
    const movementId = a.id === 'asset_rtx3070' ? move('acc_savings', a.purchaseDate, -86000, 'investment_reallocation', 'Mining rigs, batch 1 (50 % share)', { counterparty: 'Demo Hardware AB' })
      : a.id === 'asset_rtx3080' ? move('acc_savings', a.purchaseDate, -124000, 'investment_reallocation', 'Mining rigs, batch 2 (50 % share)', { counterparty: 'Demo Hardware AB' }) : null
    event(a.id!, a.purchaseDate, 'buy', { quantity: a.quantity, amount: a.cost, movementId, evidence: 'Synthetic receipt' })
  }
  for (const [date, market, price] of [['2026-10-24', 'Demo Market', 3200], ['2026-10-28', 'Demo Classifieds', 3400], ['2026-11-02', 'Demo Auction', 3600]] as const)
    event('asset_rtx3080', date, 'comps', { quantity: '1', amount: String(price), evidence: `${market} listing, price per GPU` })
  event('asset_rtx3080', '2025-12-12', 'sale', { quantity: '1', amount: '82000', carryingAmount: '76000', evidence: 'Synthetic sale receipt (owner share 41 000)',
    movementId: move('acc_savings', '2025-12-12', 41000, 'investment_reallocation', 'Mining rig sold (50 % share)', { counterparty: 'Demo Auction buyer' }) })
  event('asset_lens', '2026-04-09', 'write_off', { quantity: '1', carryingAmount: '1600', evidence: 'Theft, synthetic police report' })
  event('asset_lens', '2026-04-17', 'insurance_claim', { amount: '1200', evidence: 'Synthetic insurance claim' })
  event('asset_lens', '2026-05-06', 'insurance_payout', { amount: '1200', evidence: 'Synthetic insurance settlement',
    movementId: move('acc_savings', '2026-05-06', 1200, 'investment_reallocation', 'Insurance settlement, stolen lens', { counterparty: 'Demo Insurance' }) })
  for (const [id, value] of [['asset_rtx3070', 52000], ['asset_rtx3080', 12 * 3400 + 8260], ['asset_camera', 14500], ['asset_audio', 5875], ['asset_resale', 10595]] as const)
    event(id, LATEST_DATE, 'valuation', { amount: String(value), evidence: 'Monthly review (whole lot; owner share per ownership interest)' })

  // ─── Company books ───────────────────────────────────────────────────────────
  for (const [company, months, importRef] of [['ent_holding', companies.holding, 'imp_sie_holding'], ['ent_konsult', companies.konsult, 'imp_sie_konsult']] as const) {
    for (const m of months) for (const line of m.lines) d.companyStatementLine.push({ id: hashId('csl', company, m.key, line.basAccount),
      companyEntityId: company, periodMonth: `${m.key}-01`, basAccount: line.basAccount, label: line.label, section: line.section,
      amount: dec(line.amount), unit: SEK, complete: m.key !== '2026-11', reconciled: m.key.endsWith('-12') && m.key <= '2025-12', importRef })
  }
  for (const c of CONTRIBUTIONS) d.shareholderContribution.push({ id: hashId('contrib', c.company, c.date), companyEntityId: `ent_${c.company}`,
    holderEntityId: 'ent_person', effectiveDate: c.date, conditional: c.conditional, amount: dec(c.amount), repaidAmount: dec(c.repaid), unit: SEK, evidence: c.evidence })

  d.loanBookEvent.push(
    { id: 'lbe_default', accountId: 'acc_p2p', claimRef: 'claim-07', effectiveDate: '2023-07-14', kind: 'default', amount: '9500', unit: SEK },
    { id: 'lbe_recovery', accountId: 'acc_p2p', claimRef: 'claim-07', effectiveDate: '2026-10-20', kind: 'recovery', amount: '2300', unit: SEK,
      movementId: move('acc_p2p', '2026-10-20', 2300, 'investment_reallocation', 'Recovery on defaulted claim 07', { counterparty: 'Demo P2P collections' }) },
    { id: 'lbe_write_off', accountId: 'acc_p2p', claimRef: 'claim-07', effectiveDate: '2026-11-23', kind: 'write_off', amount: '7200', unit: SEK },
  )

  // ─── Close revisions (every month except the open one) ───────────────────────
  for (const m of prelude) {
    const end = monthEnd(m.key), ids = earlyQuotes.get(m.key)!
    const assets = Object.values(m.v).reduce((a, b) => a + b, 0)
    d.closeRevision.push({ id: `close_${m.key}_1`, month: m.key, policyVersion: DEMO_POLICY_VERSION, createdAt: at(nextDay(nextDay(nextDay(end))), '18:00:00'),
      reason: 'Backfill from historical evidence',
      inputs: { observations: (earlyObs.get(m.key) ?? []).slice().sort(), fx: ids.fx, prices: ids.prices, cutoff: `${end}T23:59:59+01:00` },
      results: { classes: { ...m.v }, assets, liabilities: m.loan, net: m.net, state: 'backfill', gaps: [] } })
  }
  for (const p of persona.slice(0, -1)) {
    const end = monthEnd(p.key), ids = quoteRows.get(p.i)!
    const observations = (monthObs.get(p.i) ?? []).slice().sort()
    const inputs = { observations, fx: Object.values(ids.fx).filter(Boolean) as string[], prices: Object.values(ids.price), cutoff: `${end}T23:59:59+01:00` }
    const results = (v: PersonaMonth['v']) => ({ classes: { ...v }, assets: Object.values(v).reduce((a, b) => a + b, 0), liabilities: p.loan,
      net: Object.values(v).reduce((a, b) => a + b, 0) - p.loan, state: p.state, gaps: p.gap ? [p.gap] : [] })
    const created = at(nextDay(nextDay(nextDay(end))), '18:00:00')
    const reason = p.i <= 18 ? 'Backfill from historical evidence' : 'Monthly close'
    if (p.revised) {
      const stale = observations.filter(id => !d.observation.find(o => o.id === id)?.revisionOf)
      const corrected = observations.filter(id => id !== d.observation.find(o => o.revisionOf)?.revisionOf)
      d.closeRevision.push({ id: `close_${p.key}_1`, month: p.key, policyVersion: DEMO_POLICY_VERSION, createdAt: created, reason,
        inputs: { ...inputs, observations: stale }, results: results({ ...p.v, p2p: p.v.p2p + 1800 }) })
      d.closeRevision.push({ id: `close_${p.key}_2`, month: p.key, policyVersion: DEMO_POLICY_VERSION, createdAt: at('2026-04-21', '19:00:00'),
        reason: 'Late P2P statement corrected a double-counted repayment', inputs: { ...inputs, observations: corrected }, results: results(p.v) })
    } else {
      d.closeRevision.push({ id: `close_${p.key}_1`, month: p.key, policyVersion: DEMO_POLICY_VERSION, createdAt: created, reason, inputs, results: results(p.v) })
    }
  }

  // ─── Audit (no amounts) ──────────────────────────────────────────────────────
  for (const [type, target, time] of [['import.committed', 'imp_sie_holding', '2026-11-05'], ['import.committed', 'imp_sie_konsult', '2026-11-05'],
    ['import.committed', 'imp_social_csv', '2026-11-02'], ['import.committed', 'imp_p2p_2026_11', '2026-11-24'],
    ['connection.consent_expired', 'conn_bank', '2026-11-17'], ['close.published', 'close_2026-10_1', '2026-11-03']] as const)
    d.auditEvent.push({ id: hashId('audit', type, target), eventType: type, actorId: 'demo', targetId: target, createdAt: at(time, '10:00:00') })

  // ─── Planning (design/src/base.js ASSUME and CASES) ──────────────────────────
  d.plan.push({ id: 'plan_demo_v1', seriesId: 'plan_demo', version: 1, name: 'Demo plan', closeRevisionId: 'close_2026-10_1',
    createdAt: at('2026-11-10'), data: { startMonth: '2026-11', horizonMonths: 240, inflation: 0.02, fiSpend: 30000, fiMultiple: 25 } })
  d.goal.push({ id: 'goal_fi_v1', seriesId: 'goal_fi', version: 1, name: 'Financial independence', planId: 'plan_demo_v1', createdAt: at('2026-11-10'),
    data: { target: 30000 * 12 * 25, unit: SEK, basis: 'real' } })
  const CASES: [string, string, Record<string, unknown>][] = [
    ['base', 'Baseline', {}],
    ['low', 'Downside', { ret: { broker: 0.03, crypto: -0.12 }, spendUp: 0.10 }],
    ['high', 'Upside', { ret: { broker: 0.085, crypto: 0.15 } }],
    ['part', '80 % work from 2028', { incomeFrom: { month: '2028-01', factor: 0.8 } }],
  ]
  for (const [key, name, data] of CASES) {
    d.scenario.push({ id: `scn_${key}_v1`, seriesId: `scn_${key}`, version: 1, name, planId: 'plan_demo_v1', createdAt: at('2026-11-10'), data: data as s.Json })
    d.assumption.push({ id: `asm_${key}_v1`, seriesId: `asm_${key}`, version: 1, name: `${name} assumptions`, scenarioId: `scn_${key}_v1`, createdAt: at('2026-11-10'),
      data: { income: 50000, spend: 30000, alloc: { broker: 0.60, crypto: 0.14, cash: 0.26 },
        ret: { cash: 0.020, broker: 0.065, p2p: 0.070, crypto: 0.080, ...(data.ret as object ?? {}) }, retained: 17000, dividend: 150000, physDep: 0.022,
        events: [{ month: '2027-05', cash: -110000, physical: 95000, milestone: 'ms_motorcycle' }] } })
  }
  return d
}

/** SHA-256 over the dataset, for determinism checks. */
export function datasetHash(dataset: DemoDataset) {
  return createHash('sha256').update(JSON.stringify(dataset)).digest('hex')
}
export { ACCOUNTS as DEMO_ACCOUNTS }
