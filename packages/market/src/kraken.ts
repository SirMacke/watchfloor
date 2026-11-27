import { MarketDataError, toDecimal } from './decimal.js'
import type { PriceQuote } from './types.js'

/** Kraken legacy asset codes in archive file names. */
const ASSET_ALIASES: Record<string, string> = { XBT: 'BTC', XXBT: 'BTC', XDG: 'DOGE', XXDG: 'DOGE', XETH: 'ETH', XLTC: 'LTC', XXRP: 'XRP', XXLM: 'XLM', XETC: 'ETC', XZEC: 'ZEC', XXMR: 'XMR', XREP: 'REP', XMLN: 'MLN' }
const QUOTES = ['ZEUR', 'ZUSD', 'ZGBP', 'ZCAD', 'ZJPY', 'ZCHF', 'ZAUD', 'EUR', 'USD', 'GBP', 'CAD', 'JPY', 'CHF', 'AUD', 'USDT', 'USDC', 'XBT', 'ETH', 'DAI']

export function normalizeKrakenAsset(code: string): string {
  const upper = code.toUpperCase()
  if (ASSET_ALIASES[upper]) return ASSET_ALIASES[upper]
  if (/^Z(EUR|USD|GBP|CAD|JPY|CHF|AUD)$/u.test(upper)) return upper.slice(1)
  return upper
}

/** Splits `XBTEUR`, `XXBTZEUR` or `ETHUSDT` into base and quote. */
export function splitKrakenPair(pair: string): { base: string; quote: string } {
  const upper = pair.toUpperCase()
  for (const quote of QUOTES) {
    if (upper.endsWith(quote) && upper.length > quote.length) {
      return { base: normalizeKrakenAsset(upper.slice(0, -quote.length)), quote: normalizeKrakenAsset(quote) }
    }
  }
  throw new MarketDataError(`Cannot split Kraken pair ${pair}`)
}

/** `XBTEUR_1440.csv` → pair and interval in minutes. */
export function parseKrakenFileName(name: string): { pair: string; intervalMinutes: number } | undefined {
  const match = /([A-Z0-9]+)_(\d+)\.csv$/iu.exec(name.split(/[\\/]/u).pop() ?? '')
  return match ? { pair: match[1]!.toUpperCase(), intervalMinutes: Number(match[2]) } : undefined
}

export interface KrakenCandle {
  /** Candle open time, Unix seconds (UTC). */
  time: number
  open: string
  high: string
  low: string
  close: string
  volume: string
  trades?: number
}

export interface KrakenOhlcResult {
  base: string
  quote: string
  intervalMinutes?: number
  candles: KrakenCandle[]
  /** Close of the last candle of each UTC day. */
  dailyCloses: PriceQuote[]
  warnings: { line: number; message: string }[]
}

const MAX_BYTES = 256 * 1024 * 1024

/**
 * Kraken downloadable OHLCVT archive (one CSV per pair and interval, no header):
 * `time,open,high,low,close,volume,trades` with `time` in Unix seconds. Any interval works; the daily
 * close is the close of the last candle that opens on that UTC day.
 */
export function parseKrakenOhlcCsv(text: string, options: { pair?: string; fileName?: string } = {}): KrakenOhlcResult {
  if (text.length > MAX_BYTES) throw new MarketDataError('Archive file exceeds the size limit')
  const fromName = options.fileName ? parseKrakenFileName(options.fileName) : undefined
  const pair = options.pair ?? fromName?.pair
  if (!pair) throw new MarketDataError('Pass a pair or the archive file name')
  const { base, quote } = splitKrakenPair(pair)
  const candles: KrakenCandle[] = []
  const warnings: KrakenOhlcResult['warnings'] = []
  const lines = text.replace(/^﻿/u, '').split(/\r?\n/u)
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()
    if (!line) continue
    const cells = line.split(',')
    if (index === 0 && !/^\d/u.test(cells[0] ?? '')) continue // tolerate a header row
    try {
      if (cells.length < 6) throw new MarketDataError('Expected at least 6 columns')
      const time = Number(cells[0])
      if (!Number.isSafeInteger(time) || time < 0) throw new MarketDataError('Invalid timestamp')
      const [open, high, low, close, volume] = cells.slice(1, 6).map((c) => toDecimal(c))
      const trades = cells[6] !== undefined && cells[6] !== '' ? Number(cells[6]) : undefined
      const previous = candles[candles.length - 1]
      if (previous && time <= previous.time) throw new MarketDataError('Timestamps are not increasing')
      candles.push({ time, open: open!, high: high!, low: low!, close: close!, volume: volume!, ...(trades !== undefined ? { trades } : {}) })
    } catch (error) {
      warnings.push({ line: index + 1, message: (error as Error).message })
    }
  }
  const byDay = new Map<string, KrakenCandle>()
  for (const candle of candles) byDay.set(new Date(candle.time * 1000).toISOString().slice(0, 10), candle)
  const dailyCloses: PriceQuote[] = [...byDay].map(([date, candle]) => ({
    date, base, quote, price: candle.close, provider: 'kraken', source: 'ohlc-archive',
  }))
  return { base, quote, ...(fromName ? { intervalMinutes: fromName.intervalMinutes } : {}), candles, dailyCloses, warnings }
}
