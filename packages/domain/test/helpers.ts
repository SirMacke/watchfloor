// Synthetic fixtures only. Nothing here describes a real person, account or balance.
import type { Account, FxRate, Movement, Observation, PriceQuote } from '../src/index'

export const RECORDED = '2025-01-01T00:00:00Z'

let counter = 0
const nextId = (prefix: string) => `${prefix}-${String(++counter).padStart(4, '0')}`

export function account(id: string, type: Account['type'], extra: Partial<Account> = {}): Account {
  return {
    id, holderId: 'person-demo', type, liquidityTier: type === 'cash' ? 1 : 2,
    lifecycle: [{ effectiveDate: '2020-01-01', kind: 'opened' }], ...extra,
  }
}

type ObsExtra = Partial<Omit<Observation, 'scope' | 'status' | 'amount' | 'quantity'>> & Record<string, unknown>

export function total(accountId: string, effectiveDate: string, amount: string, unit = 'SEK', extra: ObsExtra = {}): Observation {
  return { id: nextId('obs'), scope: 'account', accountId, effectiveDate, recordedAt: RECORDED, sourceKind: 'import', unit, status: 'value', amount, ...extra } as Observation
}

export function pocketObs(accountId: string, pocketId: string, effectiveDate: string, amount: string, unit: string, extra: ObsExtra = {}): Observation {
  return { id: nextId('obs'), scope: 'pocket', accountId, pocketId, effectiveDate, recordedAt: RECORDED, sourceKind: 'import', unit, status: 'value', amount, ...extra } as Observation
}

export function position(accountId: string, instrumentId: string, effectiveDate: string, quantity: string, extra: ObsExtra = {}): Observation {
  return { id: nextId('obs'), scope: 'position', accountId, instrumentId, effectiveDate, recordedAt: RECORDED, sourceKind: 'import', unit: 'share', status: 'value', quantity, ...extra } as Observation
}

export function zero(accountId: string, effectiveDate: string, extra: ObsExtra = {}): Observation {
  return { id: nextId('obs'), scope: 'account', accountId, effectiveDate, recordedAt: RECORDED, sourceKind: 'import', unit: 'SEK', status: 'zero', ...extra } as Observation
}

export function price(instrumentId: string, effectiveDate: string, value: string, currency = 'SEK', extra: Partial<PriceQuote> = {}): PriceQuote {
  return { id: nextId('px'), instrumentId, effectiveDate, recordedAt: RECORDED, unit: 'share', currency, price: value, provider: 'demo', ...extra }
}

export function fx(currency: string, effectiveDate: string, rate: string, extra: Partial<FxRate> = {}): FxRate {
  return { id: nextId('fx'), fromCurrency: currency, toCurrency: 'SEK', effectiveDate, recordedAt: RECORDED, rate, provider: 'riksbank', ...extra }
}

export function movement(accountId: string, effectiveDate: string, amount: string, flowType: Movement['flowType'], extra: Partial<Movement> = {}): Movement {
  return { id: nextId('mv'), accountId, effectiveDate, recordedAt: RECORDED, amount, currency: 'SEK', flowType, ...extra }
}

/** Compare decimal strings numerically. */
export const num = (value: string | null | undefined) => (value === null || value === undefined ? NaN : Number(value))
