import { ImportParseError, Money, normalizeText, parseCurrency, parseDate } from '../shared.js'
import type { ImportWarning, ObservationCandidate } from '../shared.js'
import {
  Fingerprinter, UnknownTypes, buildMovement, cell, columnIndex, endOfDayPockets, foldLabel, hasHeaders, optionalDecimal,
  pairTransfers, readCsvFile, summarize,
} from './common.js'
import type { Dec, NamedFlowType, NamedMovementCandidate, NamedParseResult, NamedParserInfo, TransferHint } from './common.js'

export const REVOLUT_PARSER_ID = 'revolut-statement'
export const REVOLUT_PARSER_VERSION = '1'

/** Swedish and English column names of the personal account statement. */
const COLUMNS = {
  type: ['Typ', 'Type'], product: ['Produkt', 'Product'], started: ['Startdatum', 'Started Date'],
  completed: ['Slutfört datum', 'Completed Date'], description: ['Beskrivning', 'Description'], amount: ['Belopp', 'Amount'],
  fee: ['Avgift', 'Fee'], currency: ['Valuta', 'Currency'], state: ['State', 'State'], balance: ['Saldo', 'Balance'],
} as const

export const revolutParser: NamedParserInfo = {
  id: REVOLUT_PARSER_ID,
  version: REVOLUT_PARSER_VERSION,
  detect: (header) => [0, 1].some((lang) => hasHeaders(header, (['type', 'product', 'completed', 'description', 'amount', 'currency', 'state', 'balance'] as const)
    .map((k) => COLUMNS[k][lang]!))),
}

const COMPLETED = new Set(['klar', 'slutford', 'completed'])

/** Folded type label → flow. `Överföringen` (transfer) is decided per row. */
const TYPE_MAP: Record<string, NamedFlowType | 'transfer?'> = {
  pafyllning: 'deposit', topup: 'deposit',
  kortbetalning: 'payment', cardpayment: 'payment',
  kortaterbetalning: 'refund', cardrefund: 'refund', aterbetalning: 'refund', refund: 'refund', cashback: 'refund',
  vaxling: 'fx', exchange: 'fx',
  overforingen: 'transfer?', overforing: 'transfer?', transfer: 'transfer?',
  ranta: 'interest', interest: 'interest',
  avgift: 'fee', fee: 'fee', charge: 'fee',
  uttag: 'payment', atm: 'payment',
  utdelning: 'dividend', dividend: 'dividend',
}

const OWN_POCKET = /\b(vault|valv|spar\w*|savings|flexib\w*|flexible|pocket|ficka|ins[äa]ttningskonto)\b/iu

export interface RevolutOptions {
  /** Account ref prefix; the product is appended (`revolut:<product>`). Default `revolut:`. */
  accountRefPrefix?: string
  /** Owner names as Revolut prints them; a transfer naming one is an own-account transfer. */
  ownNames?: readonly string[]
}

export interface RevolutParseResult extends NamedParseResult {
  parserId: typeof REVOLUT_PARSER_ID
  /** Per product and currency: first and last balance as printed. */
  balances: { accountRef: string; product: string; currency: string; rows: number; opening?: string; closing?: string }[]
  /** Rows skipped because they are not completed, per state. */
  skippedStates: Record<string, number>
}

export function revolutProductRef(product: string, prefix = 'revolut:'): string {
  const slug = product.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '')
  return `${prefix}${slug || 'current'}`
}

function revolutDate(value: string): string {
  const text = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}/u.test(text)) throw new ImportParseError(`Expected a date, got "${text.slice(0, 32)}"`)
  return parseDate(text.slice(0, 10))
}

/**
 * Revolut personal account statement CSV (Swedish or English locale), one file per currency, oldest first.
 * Completed rows only (`State` = `KLAR`/`COMPLETED`); the date is the completion date. `Saldo` is the running
 * balance of the row's product after `Belopp − Avgift`, so a non-zero fee becomes its own fee movement.
 * `Växling` legs in different currency files are paired by their start time.
 */
export function parseRevolutStatements(files: readonly (Uint8Array | string)[], options: RevolutOptions = {}): RevolutParseResult {
  const warnings: ImportWarning[] = []
  const unknown = new UnknownTypes(warnings)
  const prefix = options.accountRefPrefix ?? 'revolut:'
  const ownNames = (options.ownNames ?? []).map((n) => normalizeText(n).toLowerCase()).filter(Boolean)
  const movements: NamedMovementCandidate[] = []
  const balanceRows: { accountRef: string; date: string; currency: string; balance: string }[] = []
  const balances: RevolutParseResult['balances'] = []
  const skippedStates: Record<string, number> = {}
  const fxLegs: { started: string; movement: NamedMovementCandidate }[] = []
  const fingerprinter = new Fingerprinter()
  let rowCount = 0
  let skipped = 0

  for (const [fileIndex, input] of files.entries()) {
    const { header, rows } = readCsvFile(input, { delimiter: ',', fallbackEncoding: 'cp1252' }, warnings)
    if (!revolutParser.detect(header)) throw new ImportParseError(`File ${fileIndex + 1} is not a Revolut statement (header mismatch)`)
    rowCount += rows.length
    const ix = Object.fromEntries(Object.entries(COLUMNS).map(([k, names]) =>
      [k, columnIndex(header, names, !['fee', 'started', 'product'].includes(k))])) as Record<keyof typeof COLUMNS, number>
    type Row = { line: number; record: string[]; date: string; started: string; amount: Dec; fee: Dec; balance?: Dec; currency: string; product: string }
    const parsed: Row[] = []
    for (const { record, line } of rows) {
      const state = cell(record, ix.state)
      if (!COMPLETED.has(foldLabel(state))) {
        skipped += 1
        skippedStates[state || '(empty)'] = (skippedStates[state || '(empty)'] ?? 0) + 1
        continue
      }
      try {
        const balanceText = optionalDecimal(cell(record, ix.balance), 'auto')
        parsed.push({
          line, record, date: revolutDate(cell(record, ix.completed)), started: cell(record, ix.started),
          amount: new Money(optionalDecimal(cell(record, ix.amount), 'auto') ?? '0'),
          fee: new Money(optionalDecimal(cell(record, ix.fee), 'auto') ?? '0').abs(),
          currency: parseCurrency(cell(record, ix.currency)), product: cell(record, ix.product).normalize('NFC'),
          ...(balanceText ? { balance: new Money(balanceText) } : {}),
        })
      } catch (error) {
        warnings.push({ code: 'invalid-row', line, message: (error as Error).message })
      }
    }
    const first = parsed[0]
    const last = parsed[parsed.length - 1]
    const chronological = first && last && first.date > last.date ? [...parsed].reverse() : parsed
    const previous = new Map<string, Dec>()
    const perPocket = new Map<string, RevolutParseResult['balances'][number]>()
    for (const row of chronological) {
      const { record, line, date, amount, fee, currency } = row
      const accountRef = revolutProductRef(row.product, prefix)
      const pocketKey = `${accountRef}\u0000${currency}`
      const before = previous.get(pocketKey)
      const effect = amount.minus(fee)
      if (before && row.balance && !before.plus(effect).eq(row.balance)) {
        warnings.push({ code: 'balance-break', line, message: `Running balance does not follow from the previous row (${row.product || 'account'} ${currency})` })
      }
      previous.set(pocketKey, row.balance ?? (before ?? new Money(0)).plus(effect))
      const pocket = perPocket.get(pocketKey) ?? { accountRef, product: row.product, currency, rows: 0 }
      if (pocket.rows === 0 && row.balance) pocket.opening = row.balance.minus(effect).toFixed()
      pocket.rows += 1
      if (row.balance) pocket.closing = row.balance.toFixed()
      perPocket.set(pocketKey, pocket)

      const sourceType = cell(record, ix.type).normalize('NFC')
      const description = cell(record, ix.description).normalize('NFC')
      const direction = amount.isNegative() ? 'out' : 'in'
      const rule = TYPE_MAP[foldLabel(sourceType)]
      let flowType: NamedFlowType
      let transferHint: TransferHint | undefined
      const lower = normalizeText(description).toLowerCase()
      const own = ownNames.some((n) => lower.includes(n))
      if (rule === 'transfer?') {
        if (OWN_POCKET.test(description) || OWN_POCKET.test(row.product)) {
          flowType = 'transfer'
          transferHint = { direction, label: description, confidence: 'high' }
        } else if (own) {
          flowType = amount.isNegative() ? 'withdrawal' : 'deposit'
          transferHint = { direction, label: description, confidence: 'high' }
        } else {
          flowType = 'payment'
        }
      } else {
        if (!rule) unknown.note(sourceType || '(empty)', line)
        flowType = rule ?? 'other'
        if (flowType === 'deposit') transferHint = { direction, label: 'top-up from a linked card or bank', confidence: 'medium' }
      }
      const movement = buildMovement(REVOLUT_PARSER_ID, fingerprinter, {
        accountRef, date, amount: amount.toFixed(), currency, description: description || sourceType, sourceType, flowType,
        ...(row.started ? { sourceId: row.started } : {}),
        fee: fee.isZero() ? undefined : fee.toFixed(),
        balanceAfter: row.balance && fee.isZero() ? row.balance.toFixed() : undefined,
        transferHint,
      })
      movements.push(movement)
      if (flowType === 'fx' && row.started) fxLegs.push({ started: row.started, movement })
      if (!fee.isZero()) {
        movements.push(buildMovement(REVOLUT_PARSER_ID, fingerprinter, {
          accountRef, date, amount: fee.negated().toFixed(), currency, description: `Avgift: ${description || sourceType}`,
          sourceType: 'Avgift', flowType: 'fee', ...(row.started ? { sourceId: row.started } : {}),
          balanceAfter: row.balance?.toFixed(),
        }))
      }
      if (row.balance) balanceRows.push({ accountRef, date, currency, balance: row.balance.toFixed() })
    }
    balances.push(...perPocket.values())
  }
  // Currency exchanges: the legs in two currency files share the start time.
  for (const out of fxLegs) {
    if (!new Money(out.movement.amount).isNegative() || out.movement.transferGroupHint) continue
    const into = fxLegs.find((l) => l.started === out.started && !l.movement.transferGroupHint && l.movement.currency !== out.movement.currency
      && new Money(l.movement.amount).isPositive())
    if (!into) continue
    const group = `revolut-fx:${out.movement.fingerprint.slice(0, 16)}`
    out.movement.transferGroupHint = group
    into.movement.transferGroupHint = group
    out.movement.fxCounter = { amount: into.movement.amount, currency: into.movement.currency }
    out.movement.fxRate = new Money(into.movement.amount).div(new Money(out.movement.amount).abs()).toSignificantDigits(10).toFixed()
  }
  pairTransfers(movements, 'revolut')
  if (skipped) {
    warnings.push({ code: 'skipped-state', message: `${skipped} row(s) not completed were skipped (${Object.entries(skippedStates).map(([s, n]) => `${s}: ${n}`).join(', ')})` })
  }
  const observations: ObservationCandidate[] = endOfDayPockets(balanceRows)
  const candidates = [...movements, ...observations]
  return {
    parserId: REVOLUT_PARSER_ID, parserVersion: REVOLUT_PARSER_VERSION, candidates, warnings, balances, skippedStates,
    summary: summarize(candidates, rowCount, skipped),
  }
}
