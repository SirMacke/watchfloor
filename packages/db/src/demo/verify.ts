// A deliberately small month-end resolver used to check the demo seed against the persona. It is
// not the valuation engine (that lives in @watchfloor/domain); it applies plan 5.2 just far enough:
// valuation mode per account, latest observation or complete snapshot set on or before the cutoff,
// prices and FX on or before the cutoff.
import Decimal from 'decimal.js'
import { and, desc, eq, lte } from 'drizzle-orm'
import type { Database } from '../client'
import { monthEnd } from '../repo/dates'
import { account, accountValuationMode, fxRate, observation, price } from '../schema'

export async function demoClassTotals(db: Database, month: string) {
  const cutoff = monthEnd(month)
  const accounts = (await db.select().from(account).where(lte(account.openedOn, cutoff))).filter(a => !a.closedOn || a.closedOn > cutoff)
  const modes = await db.select().from(accountValuationMode).where(lte(accountValuationMode.effectiveFrom, cutoff))
    .orderBy(desc(accountValuationMode.effectiveFrom))
  const observations = await db.select().from(observation).where(lte(observation.effectiveDate, cutoff))
    .orderBy(desc(observation.effectiveDate), desc(observation.recordedAt), desc(observation.id))
  const fx = async (unit: string) => {
    if (unit === 'SEK') return new Decimal(1)
    const [row] = await db.select().from(fxRate).where(and(eq(fxRate.base, unit), eq(fxRate.quote, 'SEK'), lte(fxRate.effectiveDate, cutoff)))
      .orderBy(desc(fxRate.effectiveDate), desc(fxRate.recordedAt)).limit(1)
    if (!row) throw new Error(`No ${unit}/SEK rate on or before ${cutoff}`)
    return new Decimal(row.rate)
  }
  const quote = async (instrumentId: string) => {
    const [row] = await db.select().from(price).where(and(eq(price.instrumentId, instrumentId), lte(price.effectiveDate, cutoff)))
      .orderBy(desc(price.effectiveDate), desc(price.recordedAt)).limit(1)
    if (!row) throw new Error(`No price for ${instrumentId} on or before ${cutoff}`)
    return new Decimal(row.amount)
  }
  const totals: Record<string, Decimal> = {}
  for (const a of accounts) {
    const mode = modes.find(m => m.accountId === a.id)?.mode ?? 'total'
    const own = observations.filter(o => o.accountId === a.id)
    let value = new Decimal(0)
    if (mode === 'total') {
      const latest = own.find(o => o.scope === 'account_total')
      if (latest?.status === 'value') value = new Decimal(latest.amount!).times(await fx(latest.unit))
    } else {
      const latestSet = own.find(o => o.scope !== 'account_total' && o.complete)?.snapshotSetId
      for (const o of own.filter(o => o.snapshotSetId === latestSet && o.status === 'value')) {
        value = value.plus(o.scope === 'position'
          ? new Decimal(o.quantity!).times(await quote(o.instrumentId!))
          : new Decimal(o.amount!).times(await fx(o.unit)))
      }
    }
    totals[a.reportingClass] = (totals[a.reportingClass] ?? new Decimal(0)).plus(value)
  }
  return Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.toNumber()]))
}
