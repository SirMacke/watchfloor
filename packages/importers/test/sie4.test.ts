import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import iconv from 'iconv-lite'
import { describe, expect, it } from 'vitest'
import { ImportParseError, Money, parseSie4, tokenizeSieLine } from '../src/index.js'
import type { Sie4Options, Sie4Result, SieMonthlyStatement } from '../src/index.js'

const bytes = new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures', 'ovningsbolaget-fiktiv-ab.se')))
const text = iconv.decode(Buffer.from(bytes), 'cp437')
const options: Sie4Options = { accountRef: 'demo:company', accountMappings: { '2093': { conditionalContribution: true } } }
const result = parseSie4(bytes, options)

const year = (r: Sie4Result, y: number) => r.company.fiscalYears.find((f) => f.year === y)!
const month = (r: Sie4Result, y: number, m: string) => year(r, y).months.find((s) => s.month === m)!
const sectionTotal = (s: SieMonthlyStatement, id: string) =>
  [...s.balanceSheet.sections, ...s.profitAndLoss.sections].find((x) => x.id === id)!.total

describe('SIE4 tokenizer', () => {
  it('handles quotes, escapes and object lists', () => {
    expect(tokenizeSieLine('#TRANS 5010 {1 "100" 6 "P 1"} 2000.00 20250301 "Hyra \\"kontor\\""', 1))
      .toEqual(['#TRANS', '5010', ['1', '100', '6', 'P 1'], '2000.00', '20250301', 'Hyra "kontor"'])
    expect(tokenizeSieLine('#TRANS 1930 {} -95.00 "" ""', 1)).toEqual(['#TRANS', '1930', [], '-95.00', '', ''])
    expect(() => tokenizeSieLine('#FNAMN "open', 3)).toThrow(ImportParseError)
  })
})

describe('SIE4 decoding and metadata', () => {
  it('decodes PC8 (CP437) bytes', () => {
    expect(bytes.some((b) => b === 0x99)).toBe(true) // CP437 Ö
    expect(result.company.metadata).toMatchObject({
      encoding: 'cp437', format: 'PC8', flag: '0', sieType: '4', companyName: 'Övningsbolaget Fiktiv AB',
      orgNumber: '000000-0000', chartType: 'BAS2024', currency: 'SEK', generated: { date: '2026-02-15' },
      program: { name: 'Watchfloor fixture generator', version: '1.0' },
    })
    expect(result.company.accounts.find((a) => a.code === '2099')).toMatchObject({ name: 'Årets resultat', type: 'S' })
    expect(result.company.accounts.find((a) => a.code === '1930')!.sruCodes).toEqual(['7281'])
    expect(result.company.fiscalPeriods).toEqual([
      { year: 0, startDate: '2025-01-01', endDate: '2025-12-31' },
      { year: -1, startDate: '2024-11-01', endDate: '2024-12-31' },
    ])
  })

  it('accepts a UTF-8 export that still declares #FORMAT PC8', () => {
    const utf8 = parseSie4(new TextEncoder().encode(text), options)
    expect(utf8.company.metadata.encoding).toBe('utf-8')
    expect(utf8.company.metadata.companyName).toBe('Övningsbolaget Fiktiv AB')
    expect(utf8.warnings.map((w) => w.code)).toContain('utf8-content')
    expect(utf8.company.contentFingerprint).toBe(result.company.contentFingerprint)
  })

  it('parses without warnings and with balanced vouchers', () => {
    expect(result.warnings).toEqual([])
    expect(result.company.vouchers).toHaveLength(68)
  })
})

describe('SIE4 #RTRANS / #BTRANS', () => {
  it('counts a corrected line exactly once', () => {
    const voucher = result.company.vouchers.find((v) => v.description === 'Bankavgift (rättad)')!
    expect(voucher.transactions.map((t) => [t.kind, t.status, t.account])).toEqual([
      ['BTRANS', 'removed', '6590'], ['RTRANS', 'active', '6570'], ['TRANS', 'compatibility-copy', '6570'], ['TRANS', 'active', '1930'],
    ])
    const march = month(result, 0, '2025-03')
    const fees = march.profitAndLoss.sections.find((s) => s.id === 'otherExternal')!.accounts
    expect(fees.find((a) => a.account === '6570')!.amount).toBe('-95')
    expect(fees.find((a) => a.account === '6590')).toBeUndefined()
  })
})

describe('SIE4 monthly statements', () => {
  it('produces one statement per month across both fiscal years (14 months)', () => {
    expect(year(result, -1).months.map((m) => m.month)).toEqual(['2024-11', '2024-12'])
    expect(year(result, 0).months).toHaveLength(12)
    expect(year(result, 0).basis).toBe('vouchers')
  })

  it('every balance sheet balances and every bridge closes', () => {
    for (const fy of result.company.fiscalYears) {
      for (const m of fy.months) {
        expect(m.balanceSheet.difference, m.month).toBe('0')
        expect(m.equityBridge.difference, m.month).toBe('0')
        expect(new Money(m.balanceSheet.assets).eq(new Money(m.balanceSheet.liabilities).plus(m.balanceSheet.equity))).toBe(true)
      }
    }
  })

  it('groups accounts into BAS sections', () => {
    const dec = month(result, 0, '2025-12')
    expect(sectionTotal(dec, 'fixedAssets')).toBe('15200')
    expect(sectionTotal(dec, 'cashAndBank')).toBe('25990.34')
    expect(sectionTotal(dec, 'shareCapital')).toBe('25000')
    expect(sectionTotal(dec, 'retainedEarnings')).toBe('-1110')
    expect(sectionTotal(dec, 'shareholderContributions')).toBe('50000')
    expect(sectionTotal(dec, 'revenue')).toBe('0')
    expect(sectionTotal(month(result, 0, '2025-11'), 'revenue')).toBe('5000')
    expect(sectionTotal(dec, 'financial')).toBe('12.34')
    expect(dec.balanceSheet.sections.find((s) => s.id === 'shareholderContributions')!.accounts)
      .toEqual([{ account: '2093', name: 'Erhållna aktieägartillskott', amount: '50000', conditionalContribution: true }])
    expect(dec.equityBridge.conditionalContributions).toBe('50000')
    const june = month(result, 0, '2025-06')
    expect(sectionTotal(june, 'personnel')).toBe('-13142')
  })

  it('includes the current-year result in equity exactly once, before and after the closing entry', () => {
    const nov = month(result, 0, '2025-11')
    const dec = month(result, 0, '2025-12')
    // November: nothing transferred yet; the result sits in equity as one unposted line.
    const novResult = nov.balanceSheet.sections.find((s) => s.id === 'currentYearResult')!
    expect(novResult.accounts).toEqual([{ account: null, name: 'Result not yet transferred', amount: nov.profitAndLoss.yearToDateResult }])
    // December: 8999/2099 posted. The P&L excludes the transfer and 2099 carries the result once.
    expect(dec.profitAndLoss.yearToDateResult).toBe('-29789.66')
    expect(dec.balanceSheet.unpostedResult).toBe('0')
    const decResult = dec.balanceSheet.sections.find((s) => s.id === 'currentYearResult')!
    expect(decResult.total).toBe('-29789.66')
    expect(decResult.accounts).toHaveLength(1)
    expect(sectionTotal(dec, 'priorYearResult')).toBe('0')
    expect(dec.profitAndLoss.sections.flatMap((s) => s.accounts).some((a) => a.account === '8999')).toBe(false)
    // Before the AGM moves last year's loss to 2091, 2099 shows it as undisposed prior-year result.
    const april = month(result, 0, '2025-04')
    expect(sectionTotal(april, 'priorYearResult')).toBe('-1110')
    expect(sectionTotal(april, 'retainedEarnings')).toBe('0')
    expect(sectionTotal(month(result, 0, '2025-05'), 'priorYearResult')).toBe('0')
  })

  it('equity bridge: opening + contributions + result − dividends = closing', () => {
    const first = month(result, -1, '2024-12')
    expect(first.equityBridge).toMatchObject({
      openingEquity: '0', shareIssues: '25000', contributions: '0', result: '-1110', dividends: '0', closingEquity: '23890', difference: '0',
    })
    const dec = month(result, 0, '2025-12')
    expect(dec.equityBridge).toMatchObject({
      openingEquity: '23890', contributions: '50000', shareIssues: '0', result: '-29789.66', dividends: '0',
      contributionRepayments: '0', otherEquityChanges: '0', closingEquity: '44100.34', difference: '0',
    })
    expect(dec.balanceSheet.equity).toBe('44100.34')
    const feb = month(result, 0, '2025-02')
    expect(feb.equityBridge.contributions).toBe('50000')
    expect(month(result, 0, '2025-01').equityBridge.contributions).toBe('0')
  })

  it('reports monthly P&L as the month only', () => {
    const results = year(result, 0).months.map((m) => new Money(m.profitAndLoss.result))
    const total = results.reduce((a, b) => a.plus(b), new Money(0))
    expect(total.toFixed()).toBe('-29789.66')
  })
})

describe('SIE4 reconciliation', () => {
  it('ties derived year-end balances to #UB and #RES', () => {
    for (const fy of result.company.fiscalYears) {
      expect(fy.reconciliation.closingBalances).toEqual({ status: 'matched', differences: [] })
      expect(fy.reconciliation.results).toEqual({ status: 'matched', differences: [] })
      expect(fy.coverageThrough).toBe(fy.endDate)
    }
  })

  it('reports differences against a tampered #UB', () => {
    const tampered = text.replace('#UB 0 1930 25990.34', '#UB 0 1930 25000.34')
    const r = parseSie4(tampered, options)
    expect(year(r, 0).reconciliation.closingBalances).toEqual({
      status: 'mismatch', differences: [{ account: '1930', expected: '25000.34', actual: '25990.34', difference: '990' }],
    })
    expect(year(r, 0).coverageThrough).toBeNull()
    expect(year(r, 0).months.every((m) => m.coverage === 'unverified')).toBe(true)
    expect(r.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(['reconciliation-mismatch', 'uncovered-months']))
  })

  it('warns on an unbalanced voucher', () => {
    const broken = text.replace('#TRANS 6570 {} 95.00\r\n', '#TRANS 6570 {} 96.00\r\n')
    expect(broken).not.toBe(text)
    const r = parseSie4(broken, options)
    expect(r.warnings.map((w) => w.code)).toContain('unbalanced-voucher')
    expect(r.company.fiscalYears.some((fy) => fy.months.some((m) => m.balanceSheet.difference !== '0'))).toBe(true)
  })
})

describe('SIE4 #PSALDO fallback', () => {
  const withoutVouchers = text.replace(/#VER[^\r\n]*\r\n\{\r\n[\s\S]*?\r\n\}\r\n/gu, '')
  const r = parseSie4(withoutVouchers, options)

  it('derives the same monthly statements from period balances', () => {
    expect(withoutVouchers).not.toContain('#VER')
    expect(year(r, 0).basis).toBe('period-balances')
    for (const y of [0, -1]) {
      for (const m of year(result, y).months) {
        const fallback = month(r, y, m.month)
        expect(fallback.balanceSheet, m.month).toEqual(m.balanceSheet)
        expect(fallback.profitAndLoss, m.month).toEqual(m.profitAndLoss)
        expect(fallback.equityBridge.closingEquity).toBe(m.equityBridge.closingEquity)
        expect(fallback.equityBridge.difference).toBe('0')
      }
    }
    expect(month(r, 0, '2025-12').equityBridge.contributions).toBe('50000')
    expect(year(r, 0).reconciliation.closingBalances.status).toBe('matched')
  })

  it('falls back to #UB/#RES as a year-end anchor without vouchers or period balances', () => {
    const anchorOnly = withoutVouchers.replace(/#PSALDO[^\r\n]*\r\n/gu, '')
    const a = parseSie4(anchorOnly, options)
    const fy = year(a, 0)
    expect(fy.basis).toBe('closing-balances')
    expect(fy.months).toHaveLength(1)
    expect(fy.months[0]).toMatchObject({ month: '2025-12', periodStart: '2025-01-01', asOfDate: '2025-12-31' })
    expect(fy.months[0]!.balanceSheet.equity).toBe('44100.34')
    expect(fy.months[0]!.balanceSheet.difference).toBe('0')
    expect(fy.months[0]!.profitAndLoss.yearToDateResult).toBe('-29789.66')
  })
})

describe('SIE4 candidates and fingerprints', () => {
  it('emits one book-equity observation per covered month', () => {
    expect(result.candidates).toHaveLength(14)
    expect(result.candidates[0]).toMatchObject({ kind: 'observation', accountRef: 'demo:company', scope: 'account_total', effectiveDate: '2024-11-30', unit: 'SEK' })
    expect(result.candidates.at(-1)).toMatchObject({ effectiveDate: '2025-12-31', amount: '44100.34' })
  })

  it('re-import yields identical fingerprints; a new #GEN date does not change content', () => {
    const again = parseSie4(bytes, options)
    expect(again.candidates).toEqual(result.candidates)
    const regenerated = parseSie4(text.replace('#GEN 20260215', '#GEN 20260301'), options)
    expect(regenerated.company.contentFingerprint).toBe(result.company.contentFingerprint)
    expect(regenerated.candidates.map((c) => c.sourceFingerprint)).toEqual(result.candidates.map((c) => c.sourceFingerprint))
    const edited = parseSie4(text.replace('#TRANS 8310 {} -12.34', '#TRANS 8310 {} -12.35'), options)
    expect(edited.company.contentFingerprint).not.toBe(result.company.contentFingerprint)
  })

  it('honours explicit coverage for an open year', () => {
    const open = parseSie4(text.replace('#GEN 20260215', '#GEN 20251115'), options)
    expect(year(open, 0).coverageThrough).toBeNull()
    const confirmed = parseSie4(text.replace('#GEN 20260215', '#GEN 20251115'), { ...options, coverageThrough: { 0: '2025-10-15' } })
    expect(year(confirmed, 0).months.map((m) => m.coverage).slice(8, 11)).toEqual(['covered', 'partial', 'unverified'])
  })
})

describe('SIE4 equity classification', () => {
  it('classifies a dividend paid via 2898 and explicit equity events', () => {
    const dividend = '#VER B 1 20250601 "Utdelning" 20250601\r\n{\r\n   #TRANS 2091 {} 1000.00\r\n   #TRANS 2898 {} -1000.00\r\n}\r\n'
    const repayment = '#VER B 2 20250602 "Återbetalning" 20250602\r\n{\r\n   #TRANS 2093 {} 2000.00\r\n   #TRANS 1930 {} -2000.00\r\n}\r\n'
    const r = parseSie4(text + dividend + repayment, options)
    const dec = month(r, 0, '2025-12')
    expect(dec.equityBridge).toMatchObject({ dividends: '1000', contributionRepayments: '2000', closingEquity: '41100.34', difference: '0' })
    const overridden = parseSie4(text + dividend, { ...options, equityEvents: [{ series: 'B', number: '1', kind: 'other' }] })
    expect(month(overridden, 0, '2025-12').equityBridge).toMatchObject({ dividends: '0', otherEquityChanges: '-1000', difference: '0' })
  })

  it('rejects malformed structure', () => {
    expect(() => parseSie4('#VER A 1 20250101 "x"\r\n#TRANS 1930 {} 1.00\r\n')).toThrow(ImportParseError)
    expect(() => parseSie4('#RAR 0 20250101 20251231\r\n#IB 0 19x0 1.00\r\n')).toThrow(/Invalid account/u)
    expect(() => parseSie4('#VER A 1 20250101 "x"\r\n{\r\n#TRANS 1930 {} 1.00\r\n')).toThrow(/Unterminated/u)
  })
})
