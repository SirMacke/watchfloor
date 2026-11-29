/**
 * Source health per institution, derived from connections and the latest evidence: a connection
 * that is not `ok` needs action; manually valued sources are `manual`; evidence older than the
 * account's freshness limit is `stale` (plan §5.2 Freshness).
 */
import { isoInstant } from '@watchfloor/db'
import type { Freshness, Source } from '../../shared/types/dashboard'
import { age } from './clock'
import { accountWorth, amount, isClosed, type AccountInfo, type Model } from './model'

const METHOD: Record<string, string> = {
  psd2: 'PSD2', api: 'API', statement: 'Import', import: 'Import', manual_override: 'Manual', derived: 'Manual', reconstructed: 'Manual',
}
const LABEL: Record<Freshness, string> = { ok: 'OK', stale: 'Stale', action: 'Login needed', manual: 'Manual' }
const ACTION: Partial<Record<Freshness, string>> = { action: 'Log in', stale: 'Import', manual: 'Review' }
const DAY = 86_400_000
const dayMonth = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(iso))

export interface SourceInfo extends Source {
  accounts: AccountInfo[]
  latestRecorded?: string
  latestEffective?: string
  /** Every account here is closed: nothing to keep fresh, so the pages leave the source out of their health lists. */
  closed?: boolean
}

export function sourceInfos(model: Model, at: Date): SourceInfo[] {
  const groups = new Map<string, AccountInfo[]>()
  for (const info of model.accounts) groups.set(info.institution.id, [...(groups.get(info.institution.id) ?? []), info])
  const out: SourceInfo[] = []
  const month = model.currentMonth
  for (const members of groups.values()) {
    // Closed accounts hold nothing and get no new data: they never make a source stale or need a login.
    const open = members.filter(a => !isClosed(model, a))
    const closed = open.length === 0
    const accounts = closed ? members : open
    const ids = new Set(accounts.map(a => a.row.id))
    const evidence = model.rows.observation.filter(o => ids.has(o.accountId))
      .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.effectiveDate.localeCompare(b.effectiveDate))
    const last = evidence.at(-1)
    const latestEffective = evidence.map(o => o.effectiveDate).sort().at(-1)
    const method = METHOD[last?.sourceKind ?? 'import'] ?? 'Import'
    const blocked = accounts.map(a => a.connection).find(c => c && c.authState !== 'ok')
    const limit = Math.min(...accounts.map(a => a.row.freshnessDays))
    const old = latestEffective ? (at.getTime() - Date.parse(latestEffective + 'T23:59:59Z')) / DAY > limit : true
    const state: Freshness = closed ? 'ok' : blocked ? 'action' : method === 'Manual' ? 'manual' : old ? 'stale' : 'ok'
    const institution = accounts[0]!.institution
    const company = accounts.every(a => a.cls === 'company')
    const statements = model.rows.companyStatementLine.filter(l => l.complete).map(l => l.periodMonth).sort()
    const closedBooks = statements.at(-1)
    // An emptied account is not worth a mention in the one-line summary.
    const held = accounts.filter(a => accountWorth(model, month, a.row.id) !== 0)
    const named = held.length ? held : accounts
    const detail = company
      ? `${accounts.length} ${accounts.length === 1 ? 'company' : 'companies'}${closedBooks ? ' · ' + new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(closedBooks)) + ' closed' : ''}`
      : named.length <= 3 ? named.map(a => a.short).join(' · ') : `${named.length} accounts`
    const reason = state === 'action'
      ? `Consent expired${blocked!.consentExpiry ? ' ' + dayMonth(isoInstant(blocked!.consentExpiry)) : ''} · ${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'} held at last known value`
      : state === 'stale' ? `Latest data ${latestEffective ?? 'missing'} · older than ${limit} days`
        : state === 'manual' && latestEffective ? `Valued manually · last review ${dayMonth(latestEffective)} · review every ${limit} days` : undefined
    const value = accounts.reduce((sum, a) => sum + (accountWorth(model, month, a.row.id) ?? 0), 0)
    out.push({
      name: institution.name, detail, state, label: LABEL[state], age: last ? age(isoInstant(last.recordedAt), at) : '—', method,
      ...(ACTION[state] ? { action: ACTION[state] } : {}), ...(reason ? { reason } : {}),
      value: amount(value), accounts: members, latestRecorded: last ? isoInstant(last.recordedAt) : undefined, latestEffective,
      ...(closed ? { closed } : {}),
    })
  }
  // Market data: the FX and price feeds used for every converted or priced component.
  const feeds = [...model.rows.fxRate, ...model.rows.price].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))
  const feed = feeds.at(-1)
  if (feed) {
    const stale = (at.getTime() - Date.parse(feed.effectiveDate + 'T23:59:59Z')) / DAY > model.policy.fxMaxAgeDays
    const state: Freshness = stale ? 'stale' : 'ok'
    const liabilities = out.findIndex(s => s.accounts.every(a => a.cls === 'loan'))
    const row: SourceInfo = {
      name: 'FX & prices', detail: 'Daily fix · market data', state, label: LABEL[state], age: age(isoInstant(feed.recordedAt), at), method: 'API',
      ...(stale ? { action: 'Import', reason: `Latest rate ${feed.effectiveDate}` } : {}), value: '0', accounts: [],
      latestRecorded: isoInstant(feed.recordedAt), latestEffective: feed.effectiveDate,
    }
    out.splice(liabilities < 0 ? out.length : liabilities, 0, row)
  }
  return out
}

/** The contract shape: internal fields dropped. */
export const publicSource = ({ accounts: _a, latestRecorded: _r, latestEffective: _e, closed: _c, ...source }: SourceInfo): Source => source
/** Sources that still have an account to keep fresh, in the contract shape. */
export const liveSources = (sources: SourceInfo[]): Source[] => sources.filter(source => !source.closed).map(publicSource)
