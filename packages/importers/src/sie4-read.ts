import { IMPORT_LIMITS, ImportParseError, decodeImport, parseDate, parseDecimal } from './shared.js'
import type { ImportWarning } from './shared.js'
import type {
  Sie4Metadata, SieAccount, SieBalance, SieFiscalPeriod, SieObject, SiePeriodBalance, SieTransaction,
  SieVoucher,
} from './sie4-types.js'

export interface SieDocument {
  metadata: Sie4Metadata
  accounts: Map<string, SieAccount>
  fiscalPeriods: SieFiscalPeriod[]
  openingBalances: SieBalance[]
  closingBalances: SieBalance[]
  reportedResults: SieBalance[]
  periodBalances: SiePeriodBalance[]
  vouchers: SieVoucher[]
}

type Token = string | string[]

/** Labels that carry no ledger data used here. They are skipped without a warning. */
const IGNORED = new Set([
  'ADRESS', 'BKOD', 'DIM', 'ENHET', 'FNR', 'FTYP', 'KSUMMA', 'OBJEKT', 'OIB', 'OMFATTN', 'OUB',
  'PBUDGET', 'PROSA', 'TAXAR', 'UNDERDIM', 'BUDGET',
])

/** Split one SIE line into tokens. Quoted fields use `\"` for a literal quote; `{...}` yields a list. */
export function tokenize(line: string, lineNo: number): Token[] {
  const tokens: Token[] = []
  let list: string[] | null = null
  let i = 0
  while (i < line.length) {
    const ch = line[i]!
    if (ch === ' ' || ch === '\t') { i++; continue }
    if (ch === '{') {
      if (list) throw new ImportParseError('Nested object lists are not allowed', lineNo)
      list = []
      i++
      continue
    }
    if (ch === '}') {
      if (!list) throw new ImportParseError('Unexpected }', lineNo)
      tokens.push(list)
      list = null
      i++
      continue
    }
    let value = ''
    if (ch === '"') {
      i++
      let closed = false
      while (i < line.length) {
        const c = line[i]!
        if (c === '\\' && (line[i + 1] === '"' || line[i + 1] === '\\')) { value += line[i + 1]; i += 2; continue }
        if (c === '"') { closed = true; i++; break }
        value += c
        i++
      }
      if (!closed) throw new ImportParseError('Unterminated quoted field', lineNo)
    } else {
      while (i < line.length && !' \t{}"'.includes(line[i]!)) value += line[i++]
    }
    if (list) list.push(value)
    else tokens.push(value)
  }
  if (list) throw new ImportParseError('Unterminated object list', lineNo)
  return tokens
}

function str(token: Token | undefined): string | undefined {
  return typeof token === 'string' ? token : undefined
}

function objects(token: Token | undefined): SieObject[] {
  if (!Array.isArray(token)) return []
  const result: SieObject[] = []
  for (let i = 0; i + 1 < token.length; i += 2) result.push({ dimension: token[i]!, object: token[i + 1]! })
  return result
}

function sieDate(value: string | undefined, lineNo: number): string {
  if (!value) throw new ImportParseError('Missing date', lineNo)
  try {
    return parseDate(value, 'YYYYMMDD')
  } catch (error) {
    throw new ImportParseError((error as Error).message, lineNo)
  }
}

function sieAmount(value: string | undefined, lineNo: number): string {
  if (value === undefined || value === '') throw new ImportParseError('Missing amount', lineNo)
  try {
    return parseDecimal(value, 'decimal-dot')
  } catch {
    throw new ImportParseError(`Invalid amount ${JSON.stringify(value)}`, lineNo)
  }
}

function optionalAmount(value: string | undefined, lineNo: number): string | undefined {
  return value === undefined || value === '' ? undefined : sieAmount(value, lineNo)
}

function accountCode(value: string | undefined, lineNo: number): string {
  if (!value || !/^\d{1,10}$/u.test(value)) throw new ImportParseError(`Invalid account ${JSON.stringify(value ?? '')}`, lineNo)
  return value
}

function relativeYear(value: string | undefined, lineNo: number): number {
  if (!value || !/^-?\d{1,3}$/u.test(value)) throw new ImportParseError('Invalid fiscal year index', lineNo)
  return Number(value)
}

const isAscii = (bytes: Uint8Array) => bytes.every((b) => b < 0x80)

/** Decode bytes, honouring #FORMAT PC8 but accepting UTF-8 exports that still declare PC8. */
export function decodeSie(
  input: Uint8Array | string, forced: 'cp437' | 'utf-8' | undefined, warnings: ImportWarning[],
): { text: string; encoding: Sie4Metadata['encoding'] } {
  if (typeof input === 'string') return { text: decodeImport(input, 'utf-8', IMPORT_LIMITS.sieBytes), encoding: 'text' }
  if (forced) return { text: decodeImport(input, forced, IMPORT_LIMITS.sieBytes), encoding: forced }
  const probe = decodeImport(input, 'latin1', IMPORT_LIMITS.sieBytes)
  const format = /^[ \t]*#FORMAT[ \t]+"?([A-Za-z0-9]+)"?/mu.exec(probe)?.[1]?.toUpperCase()
  if (format && format !== 'PC8') {
    warnings.push({ code: 'unknown-format', message: `#FORMAT ${format} is not PC8; decoding as PC8` })
  }
  if (!isAscii(input)) {
    try {
      const text = decodeImport(input, 'utf-8', IMPORT_LIMITS.sieBytes)
      warnings.push({ code: 'utf8-content', message: 'File declares PC8 but its bytes are valid UTF-8; decoded as UTF-8' })
      return { text, encoding: 'utf-8' }
    } catch {
      // Not UTF-8: fall through to PC8.
    }
  }
  return { text: decodeImport(input, 'cp437', IMPORT_LIMITS.sieBytes), encoding: 'cp437' }
}

export function readSie(text: string, encoding: Sie4Metadata['encoding'], warnings: ImportWarning[]): SieDocument {
  const lines = text.split(/\r\n|\r|\n/u)
  if (lines.length > IMPORT_LIMITS.sieLines) throw new ImportParseError('SIE file exceeds the line limit')
  const doc: SieDocument = {
    metadata: { encoding, currency: 'SEK' },
    accounts: new Map(),
    fiscalPeriods: [],
    openingBalances: [],
    closingBalances: [],
    reportedResults: [],
    periodBalances: [],
    vouchers: [],
  }
  const account = (code: string): SieAccount => {
    let entry = doc.accounts.get(code)
    if (!entry) doc.accounts.set(code, entry = { code, sruCodes: [] })
    return entry
  }
  const unknown = new Set<string>()
  let voucher: SieVoucher | null = null
  let inBlock = false
  let pendingRtrans: SieTransaction | null = null

  const closeRtrans = (lineNo: number) => {
    if (pendingRtrans) {
      warnings.push({ code: 'rtrans-without-copy', line: lineNo, message: '#RTRANS was not followed by its #TRANS copy' })
      pendingRtrans = null
    }
  }

  for (let index = 0; index < lines.length; index++) {
    const lineNo = index + 1
    const raw = lines[index]!
    if (raw.length > IMPORT_LIMITS.recordLength) throw new ImportParseError('Line exceeds the length limit', lineNo)
    const line = raw.trim()
    if (!line) continue
    if (line === '{') {
      if (!voucher || inBlock) throw new ImportParseError('Unexpected {', lineNo)
      inBlock = true
      continue
    }
    if (line === '}') {
      if (!inBlock) throw new ImportParseError('Unexpected }', lineNo)
      closeRtrans(lineNo)
      inBlock = false
      voucher = null
      continue
    }
    if (!line.startsWith('#')) {
      warnings.push({ code: 'stray-line', line: lineNo, message: 'Line does not start with a #label; skipped' })
      continue
    }
    const tokens = tokenize(line, lineNo)
    const label = str(tokens[0])!.slice(1).toUpperCase()
    const f = tokens.slice(1)

    if (inBlock) {
      if (label !== 'TRANS' && label !== 'RTRANS' && label !== 'BTRANS') {
        throw new ImportParseError(`#${label} is not allowed inside a voucher`, lineNo)
      }
      const transaction: SieTransaction = {
        kind: label,
        status: label === 'BTRANS' ? 'removed' : 'active',
        line: lineNo,
        account: accountCode(str(f[0]), lineNo),
        objects: objects(f[1]),
        amount: sieAmount(str(f[2]), lineNo),
        date: str(f[3]) ? sieDate(str(f[3]), lineNo) : voucher!.date,
        description: str(f[4]) || undefined,
        quantity: optionalAmount(str(f[5]), lineNo),
        signature: str(f[6]) || undefined,
      }
      if (label === 'TRANS' && pendingRtrans) {
        const p: SieTransaction = pendingRtrans
        if (p.account === transaction.account && p.amount === transaction.amount && p.date === transaction.date) {
          transaction.status = 'compatibility-copy'
        } else {
          warnings.push({ code: 'rtrans-without-copy', line: lineNo, message: '#RTRANS was not followed by an identical #TRANS' })
        }
        pendingRtrans = null
      } else {
        closeRtrans(lineNo)
      }
      if (label === 'RTRANS') pendingRtrans = transaction
      voucher!.transactions.push(transaction)
      continue
    }
    if (voucher) throw new ImportParseError('#VER must be followed by a { block', lineNo)

    switch (label) {
      case 'FLAGGA': doc.metadata.flag = str(f[0]); break
      case 'PROGRAM': doc.metadata.program = { name: str(f[0]) ?? '', version: str(f[1]) || undefined }; break
      case 'FORMAT': doc.metadata.format = str(f[0]); break
      case 'GEN': doc.metadata.generated = { date: sieDate(str(f[0]), lineNo), signature: str(f[1]) || undefined }; break
      case 'SIETYP':
        doc.metadata.sieType = str(f[0])
        if (str(f[0]) !== '4') warnings.push({ code: 'sie-type', line: lineNo, message: `#SIETYP ${str(f[0])} is not 4` })
        break
      case 'FNAMN': doc.metadata.companyName = str(f[0]); break
      case 'ORGNR': doc.metadata.orgNumber = str(f[0]); break
      case 'KPTYP': doc.metadata.chartType = str(f[0]); break
      case 'VALUTA': doc.metadata.currency = (str(f[0]) ?? 'SEK').toUpperCase(); break
      case 'RAR': {
        const year = relativeYear(str(f[0]), lineNo)
        const startDate = sieDate(str(f[1]), lineNo)
        const endDate = sieDate(str(f[2]), lineNo)
        if (endDate < startDate) throw new ImportParseError('#RAR ends before it starts', lineNo)
        if (doc.fiscalPeriods.some((p) => p.year === year)) throw new ImportParseError(`Duplicate #RAR ${year}`, lineNo)
        doc.fiscalPeriods.push({ year, startDate, endDate })
        break
      }
      case 'KONTO': account(accountCode(str(f[0]), lineNo)).name = str(f[1]); break
      case 'KTYP': account(accountCode(str(f[0]), lineNo)).type = str(f[1])?.toUpperCase(); break
      case 'SRU': {
        const code = str(f[1])
        if (code) account(accountCode(str(f[0]), lineNo)).sruCodes.push(code)
        break
      }
      case 'IB':
      case 'UB':
      case 'RES': {
        const balance: SieBalance = {
          year: relativeYear(str(f[0]), lineNo),
          account: accountCode(str(f[1]), lineNo),
          amount: sieAmount(str(f[2]), lineNo),
          quantity: optionalAmount(str(f[3]), lineNo),
          line: lineNo,
        }
        const target = label === 'IB' ? doc.openingBalances : label === 'UB' ? doc.closingBalances : doc.reportedResults
        target.push(balance)
        break
      }
      case 'PSALDO': {
        const period = str(f[1]) ?? ''
        if (!/^\d{6}$/u.test(period)) throw new ImportParseError('Invalid #PSALDO period', lineNo)
        const month = `${period.slice(0, 4)}-${period.slice(4)}`
        sieDate(`${period}01`, lineNo)
        doc.periodBalances.push({
          year: relativeYear(str(f[0]), lineNo),
          month,
          account: accountCode(str(f[2]), lineNo),
          objects: objects(f[3]),
          amount: sieAmount(str(f[4]), lineNo),
          quantity: optionalAmount(str(f[5]), lineNo),
          line: lineNo,
        })
        break
      }
      case 'VER': {
        voucher = {
          line: lineNo,
          series: str(f[0]) ?? '',
          number: str(f[1]) ?? '',
          date: sieDate(str(f[2]), lineNo),
          description: str(f[3]) || undefined,
          registrationDate: str(f[4]) ? sieDate(str(f[4]), lineNo) : undefined,
          signature: str(f[5]) || undefined,
          transactions: [],
        }
        doc.vouchers.push(voucher)
        break
      }
      case 'TRANS':
      case 'RTRANS':
      case 'BTRANS':
        throw new ImportParseError(`#${label} outside a voucher`, lineNo)
      default:
        if (!IGNORED.has(label) && !unknown.has(label)) {
          unknown.add(label)
          warnings.push({ code: 'unknown-label', line: lineNo, message: `Unknown label #${label} skipped` })
        }
    }
  }
  if (inBlock || voucher) throw new ImportParseError('Unterminated voucher block at end of file')
  if (!doc.metadata.flag && doc.metadata.flag !== '') warnings.push({ code: 'missing-flagga', message: 'File has no #FLAGGA' })
  doc.fiscalPeriods.sort((a, b) => b.year - a.year)
  return doc
}
