/**
 * Northmill Bank "Kontoutdrag" PDF: Personkonto (card account) and Rörligt sparkonto (variable-rate savings).
 *
 * ```
 * Kontoutdrag                     Utskriftsdatum: 2025-12-31
 * Kontoinformation   Saldo: 10 945,71 kr   Kontonummer: 9999-9999999
 * Kontotransaktioner (Från 2025-01-01 till 2025-12-31)
 * Datum        Transaktion              Belopp        Saldo
 * 2025-12-30   Insättning med Swish     9 000,00 kr   10 945,71 kr
 * ```
 *
 * The savings statement prints `Rörligt sparkonto öppnades:` and `Saldo - Rörligt sparkonto:` instead. Amounts
 * carry `kr` (sometimes without a space, `9000,00kr`) and a minus sign (U+2212). Newest first, several pages.
 */
import { ImportParseError } from '../shared.js'
import type { ImportWarning } from '../shared.js'
import { assembleStatements } from './bank-pdf.js'
import type { BankStatement, BankStatementResult } from './bank-pdf.js'
import type { NamedParserInfo } from './common.js'
import {
  allLines, digitsOnly, findLine, foldedLines, isAmountCell, isoDate, settleRows, statementRows, swedishAmount, swedishBankFlow,
  valueAfter,
} from './pdf.js'
import type { PdfText } from './pdf.js'

export const NORTHMILL_PARSER_ID = 'northmill-statement'
export const NORTHMILL_PARSER_VERSION = '1'
const SOURCE_TYPE = 'Transaktion'

export const northmillParser: NamedParserInfo = {
  id: NORTHMILL_PARSER_ID,
  version: NORTHMILL_PARSER_VERSION,
  detect: (header) => {
    const lines = foldedLines(header)
    if (!lines.some((l) => l.includes('kontoutdrag')) || !lines.some((l) => l.startsWith('kontotransaktioner'))) return false
    // The savings statement has no bank name in its text; an empty statement has no column header.
    const columns = lines.some((l) => l.startsWith('datumtransaktionbeloppsaldo'))
    return lines.some((l) => l.includes('northmill'))
      || (columns && lines.some((l) => l.includes('rorligtsparkonto') || l.includes('kundinformation')))
  },
}

export function readNorthmillStatement(text: PdfText, warnings: ImportWarning[], file = 1, ownNames: readonly string[] = []): BankStatement {
  const lines = allLines(text)
  if (!northmillParser.detect(text.pages[0]?.map((l) => l.text) ?? [])) throw new ImportParseError(`File ${file} is not a Northmill statement`)
  const savings = !!findLine(lines, 'Rörligt sparkonto')
  const product = savings ? 'Rörligt sparkonto' : 'Personkonto'
  const accountText = valueAfter(lines, 'Kontonummer')
  const account = accountText && digitsOnly(accountText).length >= 6 ? accountText.replace(/[^\d -]/gu, '').trim() : undefined
  if (!account) warnings.push({ code: 'missing-account', message: `File ${file}: no account number found; the rows are imported as one account` })
  const periodLine = findLine(lines, 'Kontotransaktioner')
  const period = /(\d{4}-\d{2}-\d{2})\D+(\d{4}-\d{2}-\d{2})/u.exec(periodLine?.text ?? '')
  const printed = isoDate(valueAfter(lines, 'Utskriftsdatum') ?? '')
  const saldo = (savings ? valueAfter(lines, 'Saldo - Rörligt sparkonto') : undefined) ?? valueAfter(lines, 'Saldo')
  const rows = settleRows(statementRows(lines, 1, warnings), warnings)
  return {
    accountRef: `northmill:${account ? digitsOnly(account) : savings ? 'sparkonto' : 'personkonto'}`,
    label: `Northmill ${product}${account ? ` ${account}` : ''}`,
    currency: 'SEK',
    ...(period ? { period: { from: period[1]!, to: period[2]! } } : {}),
    // `Saldo` can include a booking that lands the day after the print date, so it is used only when there are no rows.
    ...(saldo && isAmountCell(saldo) && printed && !rows.length ? { closing: { date: printed, amount: swedishAmount(saldo) } } : {}),
    lines: lines.length,
    rows: rows.map((r) => ({ ...r, sourceType: SOURCE_TYPE, ...swedishBankFlow(r.description, r.amount, { savings, ownNames }) })),
  }
}

export function parseNorthmillStatements(texts: readonly PdfText[], options: { ownNames?: readonly string[] } = {}): BankStatementResult {
  const warnings: ImportWarning[] = []
  const statements = texts.map((t, i) => readNorthmillStatement(t, warnings, i + 1, options.ownNames))
  return assembleStatements(NORTHMILL_PARSER_ID, NORTHMILL_PARSER_VERSION, statements, warnings, 'northmill')
}
