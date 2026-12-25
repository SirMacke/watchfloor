import { describe, expect, it } from 'vitest'
import { niceScale } from '../app/utils/plot'
import { age } from '../server/services/clock'
import { coins, compact, decimal, fmt, fxRate, instanceCurrency, money, setInstance, signed, snapshot, snapshotDate, units } from '../shared/utils/format'

// One number style everywhere (audit U13): a space between thousands, a point before decimals, no signed zero.
const plain = (text: string) => text.replace(/ /g, ' ')

describe('number formatting', () => {
  it('groups thousands with a space and never prints a signed zero', () => {
    expect(plain(fmt(1234567))).toBe('1 234 567')
    expect(fmt(-0)).toBe('0')
    expect(fmt('-0.4')).toBe('0')
    expect(plain(money(-0))).toBe('0 SEK')
    expect(plain(fmt(-1200))).toBe('−1 200')
    expect(plain(signed(1200))).toBe('+1 200')
    expect(signed(0)).toBe('0')
  })

  it('uses a decimal point in prices, rates and quantities', () => {
    expect(plain(decimal(2600))).toBe('2 600.00')
    expect(decimal(-0.001)).toBe('0.00')
    expect(fxRate(10.964)).toBe('10.964')
    expect(plain(coins(1234.56789))).toBe('1 234.5679')
    expect(units('0.76825279')).toBe('0.76825279')
  })

  it('labels axes in k and M', () => {
    expect([0, 200_000, 1_500_000].map(compact)).toEqual(['0', '200k', '1.5M'])
  })
})

describe('instance settings', () => {
  const late = '2026-12-25T23:30:00Z'

  it('labels amounts SEK and stamps Stockholm time until told otherwise', () => {
    expect(instanceCurrency()).toBe('SEK')
    expect(plain(money(1234.5))).toBe('1 235 SEK')
    expect(snapshot(late)).toBe('26 Dec 2026 · 00:30 CET')
    expect(snapshotDate(late)).toBe('26 Dec 2026')
    expect(snapshotDate('2027-01-05')).toBe('5 Jan 2027')
  })

  it('follows the base currency and timezone of the instance', () => {
    setInstance({ currency: 'EUR', timezone: 'America/New_York' })
    try {
      expect(instanceCurrency()).toBe('EUR')
      expect(plain(money(1234.5))).toBe('1 235 EUR')
      expect(plain(money(1234.5, 'USD'))).toBe('1 235 USD')
      expect(snapshot(late)).toMatch(/^25 Dec 2026 · 18:30 (GMT-5|EST)$/)
      expect(snapshotDate(late)).toBe('25 Dec 2026')
      // A date without a time is a calendar day, not midnight UTC seen from New York.
      expect(snapshotDate('2027-01-05')).toBe('5 Jan 2027')
    } finally {
      setInstance({ currency: 'SEK', timezone: 'Europe/Stockholm' })
    }
    expect(plain(money(-0))).toBe('0 SEK')
    expect(snapshot(late)).toBe('26 Dec 2026 · 00:30 CET')
  })
})

describe('value axis', () => {
  it('picks round steps that cover the peak', () => {
    expect(niceScale(930_000).marks).toEqual([0, 200_000, 400_000, 600_000, 800_000, 1_000_000])
    expect(niceScale(5_600_000).marks).toEqual([0, 2_000_000, 4_000_000, 6_000_000])
    expect(niceScale(87_000, 4).marks).toEqual([0, 25_000, 50_000, 75_000, 100_000])
    const tiny = niceScale(1)
    expect(tiny.ceiling).toBeGreaterThanOrEqual(1)
    expect(tiny.marks.length).toBeGreaterThan(1)
  })
})

describe('ages', () => {
  it('rolls over from days to months and years', () => {
    const at = new Date('2026-11-27T12:00:00Z')
    const back = (days: number) => new Date(at.getTime() - days * 86_400_000)
    expect(age(back(1), at)).toBe('1 d')
    expect(age(back(59), at)).toBe('59 d')
    expect(age(back(200), at)).toBe('7 mo')
    expect(age(back(2706), at)).toBe('7 y')
  })
})
