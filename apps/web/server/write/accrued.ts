/**
 * Accrued interest that was typed into a value's note (D-0030).
 *
 * Before a value could carry its accrued part, a savings account's month-end value was stored as one figure
 * with a note such as "Statement balance 10150.00 incl. accrued interest 150.00 (…)". This finds those values
 * and stores each again with the accrued part named. The amount does not change, so no total, class total or
 * net worth moves: only how much of the value can be withdrawn.
 */
import { accruedNoteValues, insertAccruedRevisions } from '@watchfloor/db'
import Decimal from 'decimal.js'
import type { AccruedNotesResponse } from '../../shared/types/write'
import { audit, type WriteHandler } from './context'
import * as v from './validate'

/** A figure as people write it: 214, 214.35, 214,35, 1 234,56, 1,234.56. Not followed by another digit. */
const FIGURE = String.raw`(-?\d{1,3}(?:[   ']\d{3})+(?:[.,]\d+)?|-?\d+(?:[.,]\d{3})*(?:[.,]\d+)?)(?!\d)`
const UNIT = String.raw`(?:[A-Za-z]{2,4}\s*)?`
const ACCRUED = new RegExp(String.raw`incl(?:\.|uding)?\s+accrued\s+interest\s+(?:of\s+)?${UNIT}${FIGURE}`, 'i')
const BALANCE = new RegExp(String.raw`statement\s+balance\s+(?:of\s+)?${UNIT}${FIGURE}`, 'i')

/** "1 234,56" → "1234.56". With both separators the last one is the decimal point; a lone comma before three digits groups thousands. */
function figure(text: string): string | null {
  let s = text.replace(/[   ']/g, '')
  const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',')
  if (dot >= 0 && comma >= 0) s = dot > comma ? s.replaceAll(',', '') : s.replaceAll('.', '').replace(',', '.')
  else if (comma >= 0) s = s.split(',').length > 2 || /,\d{3}$/.test(s) ? s.replaceAll(',', '') : s.replace(',', '.')
  else if (s.split('.').length > 2) s = s.replaceAll('.', '')
  return /^-?\d+(\.\d+)?$/.test(s) ? new Decimal(s).toFixed() : null
}

/** The accrued part a note names, and the statement balance when the note gives one. Null when it names none. */
export function parseAccruedNote(note: string | null | undefined): { accrued: string, balance?: string } | null {
  const found = ACCRUED.exec(note ?? '')
  const accrued = found && figure(found[1]!)
  if (!accrued) return null
  const stated = BALANCE.exec(note ?? '')
  const balance = stated && figure(stated[1]!)
  return { accrued, ...(balance ? { balance } : {}) }
}

/**
 * POST /api/values/accrued-notes — values whose note says "incl. accrued interest Y". Without a body it only
 * lists them (a dry run): the value, the accrued part read from the note and what is left to withdraw. With
 * `{ "apply": true }` each listed value is stored again with its accrued part, as a revision of the original.
 * A value is left alone, and listed under `skipped` with the reason, when the account is not a cash account, the
 * note's balance differs from the stored value, the accrued part is not a positive figure within the value, or a
 * later value has replaced it. Running it again finds nothing new.
 */
export const accruedNotesHandler: WriteHandler<AccruedNotesResponse> = async (ctx) => {
  const apply = v.bool(v.object(ctx.body ?? {}, ['apply']), 'apply', false)
  const found: AccruedNotesResponse['found'] = []
  const skipped: AccruedNotesResponse['skipped'] = []
  let already = 0
  for (const { observation: o, account, slug, reportingClass, replacedBy } of await accruedNoteValues(ctx.db)) {
    if (o.accrued !== null || replacedBy.some(r => r.accrued !== null)) { already++; continue }
    const row = { observationId: o.id, account, slug, date: o.effectiveDate, note: o.reason ?? '' }
    const skip = (reason: string) => skipped.push({ ...row, reason })
    const parsed = parseAccruedNote(o.reason)
    if (!parsed) { skip('The note names no accrued amount that can be read'); continue }
    if (replacedBy.length) { skip('A later value replaced this one'); continue }
    if (reportingClass !== 'cash') { skip('Not a cash or savings account'); continue }
    const total = new Decimal(o.amount!), accrued = new Decimal(parsed.accrued)
    // The note's balance is either the whole value ("balance 10150 incl. 150") or the part left to withdraw, with
    // the accrued interest on top ("statement balance 10000 incl. accrued interest 150" stored as 10150).
    const near = (a: Decimal, b: Decimal) => a.minus(b).abs().lte('0.01')
    if (parsed.balance && !near(new Decimal(parsed.balance), total) && !near(new Decimal(parsed.balance).plus(accrued), total)) {
      skip('The balance in the note differs from the stored value'); continue
    }
    if (accrued.lte(0)) { skip('The accrued amount is not above zero'); continue }
    if (accrued.gt(total)) { skip('The accrued amount is larger than the value'); continue }
    found.push({ ...row, currency: o.unit, total: total.toFixed(), accrued: accrued.toFixed(), available: total.minus(accrued).toFixed() })
  }
  let inserted = 0
  if (apply && found.length) {
    inserted = await insertAccruedRevisions(ctx.db, found.map(f => ({ observationId: f.observationId, accrued: f.accrued })), ctx.now().toISOString())
    if (inserted) await audit(ctx, 'observation.accrued_split', null)
  }
  return { applied: inserted > 0, inserted, already, found, skipped }
}
