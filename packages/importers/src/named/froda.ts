/**
 * Savings-account "Kontoutdrag" PDF of the platform Froda and Fedelta share:
 *
 * ```
 * Kontoutdrag                                  Skapat: 2025-12-31 10:00
 * Sparform:            Froda Sparkonto
 * Kontonummer:         9999999
 * Saldo:               10 000,00 kr
 * Kontohändelser under perioden 2025-01-01 - 2025-12-31:
 * Datum        Transaktionstyp   Meddelande   Belopp        Saldo
 * 2025-06-30   Ränta                          12,34 kr      10 012,34 kr
 * ```
 *
 * Newest first. The provider is told apart by the footer (`Froda AB`, `Fedelta Finance AB`). Fedelta's PDF splits
 * words with stray spaces (`K ontoutdrag`), so layout markers are compared without spaces.
 */
import { ImportParseError } from '../shared.js'
import type { ImportWarning } from '../shared.js'
import { assembleStatements } from './bank-pdf.js'
import type { BankStatement, BankStatementResult } from './bank-pdf.js'
import { UnknownTypes, foldLabel } from './common.js'
import type { NamedFlowType, NamedParserInfo } from './common.js'
import {
  allLines, digitsOnly, findLine, foldedLines, isAmountCell, isoDate, settleRows, splitAtColumn, statementRows, swedishAmount, valueAfter,
} from './pdf.js'
import type { PdfText } from './pdf.js'

export const FRODA_PARSER_ID = 'froda-statement'
export const FEDELTA_PARSER_ID = 'fedelta-statement'
export const FRODA_PARSER_VERSION = '1'

const layout = (lines: string[]) => lines.some((l) => l.startsWith('kontohandelserunderperioden'))
  && lines.some((l) => l.startsWith('datumtransaktionstyp') && l.includes('beloppsaldo'))

type Provider = 'froda' | 'fedelta'
/** The provider from the whole document (the footer may sit on the last page only). */
function providerOf(lines: readonly string[]): Provider | undefined {
  const folded = lines.join(' ')
  if (folded.includes('fedelta')) return 'fedelta'
  if (folded.includes('froda')) return 'froda'
  return undefined
}

export const frodaParser: NamedParserInfo = {
  id: FRODA_PARSER_ID,
  version: FRODA_PARSER_VERSION,
  detect: (header) => { const lines = foldedLines(header); return layout(lines) && providerOf(lines) === 'froda' },
}

export const fedeltaParser: NamedParserInfo = {
  id: FEDELTA_PARSER_ID,
  version: FRODA_PARSER_VERSION,
  detect: (header) => { const lines = foldedLines(header); return layout(lines) && providerOf(lines) === 'fedelta' },
}

const TYPES: Record<string, NamedFlowType> = {
  insattning: 'deposit', uttag: 'withdrawal', overforing: 'transfer',
  ranta: 'interest', rantebetalning: 'interest', kapitaliseradranta: 'interest', kapitaliseringavranta: 'interest', utbetaldranta: 'interest',
  skatt: 'tax', preliminarskatt: 'tax', kallskatt: 'tax', avgift: 'fee',
}

export function readFrodaStatement(text: PdfText, warnings: ImportWarning[], unknown: UnknownTypes, file = 1): BankStatement {
  const lines = allLines(text)
  const folded = foldedLines(lines.map((l) => l.text))
  const provider = providerOf(folded)
  if (!layout(folded) || !provider) throw new ImportParseError(`File ${file} is not a Froda or Fedelta statement`)
  const name = provider === 'froda' ? 'Froda' : 'Fedelta'
  const accountText = valueAfter(lines, 'Kontonummer')
  const account = accountText && digitsOnly(accountText).length >= 5 ? digitsOnly(accountText) : undefined
  if (!account) warnings.push({ code: 'missing-account', message: `File ${file}: no account number found; the rows are imported as one account` })
  const product = valueAfter(lines, 'Sparform')
  const periodLine = findLine(lines, 'Kontohändelser under perioden')
  const period = /(\d{4}-\d{2}-\d{2})\s*-\s*(\d{4}-\d{2}-\d{2})/u.exec(periodLine?.text ?? '')
  const created = isoDate((valueAfter(lines, 'Skapat') ?? '').slice(0, 10))
  const saldo = valueAfter(lines, 'Saldo')
  const rows = settleRows(statementRows(lines, 1, warnings), warnings)
  return {
    accountRef: `${provider}:${account ?? 'sparkonto'}`,
    label: `${product && foldLabel(product).includes(provider) ? product : `${name}${product ? ` ${product}` : ''}`} ${account ?? ''}`.trim(),
    currency: 'SEK',
    ...(period ? { period: { from: period[1]!, to: period[2]! } } : {}),
    ...(saldo && isAmountCell(saldo) && created ? { closing: { date: created, amount: swedishAmount(saldo) } } : {}),
    lines: lines.length,
    rows: rows.map((r) => {
      const { before: type, after: message } = splitAtColumn(lines, r, 'Datum Transaktionstyp', 'Meddelande')
      let flowType = TYPES[foldLabel(type)]
      if (!flowType) { unknown.note(type || '(empty)', r.line); flowType = 'other' }
      const direction = r.amount.startsWith('-') ? 'out' as const : 'in' as const
      return {
        ...r, description: message ? `${type}: ${message}` : type, sourceType: type || 'Transaktion', flowType,
        // A savings account at these banks pays out only to the owner's linked account.
        ...(['deposit', 'withdrawal', 'transfer'].includes(flowType) ? { transferHint: { direction, label: message || type, confidence: 'high' as const } } : {}),
      }
    }),
  }
}

export function parseFrodaStatements(texts: readonly PdfText[], parserId: typeof FRODA_PARSER_ID | typeof FEDELTA_PARSER_ID = FRODA_PARSER_ID): BankStatementResult {
  const warnings: ImportWarning[] = []
  const unknown = new UnknownTypes(warnings)
  const statements = texts.map((t, i) => readFrodaStatement(t, warnings, unknown, i + 1))
  return assembleStatements(parserId, FRODA_PARSER_VERSION, statements, warnings, parserId.split('-')[0]!)
}
