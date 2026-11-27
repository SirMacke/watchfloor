import { describe, expect, it } from 'vitest'
import { ImportParseError, decodeImport, parseDate, parseDecimal, stableFingerprint } from '../src/index.js'

describe('parseDecimal', () => {
  it.each([
    ['1 234,56', '1234.56'],
    ['-1 234,56', '-1234.56'],
    ['1.234,56', '1234.56'],
    ['1 234 567,8', '1234567.8'],
    ['−1 234,56', '-1234.56'],
    ['+12,5', '12.5'],
    ['0,01', '0.01'],
    ['1234.56', '1234.56'],
    ['-0.10', '-0.1'],
    ['100', '100'],
  ])('auto-detects %j', (input, expected) => {
    expect(parseDecimal(input)).toBe(expected)
  })

  it('reads dot thousands only in swedish mode', () => {
    expect(parseDecimal('1.234', 'swedish')).toBe('1234')
    expect(parseDecimal('1.234', 'decimal-dot')).toBe('1.234')
  })

  it('keeps exact precision', () => {
    expect(parseDecimal('12345678901234567890,123456789')).toBe('12345678901234567890.123456789')
  })

  it.each(['', '1,234.56', '12 34,5', '1 2345,6', '1.23.4', 'abc', '1,2,3', '--5', '1e5', '12,', '1.234,5.6'])(
    'rejects %j', (input) => {
      expect(() => parseDecimal(input)).toThrow(ImportParseError)
    },
  )

  it('rejects absurdly long numbers', () => {
    expect(() => parseDecimal('9'.repeat(60))).toThrow(ImportParseError)
  })
})

describe('parseDate', () => {
  it('parses supported formats to ISO', () => {
    expect(parseDate('2025-03-31')).toBe('2025-03-31')
    expect(parseDate('31.03.2025', 'DD.MM.YYYY')).toBe('2025-03-31')
    expect(parseDate('31/03/2025', 'DD/MM/YYYY')).toBe('2025-03-31')
    expect(parseDate('20250331', 'YYYYMMDD')).toBe('2025-03-31')
  })

  it('handles leap years', () => {
    expect(parseDate('2024-02-29')).toBe('2024-02-29')
    expect(parseDate('29.02.2000', 'DD.MM.YYYY')).toBe('2000-02-29')
    expect(() => parseDate('2025-02-29')).toThrow(ImportParseError)
    expect(() => parseDate('29.02.1900', 'DD.MM.YYYY')).toThrow(ImportParseError)
  })

  it.each(['2025-13-01', '2025-04-31', '2025-00-10', '2025-3-1', '1.3.2025', '31.03.25'])('rejects %j', (input) => {
    const format = input.includes('.') ? 'DD.MM.YYYY' : 'YYYY-MM-DD'
    expect(() => parseDate(input, format)).toThrow(ImportParseError)
  })
})

describe('stableFingerprint', () => {
  it('is stable across whitespace and Unicode normalisation', () => {
    const a = stableFingerprint(['movement', 'acct', '2025-01-01', '-45', 'SEK', 'Kafé  Exempel'])
    const b = stableFingerprint(['movement', 'acct', '2025-01-01', '-45', 'SEK', ' Kafé Exempel'])
    expect(a).toBe(b)
    expect(a).toMatch(/^[0-9a-f]{64}$/u)
  })

  it('separates ordinals and null from empty', () => {
    const fields = ['movement', 'acct', '2025-01-01', '-45']
    expect(stableFingerprint(fields, 0)).not.toBe(stableFingerprint(fields, 1))
    expect(stableFingerprint(['x', null])).not.toBe(stableFingerprint(['x', '']))
  })
})

describe('decodeImport', () => {
  it('enforces the size limit', () => {
    expect(() => decodeImport(new Uint8Array(10), 'utf-8', 5)).toThrow(/limit/u)
  })

  it('rejects invalid UTF-8 and NUL bytes', () => {
    expect(() => decodeImport(new Uint8Array([0x61, 0xe5, 0x62]), 'utf-8')).toThrow(ImportParseError)
    expect(() => decodeImport(new Uint8Array([0x61, 0x00]), 'latin1')).toThrow(/NUL/u)
  })

  it('strips a BOM', () => {
    expect(decodeImport(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]), 'utf-8')).toBe('a')
  })
})
