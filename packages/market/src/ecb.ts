import { MarketDataError, divide, parseJsonExact, toDecimal } from './decimal.js'
import { PoliteHttp } from './http.js'
import type { HttpOptions } from './http.js'
import type { FxProvider, FxProviderId, FxQuote, FxRequest } from './types.js'

export const FRANKFURTER_BASE_URL = 'https://api.frankfurter.dev/v1'
export const ECB_BASE_URL = 'https://data-api.ecb.europa.eu/service'

/** EUR-based reference rates by date: currency → units per 1 EUR. */
export type EurRates = Map<string, Map<string, string>>

/**
 * `<CUR> → target` from EUR-based reference rates. EUR itself is direct (target per EUR); the target's
 * own currency is skipped; anything else is a cross via EUR, rounded to 10 decimals.
 */
export function crossFromEur(rates: EurRates, currencies: readonly string[], target: string, provider: FxProviderId): FxQuote[] {
  const result: FxQuote[] = []
  for (const date of [...rates.keys()].sort()) {
    const day = rates.get(date)!
    const targetPerEur = target === 'EUR' ? '1' : day.get(target)
    if (!targetPerEur) continue
    for (const currency of currencies) {
      if (currency === target) continue
      if (currency === 'EUR') {
        result.push({ date, fromCurrency: 'EUR', toCurrency: target, rate: targetPerEur, provider, direction: 'direct' })
        continue
      }
      const currencyPerEur = day.get(currency)
      if (!currencyPerEur) continue
      result.push({
        date, fromCurrency: currency, toCurrency: target, rate: target === 'EUR' ? divide('1', currencyPerEur) : divide(targetPerEur, currencyPerEur),
        provider, direction: target === 'EUR' ? 'inverted' : 'cross', ...(target === 'EUR' ? {} : { via: 'EUR' }),
      })
    }
  }
  return result
}

function symbols(request: FxRequest): string[] {
  for (const c of [...request.currencies, request.target]) {
    if (!/^[A-Z]{3}$/u.test(c)) throw new MarketDataError(`Invalid currency: ${c}`)
  }
  return [...new Set([...request.currencies, request.target])].filter((c) => c !== 'EUR').sort()
}

/** Frankfurter (ECB reference rates, no key, self-hostable). The range may start at the previous fixing day. */
export class FrankfurterClient implements FxProvider {
  readonly id = 'frankfurter' as const
  readonly http: PoliteHttp
  private readonly baseUrl: string

  constructor(options: HttpOptions & { baseUrl?: string } = {}) {
    this.baseUrl = (options.baseUrl ?? FRANKFURTER_BASE_URL).replace(/\/$/u, '')
    this.http = new PoliteHttp({ ...options, minIntervalMs: options.minIntervalMs ?? 1000 })
  }

  async eurRates(currencies: readonly string[], from: string, to: string): Promise<EurRates> {
    const list = currencies.filter((c) => c !== 'EUR')
    const rates: EurRates = new Map()
    if (list.length === 0) return rates
    const { status, body } = await this.http.get(`${this.baseUrl}/${from}..${to}?base=EUR&symbols=${list.join(',')}`)
    if (status === 404 || !body.trim()) return rates
    const data = parseJsonExact(body) as { base?: string; rates?: Record<string, Record<string, string>> }
    if (data.base !== 'EUR' || typeof data.rates !== 'object' || data.rates === null) throw new MarketDataError('Unexpected Frankfurter response')
    for (const [date, values] of Object.entries(data.rates)) {
      rates.set(date, new Map(Object.entries(values).map(([c, v]) => [c, toDecimal(v)])))
    }
    return rates
  }

  async fetchRates(request: FxRequest): Promise<FxQuote[]> {
    return crossFromEur(await this.eurRates(symbols(request), request.from, request.to), request.currencies, request.target, this.id)
  }
}

/** ECB Data Portal SDMX API, `EXR` daily reference rates as CSV. */
export class EcbClient implements FxProvider {
  readonly id = 'ecb' as const
  readonly http: PoliteHttp
  private readonly baseUrl: string

  constructor(options: HttpOptions & { baseUrl?: string } = {}) {
    this.baseUrl = (options.baseUrl ?? ECB_BASE_URL).replace(/\/$/u, '')
    this.http = new PoliteHttp({ ...options, minIntervalMs: options.minIntervalMs ?? 1000 })
  }

  async eurRates(currencies: readonly string[], from: string, to: string): Promise<EurRates> {
    const list = currencies.filter((c) => c !== 'EUR')
    const rates: EurRates = new Map()
    if (list.length === 0) return rates
    const url = `${this.baseUrl}/data/EXR/D.${list.join('+')}.EUR.SP00.A?startPeriod=${from}&endPeriod=${to}&format=csvdata`
    const { status, body } = await this.http.get(url)
    if (status === 404 || !body.trim()) return rates
    const lines = body.split(/\r?\n/u).filter(Boolean)
    const header = splitCsvLine(lines[0] ?? '')
    const ci = header.indexOf('CURRENCY')
    const ti = header.indexOf('TIME_PERIOD')
    const vi = header.indexOf('OBS_VALUE')
    if (ci < 0 || ti < 0 || vi < 0) throw new MarketDataError('Unexpected ECB CSV header')
    for (const line of lines.slice(1)) {
      const cells = splitCsvLine(line)
      const value = cells[vi]
      if (!value || value === 'NaN') continue
      const date = cells[ti]!
      const day = rates.get(date) ?? new Map<string, string>()
      day.set(cells[ci]!, toDecimal(value))
      rates.set(date, day)
    }
    return rates
  }

  async fetchRates(request: FxRequest): Promise<FxQuote[]> {
    return crossFromEur(await this.eurRates(symbols(request), request.from, request.to), request.currencies, request.target, this.id)
  }
}

/** RFC 4180 line split (quoted cells, doubled quotes). */
export function splitCsvLine(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { current += '"'; i += 1 } else if (ch === '"') quoted = false
      else current += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { cells.push(current); current = '' } else current += ch
  }
  cells.push(current)
  return cells
}
