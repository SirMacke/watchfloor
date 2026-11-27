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
