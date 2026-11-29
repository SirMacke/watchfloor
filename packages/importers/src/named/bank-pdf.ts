/**
 * Shared assembly for PDF bank statements: rows with a running balance → movements, end-of-day balances and the
 * statement's printed balance, over one or more files (overlapping periods are imported once).
 */
import { Money } from '../shared.js'
import type { ImportWarning, ObservationCandidate } from '../shared.js'
import { Fingerprinter, buildMovement, endOfDayPockets, observation, pairTransfers, summarize } from './common.js'
import type { NamedFlowType, NamedMovementCandidate, NamedParseResult, TransferHint } from './common.js'
import { looksLikePdf, readPdfText } from './pdf.js'
import type { PdfText } from './pdf.js'
import { ImportParseError } from '../shared.js'

export interface BankStatementRow {
  line: number
  date: string
  description: string
  amount: string
  balance: string
  flowType: NamedFlowType
  /** The statement's own type label, or a fixed label for statements without a type column. Part of the fingerprint. */
  sourceType: string
  transferHint?: TransferHint
}

export interface BankStatement {
  accountRef: string
  /** Source label shown when mapping the account, e.g. `Skandia 9999-999.999-9`. */
  label: string
  currency: string
  /** Period printed on the statement, when found. */
  period?: { from: string; to: string }
  rows: BankStatementRow[]
  /** Balance printed in the statement header, dated by the print date or the period end. */
  closing?: { date: string; amount: string }
  /** Lines read, for the summary. */
  lines: number
}

export interface BankStatementResult extends NamedParseResult {
  statements: { accountRef: string; label: string; period?: { from: string; to: string }; rows: number }[]
  /**
   * Whole calendar months each statement lists completely: inside its period and not after its print date. A
   * statement is the bank's full list for the period, so these months have every transaction of the account.
   */
  coverage: StatementCoverage[]
}

export interface StatementCoverage { accountRef: string; from: string; to: string }

const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}
const nextMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
const previousMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** The whole months inside `from`–`to` (dates), as a first-day to last-day range; undefined when there is none. */
export function wholeMonths(from: string, to: string): { from: string; to: string } | undefined {
  const first = from.endsWith('-01') ? from.slice(0, 7) : nextMonth(from.slice(0, 7))
  const last = to === lastDay(to.slice(0, 7)) ? to.slice(0, 7) : previousMonth(to.slice(0, 7))
  return first <= last ? { from: `${first}-01`, to: lastDay(last) } : undefined
}

function coverageOf(s: BankStatement): StatementCoverage | undefined {
  const from = s.period?.from ?? s.rows[0]?.date
  let to = s.period?.to ?? s.rows.at(-1)?.date
  if (!from || !to) return undefined
  // A statement printed before its period ends lists only what had happened by then.
  if (s.closing && s.closing.date < to) to = s.closing.date
  const months = wholeMonths(from, to)
  return months ? { accountRef: s.accountRef, ...months } : undefined
}

/** Reads PDF statements, refusing other files with a clear message. */
export async function readStatementPdfs(files: readonly { fileName: string; bytes: Uint8Array }[], label: string): Promise<PdfText[]> {
  const out: PdfText[] = []
  for (const f of files) {
    if (!looksLikePdf(f.bytes)) throw new ImportParseError(`${f.fileName}: the ${label} is a PDF file`)
    out.push(await readPdfText(f.bytes))
  }
  return out
}

/**
 * Movements and balances of one or more statements. Each statement is fingerprinted on its own, so a row that
 * appears in two overlapping statements has the same fingerprint in both and is kept once.
 */
export function assembleStatements(
  parserId: string, parserVersion: string, statements: readonly BankStatement[], warnings: ImportWarning[],
  pairPrefix: string,
): BankStatementResult {
  const movements: NamedMovementCandidate[] = []
  const seen = new Set<string>()
  const balanceRows: { accountRef: string; date: string; currency: string; balance: string }[] = []
  const lastRowDate = new Map<string, string>()
  let rowCount = 0
  let duplicates = 0
  const ordered = [...statements].sort((a, b) => a.accountRef.localeCompare(b.accountRef)
    || (a.rows[0]?.date ?? a.period?.from ?? '').localeCompare(b.rows[0]?.date ?? b.period?.from ?? ''))
  for (const s of ordered) {
    const fingerprints = new Fingerprinter()
    const unused = new Fingerprinter()
    rowCount += s.rows.length
    for (const row of s.rows) {
      const movement = buildMovement(parserId, unused, {
        accountRef: s.accountRef, date: row.date, amount: row.amount, currency: s.currency,
        description: row.description || row.sourceType, sourceType: row.sourceType, flowType: row.flowType,
        balanceAfter: row.balance, transferHint: row.transferHint,
      })
      // Identity is the booking date, amount and running balance, not the text: the text depends on how the PDF's
      // words are joined, and the bank's two layouts (LF) word the same row differently.
      movement.fingerprint = fingerprints.next(['movement', parserId, s.accountRef, row.date, movement.amount, s.currency, new Money(row.balance).toFixed()])
      balanceRows.push({ accountRef: s.accountRef, date: row.date, currency: s.currency, balance: row.balance })
      const last = lastRowDate.get(s.accountRef)
      if (!last || row.date > last) lastRowDate.set(s.accountRef, row.date)
      if (seen.has(movement.fingerprint)) { duplicates += 1; continue }
      seen.add(movement.fingerprint)
      movements.push(movement)
    }
  }
  if (duplicates) warnings.push({ code: 'overlap', message: `${duplicates} row(s) appear in more than one statement and are imported once` })
  const observations: ObservationCandidate[] = endOfDayPockets(balanceRows)
  const observed = new Set(observations.map((o) => `${o.accountRef}\u0000${o.effectiveDate}`))
  const closings = new Set<string>()
  for (const s of ordered) {
    if (!s.closing) continue
    const last = lastRowDate.get(s.accountRef)
    // The printed balance adds a value only after the last row (or when there are no rows).
    if ((last && s.closing.date < last) || observed.has(`${s.accountRef}\u0000${s.closing.date}`)) continue
    const o = observation(s.accountRef, 'pocket', s.closing.date, s.currency, new Money(s.closing.amount).toFixed())
    if (closings.has(o.sourceFingerprint)) continue
    closings.add(o.sourceFingerprint)
    observations.push(o)
  }
  pairTransfers(movements, pairPrefix)
  const candidates = [...movements, ...observations]
  return {
    parserId, parserVersion, candidates, warnings,
    statements: statements.map((s) => ({ accountRef: s.accountRef, label: s.label, ...(s.period ? { period: s.period } : {}), rows: s.rows.length })),
    coverage: statements.map(coverageOf).filter((c): c is StatementCoverage => !!c),
    summary: summarize(candidates, rowCount, duplicates),
  }
}
