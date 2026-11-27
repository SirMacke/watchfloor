import { ImportParseError, Money, normalizeText, parseCurrency } from '../shared.js'
import type { ImportWarning } from '../shared.js'
import {
  Fingerprinter, UnknownTypes, buildMovement, cell, columnIndex, endOfDayPockets, headerSet, optionalDecimal,
  parseDayFirstDate, readCsvFile, summarize,
} from './common.js'
import type { Dec, NamedFlowType, NamedMovementCandidate, NamedParseResult, NamedParserInfo, TransferHint } from './common.js'

export const PAYPAL_PARSER_ID = 'paypal-activity'
export const PAYPAL_PARSER_VERSION = '2'

/** Swedish and English header names of the activity download. */
const COLUMNS = {
  date: ['Datum', 'Date'],
  time: ['Tid', 'Time'],
  name: ['Namn', 'Name'],
  type: ['Typ', 'Type'],
  status: ['Status'],
  currency: ['Valuta', 'Currency'],
  gross: ['Brutto', 'Gross'],
  fee: ['Avgift', 'Fee'],
  net: ['Netto', 'Net'],
  id: ['Transaktions-id', 'Transaction ID'],
  reference: ['Referensöverförings-id', 'Reference Txn ID'],
  title: ['Objektstitel', 'Item Title'],
  subject: ['Ärende', 'Subject'],
  balance: ['Saldo', 'Balance'],
  impact: ['Saldoeffekt', 'Balance Impact'],
} as const

export const paypalParser: NamedParserInfo = {
  id: PAYPAL_PARSER_ID,
  version: PAYPAL_PARSER_VERSION,
  detect: (header) => {
    const set = headerSet(header)
    return (['date', 'type', 'currency', 'gross', 'net', 'id', 'balance'] as const)
      .every((key) => COLUMNS[key].some((name) => set.has(name)))
  },
}

/** Lower-cased type label → flow type. Payment types not listed fall back on the word "betalning"/"payment". */
const TYPE_MAP: Record<string, NamedFlowType> = {
  'allmän valutaomvandling': 'fx',
  'general currency conversion': 'fx',
  'allmän kortinsättning': 'deposit',
  'general card deposit': 'deposit',
  'bankinsättning till pp-konto': 'deposit',
  'bank deposit to pp account': 'deposit',
  'allmänt kortuttag': 'withdrawal',
  'general card withdrawal': 'withdrawal',
  'allmän överföring': 'withdrawal',
  'general withdrawal': 'withdrawal',
  'överföring påbörjad av användare': 'withdrawal',
  'user initiated withdrawal': 'withdrawal',
  'återbetalning av betalning': 'refund',
  'payment refund': 'refund',
  'återbetalning': 'refund',
  'refund': 'refund',
  'allmän reservation': 'other',
  'general hold': 'other',
  'frisläppande av allmän reservation': 'other',
  'general hold release': 'other',
  'kontoreservation för öppet godkännande': 'other',
  'account hold for open authorization': 'other',
  'återkallande av allmän kontoreservation': 'other',
  'reversal of general account hold': 'other',
}

export function paypalFlowType(label: string): NamedFlowType | undefined {
  const key = label.trim().toLowerCase()
  if (TYPE_MAP[key]) return TYPE_MAP[key]
  if (/betalning|payment|checkout|massbetal|mass pay/iu.test(key)) return 'payment'
  return undefined
}

const MEMO = new Set(['memo'])
const CREDIT = new Set(['kreditering', 'credit'])
const DEBIT = new Set(['debitering', 'debit'])

export interface PaypalOptions {
  accountRef?: string
  /** Emit a non-zero fee as its own movement, leaving the main movement at gross. Default true. */
  splitFees?: boolean
  /** Names of the owner as PayPal prints them; a payment to or from one of these names is an own-account transfer. */
  ownNames?: readonly string[]
}

export interface PaypalParseResult extends NamedParseResult {
  parserId: typeof PAYPAL_PARSER_ID
}

/**
 * PayPal activity download (`Aktivitetsrapport_<year>.CSV`, or the English "Download activity" CSV):
 * UTF-8 with BOM, `,`, quoted, Swedish decimals with NBSP thousands and U+2212 minus in the Swedish
 * locale, `DD.MM.YYYY` dates, oldest first. `Saldo` is the balance of that row's currency after the row;
 * `Saldoeffekt` Memo rows (authorisations) do not touch the balance and are skipped.
 */
export function parsePaypalActivity(input: Uint8Array | string, options: PaypalOptions = {}): PaypalParseResult {
  const warnings: ImportWarning[] = []
  const unknown = new UnknownTypes(warnings)
  const { header, rows } = readCsvFile(input, { delimiter: ',' }, warnings)
  if (!paypalParser.detect(header)) throw new ImportParseError('Not a PayPal activity export (header mismatch)')
  const ix = Object.fromEntries(Object.entries(COLUMNS).map(([key, names]) => [key, columnIndex(header, names, false)])) as Record<keyof typeof COLUMNS, number>
  const english = header.includes('Gross')
  const format = english ? 'decimal-dot' : 'swedish'
  const accountRef = options.accountRef ?? 'paypal'
  const splitFees = options.splitFees ?? true
  const ownNames = new Set((options.ownNames ?? []).map((n) => normalizeText(n).toLowerCase()))
  const fingerprinter = new Fingerprinter()
  const movements: NamedMovementCandidate[] = []
  const balanceRows: { accountRef: string; date: string; currency: string; balance: string }[] = []
  const lastBalance = new Map<string, Dec>()
  let skipped = 0

  const num = (value: string): string | undefined => {
    const text = english ? value.replace(/,/gu, '') : value
    return optionalDecimal(text, format)
  }

  for (const { record, line } of rows) {
    try {
      const impact = cell(record, ix.impact).toLowerCase()
      if (MEMO.has(impact)) { skipped += 1; continue }
      const date = english ? parseEnglishDate(cell(record, ix.date)) : parseDayFirstDate(cell(record, ix.date))
      const currency = parseCurrency(cell(record, ix.currency))
      const gross = new Money(num(cell(record, ix.gross)) ?? '0')
      const fee = new Money(num(cell(record, ix.fee)) ?? '0')
      const net = new Money(num(cell(record, ix.net)) ?? gross.plus(fee).toFixed())
      if (!gross.plus(fee).eq(net)) warnings.push({ code: 'net-mismatch', line, message: 'Gross plus fee does not equal net' })
      if ((CREDIT.has(impact) && net.isNegative()) || (DEBIT.has(impact) && net.isPositive())) {
        warnings.push({ code: 'sign-mismatch', line, message: 'Amount sign disagrees with the balance-impact column' })
      }
      const balanceText = num(cell(record, ix.balance))
      const previous = lastBalance.get(currency)
      if (balanceText !== undefined) {
        const balance = new Money(balanceText)
        if (previous && !previous.plus(net).eq(balance)) {
          warnings.push({ code: 'balance-break', line, message: `Balance does not follow from the previous ${currency} row` })
        }
        lastBalance.set(currency, balance)
        balanceRows.push({ accountRef, date, currency, balance: balance.toFixed() })
      } else if (previous) {
        lastBalance.set(currency, previous.plus(net))
      }
      const sourceType = cell(record, ix.type)
      const mapped = paypalFlowType(sourceType)
      if (!mapped) unknown.note(sourceType, line)
      const name = cell(record, ix.name).normalize('NFC')
      // A payment to or from the owner's own name moves money between own accounts.
      const own = mapped === 'payment' && Boolean(name) && ownNames.has(normalizeText(name).toLowerCase())
      const flowType = own ? (net.isNegative() ? 'withdrawal' : 'deposit') : mapped ?? 'other'
      const title = cell(record, ix.title) || cell(record, ix.subject)
      const description = [sourceType, name, title].filter(Boolean).join(' · ')
      const id = cell(record, ix.id)
      const reference = cell(record, ix.reference)
      const direction = net.isNegative() ? 'out' : 'in'
      let transferHint: TransferHint | undefined
      if (own) transferHint = { direction, label: name, confidence: 'high' }
      else if (flowType === 'deposit' || flowType === 'withdrawal') transferHint = { direction, label: 'linked card or bank account', confidence: 'medium' }
      const mainAmount = splitFees && !fee.isZero() ? gross : net
      movements.push(buildMovement(PAYPAL_PARSER_ID, fingerprinter, {
        accountRef, date, amount: mainAmount.toFixed(), currency, description, sourceType, flowType,
        ...(id ? { sourceId: id } : {}),
        ...(name ? { counterparty: name } : {}),
        fee: fee.isZero() ? undefined : fee.abs().toFixed(),
        balanceAfter: balanceText,
        transferHint,
        transferGroupHint: flowType === 'fx' && reference ? `paypal-fx:${reference}` : undefined,
      }))
      if (splitFees && !fee.isZero()) {
        movements.push(buildMovement(PAYPAL_PARSER_ID, fingerprinter, {
          accountRef, date, amount: fee.toFixed(), currency, description: `Fee: ${description}`, sourceType: 'Fee', flowType: 'fee',
          ...(id ? { sourceId: `${id}/fee` } : {}),
        }))
      }
    } catch (error) {
      warnings.push({ code: 'invalid-row', line, message: (error as Error).message })
    }
  }
  linkConversions(movements)
  const candidates = [...movements, ...endOfDayPockets(balanceRows)]
  return {
    parserId: PAYPAL_PARSER_ID, parserVersion: PAYPAL_PARSER_VERSION, candidates, warnings,
    summary: summarize(candidates, rows.length, skipped),
  }
}

/** English exports use `M/D/YYYY` or `DD/MM/YYYY` depending on locale; ISO dates are also accepted. */
function parseEnglishDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}/u.test(value)) return value.slice(0, 10)
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(value.trim())
  if (!match) return parseDayFirstDate(value)
  const [, a, b, year] = match
  // Month-first when the first field cannot be a day-first month.
  return Number(b) > 12 ? parseDayFirstDate(`${b}/${a}/${year}`) : parseDayFirstDate(`${a}/${b}/${year}`)
}

/** Fills `fxCounter` on both legs of each conversion group with exactly one debit and one credit leg. */
function linkConversions(movements: NamedMovementCandidate[]): void {
  const groups = new Map<string, NamedMovementCandidate[]>()
  for (const m of movements) {
    if (m.flowType === 'fx' && m.transferGroupHint) groups.set(m.transferGroupHint, [...(groups.get(m.transferGroupHint) ?? []), m])
  }
  for (const legs of groups.values()) {
    const out = legs.filter((m) => new Money(m.amount).isNegative())
    const into = legs.filter((m) => new Money(m.amount).isPositive())
    if (out.length !== 1 || into.length !== 1 || out[0]!.currency === into[0]!.currency) continue
    out[0]!.fxCounter = { amount: into[0]!.amount, currency: into[0]!.currency }
    into[0]!.fxCounter = { amount: out[0]!.amount, currency: out[0]!.currency }
    out[0]!.fxRate = new Money(into[0]!.amount).div(new Money(out[0]!.amount).abs()).toSignificantDigits(12).toFixed()
  }
}
