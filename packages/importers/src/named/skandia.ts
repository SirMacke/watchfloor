/**
 * Skandia bank "Kontoutdrag" (transaktioner) PDF, one account per file:
 *
 * ```
 * Kontoutdrag 2025-01-01 - 2025-12-31
 * Innehavare   Personnummer   Konto            Valuta  Saldo      Tillgängligt
 * A Person     …              9999-999.999-9   SEK     27 328,70  27 328,70
 * Bokf.datum   Beskrivning                     Belopp     Saldo
 * 2025-12-30   Swish till …                    -24 999,33 27 328,70
 * ```
 *
 * Rows are newest first and run over several pages (the column header repeats). There is no type column: the
 * flow is read from the text (`swedishBankFlow`).
 */
import { ImportParseError, parseCurrency } from '../shared.js'
import type { ImportWarning } from '../shared.js'
import { assembleStatements } from './bank-pdf.js'
import type { BankStatement, BankStatementResult } from './bank-pdf.js'
import type { NamedParserInfo } from './common.js'
import {
  allLines, digitsOnly, findLine, foldedLines, isAmountCell, isoDate, settleRows, statementRows, swedishAmount, swedishBankFlow,
  valueBelow,
} from './pdf.js'
import type { PdfText } from './pdf.js'

export const SKANDIA_PARSER_ID = 'skandia-statement'
export const SKANDIA_PARSER_VERSION = '1'
const SOURCE_TYPE = 'Transaktion'

export const skandiaParser: NamedParserInfo = {
  id: SKANDIA_PARSER_ID,
  version: SKANDIA_PARSER_VERSION,
  // Header row: the first page's line texts.
  detect: (header) => {
    const lines = foldedLines(header)
    return lines.some((l) => l.startsWith('kontoutdrag'))
      && lines.some((l) => l.includes('innehavare') && l.includes('tillgangligt'))
      // The column header, or the line an empty statement prints instead.
      && lines.some((l) => l.startsWith('bokfdatumbeskrivningbeloppsaldo') || l.startsWith('detfinnsingatransaktioner'))
  },
}

export function readSkandiaStatement(text: PdfText, warnings: ImportWarning[], file = 1, ownNames: readonly string[] = []): BankStatement {
  const lines = allLines(text)
  if (!skandiaParser.detect(text.pages[0]?.map((l) => l.text) ?? [])) throw new ImportParseError(`File ${file} is not a Skandia statement`)
  const accountText = valueBelow(lines, 'Konto')
  const account = accountText && digitsOnly(accountText).length >= 6 ? accountText : undefined
  if (!account) warnings.push({ code: 'missing-account', message: `File ${file}: no account number found; the rows are imported as one account` })
  const currencyText = valueBelow(lines, 'Valuta')
  let currency = 'SEK'
  try { if (currencyText) currency = parseCurrency(currencyText) } catch { /* keep SEK */ }
  const periodLine = findLine(lines, 'Kontoutdrag')
  const period = /(\d{4}-\d{2}-\d{2})\s*-\s*(\d{4}-\d{2}-\d{2})/u.exec(periodLine?.text ?? '')
  const saldo = valueBelow(lines, 'Saldo')
  // The print date is a line of its own above the statement title.
  const printed = lines.slice(0, Math.max(0, lines.indexOf(periodLine!))).map((l) => isoDate(l.text)).find(Boolean)
  const rows = settleRows(statementRows(lines, 1, warnings), warnings)
  // `Saldo` is the balance when the statement was printed, not at the period end: it is dated by the print date.
  const closingDate = printed
  return {
    accountRef: `skandia:${account ? digitsOnly(account) : 'account'}`,
    label: `Skandia ${account ?? 'account'}`,
    currency,
    ...(period ? { period: { from: period[1]!, to: period[2]! } } : {}),
    ...(saldo && isAmountCell(saldo) && closingDate ? { closing: { date: closingDate, amount: swedishAmount(saldo) } } : {}),
    lines: lines.length,
    rows: rows.map((r) => ({ ...r, sourceType: SOURCE_TYPE, ...swedishBankFlow(r.description, r.amount, { ownNames }) })),
  }
}

/** One or more Skandia statements (several accounts or periods). */
export function parseSkandiaStatements(texts: readonly PdfText[], options: { ownNames?: readonly string[] } = {}): BankStatementResult {
  const warnings: ImportWarning[] = []
  const statements = texts.map((t, i) => readSkandiaStatement(t, warnings, i + 1, options.ownNames))
  return assembleStatements(SKANDIA_PARSER_ID, SKANDIA_PARSER_VERSION, statements, warnings, 'skandia')
}
