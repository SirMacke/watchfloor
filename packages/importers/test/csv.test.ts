import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ImportParseError, parseCsv } from '../src/index.js'
import type { CsvConfig, MovementCandidate, ObservationCandidate } from '../src/index.js'

const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures', name)))

const swedishConfig: CsvConfig = {
  accountRef: 'demo:checking',
  encoding: 'cp1252',
  columns: { date: 'Bokföringsdag', description: 'Text', amount: 'Belopp', balance: 'Saldo' },
  defaultCurrency: 'SEK',
  rowOrder: 'newest-first',
}

const isoConfig: CsvConfig = {
  accountRef: 'demo:eur',
  columns: { date: 'Date', description: 'Description', counterparty: 'Counterparty', debit: 'Debit', credit: 'Credit', currency: 'Currency' },
}

const movements = (r: { candidates: unknown[] }) => r.candidates.filter((c): c is MovementCandidate => (c as MovementCandidate).kind === 'movement')
const observations = (r: { candidates: unknown[] }) => r.candidates.filter((c): c is ObservationCandidate => (c as ObservationCandidate).kind === 'observation')

describe('generic CSV, Swedish bank format', () => {
  const result = parseCsv(fixture('bank-swedish.csv'), swedishConfig)

  it('detects the delimiter and decodes cp1252', () => {
    expect(result.preview.delimiter).toBe(';')
    expect(result.warnings).toEqual([])
    expect(movements(result).map((m) => m.description)).toContain('Överföring från sparkonto')
    expect(movements(result).map((m) => m.description)).toContain('Swish; Testperson Ett')
  })

  it('parses Swedish amounts with signs', () => {
    const purchase = movements(result).find((m) => m.description === 'KORTKÖP Exempelbutiken')!
    expect(purchase.amount).toBe('-1234.56')
    expect(purchase.currency).toBe('SEK')
    expect(movements(result).find((m) => m.description === 'Ränta')!.amount).toBe('1.23')
  })

  it('builds a preview summary', () => {
    expect(result.preview.rows).toBe(8)
    expect(result.preview.movementRows).toBe(8)
    expect(result.preview.dateRange).toEqual({ from: '2025-03-01', to: '2025-03-31' })
    expect(result.preview.totals).toEqual([{ currency: 'SEK', inflows: '33501.23', outflows: '11374.56', net: '22126.67' }])
  })

  it('flags exact in-file duplicates and keeps both with distinct fingerprints', () => {
    const coffees = movements(result).filter((m) => m.description === 'KORTKÖP Kafé Exempel')
    expect(coffees).toHaveLength(2)
    expect(coffees[0]!.fingerprint).not.toBe(coffees[1]!.fingerprint)
    expect(result.preview.duplicates).toHaveLength(1)
    expect(new Set(movements(result).map((m) => m.fingerprint)).size).toBe(8)
  })

  it('emits one end-of-day balance per day (newest-first: the first row of each day)', () => {
    const obs = observations(result)
    expect(obs.map((o) => o.effectiveDate).sort()).toEqual(['2025-03-01', '2025-03-03', '2025-03-10', '2025-03-25', '2025-03-27', '2025-03-31'])
    expect(obs.find((o) => o.effectiveDate === '2025-03-03')!.amount).toBe('15675.44')
    expect(obs.find((o) => o.effectiveDate === '2025-03-31')!.amount).toBe('34126.67')
    expect(obs.every((o) => o.unit === 'SEK' && o.scope === 'pocket')).toBe(true)
  })

  it('re-import yields identical fingerprints', () => {
    const again = parseCsv(fixture('bank-swedish.csv'), swedishConfig)
    expect(again.candidates).toEqual(result.candidates)
  })

  it('fingerprints do not depend on row order or line endings', () => {
    const text = new TextDecoder('windows-1252').decode(fixture('bank-swedish.csv'))
    const [header, ...rows] = text.trimEnd().split('\r\n')
    const reordered = [header, ...rows.reverse()].join('\n')
    const r = parseCsv(reordered, { ...swedishConfig, rowOrder: 'oldest-first' })
    expect(new Set(movements(r).map((m) => m.fingerprint))).toEqual(new Set(movements(result).map((m) => m.fingerprint)))
    expect(observations(r)).toEqual(expect.arrayContaining(observations(result)))
  })

  it('outflow-positive sign convention inverts movements', () => {
    const r = parseCsv(fixture('bank-swedish.csv'), { ...swedishConfig, signConvention: 'outflow-positive' })
    expect(movements(r).find((m) => m.description === 'KORTKÖP Exempelbutiken')!.amount).toBe('1234.56')
  })
})

describe('generic CSV, ISO format with debit/credit columns', () => {
  const result = parseCsv(fixture('bank-iso.csv'), isoConfig)

  it('maps debit and credit to signed amounts', () => {
    expect(result.preview.delimiter).toBe(',')
    const byDescription = Object.fromEntries(movements(result).map((m) => [m.description, m]))
    expect(byDescription['Salary April']!.amount).toBe('2850')
    expect(byDescription['Groceries, weekly']!.amount).toBe('-123.45')
    expect(byDescription['Groceries, weekly']!.counterparty).toBe('Example Market')
    expect(byDescription['Refund']!.amount).toBe('23.45')
    expect(result.preview.totals).toEqual([{ currency: 'EUR', inflows: '2873.45', outflows: '625.95', net: '2247.5' }])
    expect(observations(result)).toHaveLength(0)
  })

  it('warns on rows with both debit and credit', () => {
    const text = 'Date,Description,Counterparty,Debit,Credit,Currency\n2025-04-01,Odd,X,1.00,2.00,EUR\n2025-04-02,Ok,X,1.00,,EUR\n'
    const r = parseCsv(text, isoConfig)
    expect(r.warnings).toMatchObject([{ code: 'invalid-amount', line: 2 }])
    expect(movements(r)).toHaveLength(1)
  })
})

describe('generic CSV mapping edge cases', () => {
  it('reads DD.MM.YYYY and dot-thousands Swedish amounts by column index', () => {
    const text = '31.01.2025;Hyra;-1.234,56;10.000,00\n01.02.2025;Lön;25.000,00;35.000,00\n'
    const r = parseCsv(text, {
      accountRef: 'demo', headerRow: false, dateFormat: 'DD.MM.YYYY', numberFormat: 'swedish', defaultCurrency: 'SEK',
      columns: { date: 0, description: 1, amount: 2, balance: 3 },
    })
    expect(movements(r).map((m) => [m.date, m.amount])).toEqual([['2025-01-31', '-1234.56'], ['2025-02-01', '25000']])
    expect(observations(r).map((o) => o.amount)).toEqual(['10000', '35000'])
  })

  it('reports invalid dates as row warnings', () => {
    const r = parseCsv('Date,Amount\n2025-02-30,1\n2025-02-28,2\n', { accountRef: 'demo', defaultCurrency: 'SEK', columns: { date: 'Date', amount: 'Amount' } })
    expect(r.warnings).toMatchObject([{ code: 'invalid-row', line: 2 }])
    expect(movements(r)).toHaveLength(1)
  })

  it('requires a currency and existing headers', () => {
    expect(() => parseCsv('Date,Amount\n', { accountRef: 'demo', columns: { date: 'Date', amount: 'Amount' } })).toThrow(ImportParseError)
    expect(() => parseCsv('Date;Amount\n2025-01-01;1\n', { accountRef: 'demo', defaultCurrency: 'SEK', delimiter: ';', columns: { date: 'Datum', amount: 'Amount' } }))
      .toThrow(/missing/u)
  })

  it('enforces the size limit', () => {
    const big = new Uint8Array(9 * 1024 * 1024).fill(0x61)
    expect(() => parseCsv(big, { accountRef: 'demo', defaultCurrency: 'SEK', columns: { date: 0, amount: 1 } })).toThrow(/limit/u)
  })
})

describe('generic CSV, comma thousands and comma decimals', () => {
  const read = (numbers: string[], numberFormat?: CsvConfig['numberFormat']) => {
    const text = ['Date;Text;Amount', ...numbers.map((n, i) => `2026-01-${String(i + 1).padStart(2, '0')};Row;${n}`)].join('\n')
    const r = parseCsv(text, { accountRef: 'demo', defaultCurrency: 'USD', numberFormat, columns: { date: 'Date', description: 'Text', amount: 'Amount' } })
    return { amounts: movements(r).map((m) => m.amount), warnings: r.warnings }
  }

  it('auto skips a lone comma before three digits when nothing in the file says what it means', () => {
    const r = read(['-1,200', '4,500', '100', '\u22121,200'])
    expect(r.amounts).toEqual(['100'])
    expect(r.warnings).toMatchObject([{ code: 'invalid-amount', line: 2 }, { code: 'invalid-amount', line: 3 }, { code: 'invalid-amount', line: 5 }])
    expect(r.warnings[0]!.message).toMatch(/number format 1234\.56 .*1 234,56/iu)
  })

  it.each([['-89.90'], ['-1,234.56'], ['1,234,567']])('auto reads comma thousands when %j shows dot decimals', (proof) => {
    const r = read(['-1,200', '4,500', proof])
    expect(r.amounts).toEqual(['-1200', '4500', proof.replaceAll(',', '').replace(/0$/u, '')])
    expect(r.warnings).toEqual([])
  })

  it.each([
    ['-900,00', '-900'], ['1 234,56', '1234.56'], ['12,5', '12.5'], ['0,125', '0.125'], ['1 234,567', '1234.567'],
    ['1234,567', '1234.567'], ['1.234,567', '1234.567'],
  ])('auto reads three decimals when %j shows decimal commas', (proof, value) => {
    const r = read(['-1,200', '4,500', proof])
    expect(r.amounts).toEqual(['-1.2', '4.5', value])
    expect(r.warnings).toEqual([])
  })

  it('auto does not pick a side when the file shows both', () => {
    const r = read(['4,500', '4.500', '-89.90', '-900,00'])
    expect(r.amounts).toEqual(['-89.9', '-900'])
    expect(r.warnings.map((w) => w.line)).toEqual([2, 3])
  })

  it('auto reads dot thousands when other rows show decimal commas, and keeps a bare 1.234 otherwise', () => {
    expect(read(['1.234', '-900,00']).amounts).toEqual(['1234', '-900'])
    expect(read(['1.234', '-89.90']).amounts).toEqual(['1.234', '-89.9'])
    expect(read(['1.234']).amounts).toEqual(['1.234'])
    expect(read(['1.200', '-4.500', '1.234.567'])).toEqual({ amounts: ['1200', '-4500', '1234567'], warnings: [] })
  })

  it('the balance column counts as evidence, and an unclear balance is left out with a warning', () => {
    const parse = (rows: string) => parseCsv(`Date;Amount;Balance\n${rows}`, {
      accountRef: 'demo', defaultCurrency: 'USD', columns: { date: 'Date', amount: 'Amount', balance: 'Balance' } })
    expect(movements(parse('2026-01-02;4,500;5,000.00\n'))[0]!.amount).toBe('4500')
    const unclear = parse('2026-01-02;100;5,000\n')
    expect(observations(unclear)).toEqual([])
    expect(unclear.warnings).toMatchObject([{ code: 'invalid-balance', line: 2 }])
  })

  it('dot decimals accepts comma thousands in correct groups only', () => {
    expect(read(['1,234.56', '4,500', '-1,234,567', '+12,345.6', '1234.56', '1.234'], 'decimal-dot'))
      .toEqual({ amounts: ['1234.56', '4500', '-1234567', '12345.6', '1234.56', '1.234'], warnings: [] })
    const bad = ['1,23', '1234,567', '12,34,567', '1,2345', ',500', '0,500', '1,234.', '1.234,567', '1,234.5,6', '1 234,567']
    const r = read(bad, 'decimal-dot')
    expect(r.amounts).toEqual([])
    expect(r.warnings).toHaveLength(bad.length)
  })

  it('swedish keeps reading a comma as the decimal comma', () => {
    expect(read(['4,500', '-1,200'], 'swedish')).toEqual({ amounts: ['4.5', '-1.2'], warnings: [] })
  })
})

describe('generic CSV, rows against the chosen order', () => {
  const rows = ['2026-01-31;-900,00;100,00', '2026-01-31;800,00;1000,00', '2026-01-30;-50,00;200,00']
  const parse = (lines: string[], rowOrder?: CsvConfig['rowOrder']) => parseCsv(['Datum;Belopp;Saldo', ...lines].join('\n'), {
    accountRef: 'demo', defaultCurrency: 'SEK', rowOrder, columns: { date: 'Datum', amount: 'Belopp', balance: 'Saldo' } })
  const on = (r: ReturnType<typeof parse>, date: string) => observations(r).find((o) => o.effectiveDate === date)?.amount

  it('stores the closing balance of a newest-first file and says so', () => {
    for (const order of [undefined, 'oldest-first'] as const) {
      const r = parse(rows, order)
      expect(on(r, '2026-01-31')).toBe('100')
      expect(r.warnings).toMatchObject([{ code: 'row-order', message: expect.stringMatching(/newest first/u) }])
    }
    expect(parse(rows, 'newest-first').warnings).toEqual([])
  })

  it('stores the closing balance of an oldest-first file read as newest first', () => {
    const r = parse([...rows].reverse(), 'newest-first')
    expect(on(r, '2026-01-31')).toBe('100')
    expect(r.warnings).toMatchObject([{ code: 'row-order', message: expect.stringMatching(/oldest first/u) }])
  })

  it('keeps the chosen order when there is one day only', () => {
    expect(on(parse(rows.slice(0, 2), 'oldest-first'), '2026-01-31')).toBe('1000')
    expect(on(parse(rows.slice(0, 2), 'newest-first'), '2026-01-31')).toBe('100')
    expect(parse(rows.slice(0, 2)).warnings).toEqual([])
  })

  it('says nothing when the order changes no balance', () => {
    expect(parse([rows[0]!, rows[2]!]).warnings).toEqual([])
  })

  it('keeps the chosen order and warns when only most dates run against it', () => {
    const r = parse([...rows, '2026-01-29;1,00;250,00', '2026-01-30;1,00;200,00'])
    expect(on(r, '2026-01-31')).toBe('1000')
    expect(r.warnings).toMatchObject([{ code: 'row-order', message: expect.stringMatching(/Check/u) }])
  })

  it('warns when as many dates run one way as the other', () => {
    const r = parse([...rows, '2026-02-01;1,00;50,00'])
    expect(on(r, '2026-01-31')).toBe('1000')
    expect(r.warnings).toMatchObject([{ code: 'row-order', message: expect.stringMatching(/Check/u) }])
  })

  it('reads a currency with a single day in the order of the whole file', () => {
    const r = parseCsv(['Datum;Belopp;Saldo;Valuta', '2026-01-31;1,00;100,00;SEK', '2026-01-30;1,00;99,00;SEK',
      '2026-01-29;-5,00;10,00;EUR', '2026-01-29;5,00;15,00;EUR'].join('\n'), {
      accountRef: 'demo', columns: { date: 'Datum', amount: 'Belopp', balance: 'Saldo', currency: 'Valuta' } })
    expect(observations(r).find((o) => o.unit === 'EUR')?.amount).toBe('10')
    expect(r.warnings).toMatchObject([{ code: 'row-order', message: expect.stringMatching(/EUR/u) }])
  })

  it('judges each currency by its own rows', () => {
    const r = parseCsv(['Datum;Belopp;Saldo;Valuta', '2026-01-01;1,00;1,00;EUR', '2026-01-02;1,00;2,00;EUR', '2026-01-02;1,00;3,00;EUR',
      ...rows.map((row) => `${row};SEK`)].join('\n'), {
      accountRef: 'demo', columns: { date: 'Datum', amount: 'Belopp', balance: 'Saldo', currency: 'Valuta' } })
    expect(observations(r).map((o) => [o.unit, o.effectiveDate, o.amount])).toEqual([
      ['EUR', '2026-01-01', '1'], ['EUR', '2026-01-02', '3'], ['SEK', '2026-01-31', '100'], ['SEK', '2026-01-30', '200']])
    expect(r.warnings).toHaveLength(1)
  })
})
