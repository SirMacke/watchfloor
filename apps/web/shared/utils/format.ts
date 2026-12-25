/** Display formatting shared by server and client. Output is locale-stable so SSR and hydration agree. */
export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December']

/** The instance's settings, as `/api/meta` returns them. The defaults match the server's (`closePolicy`). */
export interface InstanceSettings { currency: string; timezone: string }
const instance: InstanceSettings = { currency: 'SEK', timezone: 'Europe/Stockholm' }
/** Code of the base currency every converted amount is in, e.g. "SEK". */
export const instanceCurrency = () => instance.currency
/** The timezone every time is shown in, e.g. "Europe/Stockholm". */
export const instanceTimezone = () => instance.timezone

const whole = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 0 })
const twoDecimals = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const rate = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 3 })
const coin = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 4 })
const unit = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 8 })

type Numeric = number | string
/**
 * One number style everywhere: a space between thousands, a point before decimals ("1 234.50"), a true
 * minus sign, and never a signed zero ("−0").
 */
const plain = (formatter: Intl.NumberFormat) => (value: Numeric) =>
  formatter.format(Number(value)).replace(',', '.').replace(/^[−-](?=0(?:\.0+)?$)/, '')
export const fmt = plain(whole)
export const money = (value: Numeric, currency = instance.currency) => fmt(value) + ' ' + currency
export const signed = (value: Numeric) => (Number(value) > 0 ? '+' : '') + fmt(value)
export const decimal = plain(twoDecimals)
export const fxRate = plain(rate)
export const coins = plain(coin)
export const units = plain(unit)
export const percent = (value: number, digits = 0, showSign = false) =>
  (value < 0 ? '−' : showSign ? '+' : '') + (Math.abs(value) * 100).toFixed(digits) + '%'
/** Axis label: 0, 250k, 1.5M. */
export const compact = (value: number) =>
  Math.abs(value) >= 1e6 ? value / 1e6 + 'M' : Math.abs(value) >= 1e3 ? value / 1e3 + 'k' : fmt(value)

export interface MonthRef { year: number; month: number }
export const monthKey = ({ year, month }: MonthRef) => year + '-' + String(month).padStart(2, '0')
export const monthName = ({ year, month }: MonthRef, long = false) => (long ? MONTH : MON)[month - 1] + ' ' + year
export const monthShort = ({ month }: MonthRef) => MON[month - 1]!

const stamps = (timeZone: string) => ({
  date: new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }),
  time: new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }),
})
let stamp = stamps(instance.timezone)
/**
 * Applies the instance's base currency and timezone to every label and time below. The app calls it once, before
 * the first render on the server and in the browser (app/plugins/instance.ts), so both print the same text.
 */
export function setInstance({ currency, timezone }: Partial<InstanceSettings>) {
  if (currency) instance.currency = currency
  if (timezone && timezone !== instance.timezone) {
    stamp = stamps(timezone)
    instance.timezone = timezone
  }
}
const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' })
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** "27 Nov 2026 · 14:32 CET" */
export function snapshot(iso: string) {
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) ? stamp.date.format(date) + ' · ' + stamp.time.format(date) : ''
}
const calendarDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
/** "27 Nov 2026". A date without a time (`YYYY-MM-DD`) is a calendar day: the same day in every timezone. */
export const snapshotDate = (iso: string) => (iso.length === 10 ? calendarDay : stamp.date).format(new Date(iso))
/** Calendar date "18 Aug 23" from `YYYY-MM-DD`. */
export const shortDate = (date: string) => dayFormat.format(new Date(date))
/** "18 Nov" from `YYYY-MM-DD`. */
export const dayOfMonth = (date: string) => dayMonth.format(new Date(date))
