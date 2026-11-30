/**
 * Instrument prices by hand (D-0034): `GET /api/instruments` lists the instruments a position names, with the newest
 * price on record and its source; `POST /api/instruments/:id/prices` stores a price entered by hand (provider
 * `manual`), for a fund or a product that no provider prices. The valuation takes the newest price on or before a
 * month end, whatever its source.
 */
import { heldInstruments, insertManualPrice, instrumentById, latestPrices } from '@watchfloor/db'
import type { InstrumentsResponse, ManualPriceResult } from '../../shared/types/imports'
import { audit, localDate, type WriteHandler } from './context'
import { notFound, WriteError } from './errors'
import * as v from './validate'

export const instrumentsHandler: WriteHandler<InstrumentsResponse> = async (ctx) => {
  const held = await heldInstruments(ctx.db)
  const prices = await latestPrices(ctx.db, held.map(i => i.id))
  return {
    instruments: held.sort((a, b) => a.name.localeCompare(b.name)).map(i => {
      const p = prices.get(i.id)
      return { id: i.id, name: i.name, symbol: i.symbol, kind: i.kind, currency: i.quoteUnit, heldFrom: i.from, heldTo: i.to, held: i.stillHeld,
        price: p ? { date: p.date, amount: trimZeros(p.amount), currency: p.unit, provider: p.provider } : null }
    }),
  }
}

/** `118.5000000000` → `118.5` (the column keeps ten decimals). */
const trimZeros = (value: string) => value.includes('.') ? value.replace(/\.?0+$/, '') : value

export const manualPriceHandler: WriteHandler<ManualPriceResult> = async (ctx) => {
  const body = v.object(ctx.body, ['date', 'price', 'currency'])
  const instrument = await instrumentById(ctx.db, ctx.params.id!)
  if (!instrument) throw notFound('Instrument')
  const date = v.date(body, 'date')
  if (date > localDate(ctx.now())) throw new WriteError(400, 'future', 'A price cannot be dated after today', 'date')
  const amount = v.decimal(body, 'price', { positive: true })
  const currency = body.currency === undefined ? instrument.quoteUnit : v.currency(body, 'currency')
  if (currency !== instrument.quoteUnit) {
    throw new WriteError(400, 'currency', `${instrument.name} is quoted in ${instrument.quoteUnit}`, 'currency')
  }
  const stored = await insertManualPrice(ctx.db, { instrumentId: instrument.id, effectiveDate: date, unit: currency, amount })
  if (stored.inserted) await audit(ctx, 'price.manual', instrument.id)
  return { instrumentId: instrument.id, date, price: amount, currency, ...stored }
}
