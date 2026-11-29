/**
 * Länsförsäkringar bank statements as PDF, in two layouts:
 *
 * The bank's **Kontoutdrag** (Privatkonto, Sparkonto, business accounts):
 *
 * ```
 * Kontoutdrag                                   Utskriftsdatum
 * Privatkonto                                   2025-01-10
 * Kontonummer: 99999999999
 * Saldo på kontot 2024-01-01   1 000,00 SEK
 * Saldo på kontot 2024-12-31   2 000,00 SEK
 * Transaktioner under perioden
 * Datum      Datum        Beskrivning          Insättning / Uttag   Saldo på kontot
 * bokföring  transaktion                       i SEK                i SEK
 *                         Ingående saldo                            1 000,00
 * 2024-01-02 2023-12-30   ICA NARA X,STAD,SE   -123,45              876,55
 *                         Referens 1234567890
 * ```
 *
 * The internet bank's **Transaktionshistorik** printout:
 *
 * ```
 * Transaktionshistorik
 * Kontonummer: 99999999999   Tillgängligt belopp: …
 * Kontonamn: Privat          Saldo: …
 * Bokföring   Transaktion  Transaktionstyp  Meddelande   Belopp     Saldo
 * 2024-01-02  2024-01-02   Kortköp          ICA NARA X   -123,45    876,55
 * ```
 *
 * Both have two dates per row; the booking date is used, as the running balance follows it.
 */
import { ImportParseError, Money } from '../shared.js'
import type { ImportWarning } from '../shared.js'
import { assembleStatements } from './bank-pdf.js'
import type { BankStatement, BankStatementResult } from './bank-pdf.js'
import { foldLabel } from './common.js'
import type { NamedParserInfo } from './common.js'
import {
  allLines, digitsOnly, foldedLines, isoDate, settleRows, splitAtColumn, statementRows, swedishAmount, swedishBankFlow, valueAfter,
} from './pdf.js'
import type { PdfLine, PdfText } from './pdf.js'

export const LANSFORSAKRINGAR_PARSER_ID = 'lansforsakringar-statement'
export const LANSFORSAKRINGAR_PARSER_VERSION = '1'
const SOURCE_TYPE = 'Transaktion'

type Layout = 'kontoutdrag' | 'historik'

function layoutOf(header: readonly unknown[]): Layout | undefined {
  const lines = foldedLines(header)
  if (lines.some((l) => l.startsWith('kontoutdrag')) && lines.some((l) => l.startsWith('transaktionerunderperioden'))
    && lines.some((l) => l.startsWith('datumdatumbeskrivning') && l.includes('insattninguttag') && l.includes('saldopakontot'))) return 'kontoutdrag'
  if (lines.some((l) => l.startsWith('transaktionshistorik')) && lines.some((l) => l.includes('lansforsakringar'))
    && lines.some((l) => l.startsWith('bokforingtransaktiontransaktionstypmeddelandebeloppsaldo'))) return 'historik'
  return undefined
}

export const lansforsakringarParser: NamedParserInfo = {
  id: LANSFORSAKRINGAR_PARSER_ID,
  version: LANSFORSAKRINGAR_PARSER_VERSION,
  detect: (header) => layoutOf(header) !== undefined,
}

/** Savings products move money only to and from the owner's own accounts or funds. */
const SAVINGS = /spar|fastr[aä]nte|placering/iu

/** The product printed under the `Kontoutdrag` title, in the title's column. */
function productUnderTitle(lines: readonly PdfLine[]): string | undefined {
  const index = lines.findIndex((l) => l.cells.some((c) => foldLabel(c.text) === 'kontoutdrag'))
  const title = lines[index]?.cells.find((c) => foldLabel(c.text) === 'kontoutdrag')
  return title ? lines[index + 1]?.cells.find((c) => Math.abs(c.x - title.x) < 4 && !isoDate(c.text))?.text : undefined
}

export function readLansforsakringarStatement(
  text: PdfText, warnings: ImportWarning[], file = 1, ownNames: readonly string[] = [],
): BankStatement {
  const lines = allLines(text)
  const layout = layoutOf(text.pages[0]?.map((l) => l.text) ?? [])
  if (!layout) throw new ImportParseError(`File ${file} is not a Länsförsäkringar statement`)
  const product = layout === 'kontoutdrag' ? productUnderTitle(lines) : valueAfter(lines, 'Kontonamn')
  const accountText = valueAfter(lines, 'Kontonummer')
  const account = accountText && digitsOnly(accountText).length >= 6 ? digitsOnly(accountText) : undefined
  if (!account) warnings.push({ code: 'missing-account', message: `File ${file}: no account number found; the rows are imported as one account` })
  const savings = !!product && SAVINGS.test(product)
  const raw = settleRows(statementRows(lines, 2, warnings), warnings, false)

  let period: { from: string; to: string } | undefined
  let closing: { date: string; amount: string } | undefined
  if (layout === 'kontoutdrag') {
    // `Saldo på kontot <date> <amount> SEK`: the balances at the start and the end of the period.
    const balances = lines.map((l) => /^saldo på kontot (\d{4}-\d{2}-\d{2}) (-?[\d ]+,\d{2})(?: sek)?$/iu.exec(l.text))
      .filter((m): m is RegExpExecArray => !!m).map((m) => ({ date: m[1]!, amount: swedishAmount(m[2]!) }))
    const dates = balances.map((b) => b.date).sort()
    if (dates.length) period = { from: dates[0]!, to: dates.at(-1)! }
    closing = balances.filter((b) => b.date === dates.at(-1)).at(-1)
    const opening = lines.map((l) => /^ingående saldo (-?[\d ]+,\d{2})$/iu.exec(l.text)).find(Boolean)
    const first = raw[0]
    if (opening && first && !new Money(swedishAmount(opening[1]!)).plus(first.amount).eq(first.balance)) {
      warnings.push({ code: 'balance-break', line: first.line, message: 'The first row does not follow from the opening balance' })
    }
  } else {
    const from = isoDate(valueAfter(lines, 'Datum från') ?? '')
    const to = isoDate(valueAfter(lines, 'Datum till') ?? '')
    if (from && to) period = { from, to }
  }
  return {
    accountRef: `lansforsakringar:${account ?? 'account'}`,
    label: `Länsförsäkringar ${product ? `${product} ` : ''}${account ?? ''}`.trim(),
    currency: 'SEK',
    ...(period ? { period } : {}),
    ...(closing ? { closing } : {}),
    lines: lines.length,
    rows: raw.map((r) => {
      if (layout === 'kontoutdrag') return { ...r, sourceType: SOURCE_TYPE, ...swedishBankFlow(r.description, r.amount, { savings, ownNames }) }
      const { before: type, after: message } = splitAtColumn(lines, r, 'Bokföring Transaktion Transaktionstyp', 'Meddelande')
      const description = message ? `${type} ${message}` : type
      return { ...r, description, sourceType: type || SOURCE_TYPE, ...swedishBankFlow(description, r.amount, { savings, ownNames }) }
    }),
  }
}

export function parseLansforsakringarStatements(texts: readonly PdfText[], options: { ownNames?: readonly string[] } = {}): BankStatementResult {
  const warnings: ImportWarning[] = []
  const statements = texts.map((t, i) => readLansforsakringarStatement(t, warnings, i + 1, options.ownNames))
  return assembleStatements(LANSFORSAKRINGAR_PARSER_ID, LANSFORSAKRINGAR_PARSER_VERSION, statements, warnings, 'lansforsakringar')
}
