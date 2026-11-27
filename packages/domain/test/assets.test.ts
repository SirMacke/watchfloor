import { describe, expect, it } from 'vitest'
import { monthEndCutoff, valueAsset, valueMonth } from '../src/index'
import type { Asset, AssetEvent, ValuationData } from '../src/index'
import { account, movement, total } from './helpers'

const REC = '2025-01-01T00:00:00Z'
const at = (month: string) => ({ cutoff: monthEndCutoff(month), inputCutoff: '2030-01-01T00:00:00Z' })
const buy = (assetId: string, date: string, quantity: string, cost: string): AssetEvent =>
  ({ id: `buy-${assetId}-${date}`, assetId, kind: 'buy', quantity, cost, effectiveDate: date, recordedAt: REC })

const asset = (id: string, depreciation?: Asset['depreciation']): Asset => {
  const row: Asset = { id, holderId: 'person-demo', name: `Demo ${id}`, currency: 'SEK', accountId: 'things' }
  if (depreciation) row.depreciation = depreciation
  return row
}

describe('physical assets (plan §5.1, research planning-domain §5)', () => {
  it('straight-line depreciation runs to the floor', () => {
    const laptop = asset('laptop', { method: 'straightLine', usefulLifeMonths: 24, floorPerUnit: '2000' })
    const events = [buy('laptop', '2025-01-31', '1', '12000')]
    expect(valueAsset(laptop, events, at('2025-01')).carryingValue).toBe('12000')
    expect(valueAsset(laptop, events, at('2026-01')).carryingValue).toBe('7000')
    expect(valueAsset(laptop, events, at('2027-07')).carryingValue).toBe('2000')
    expect(valueAsset(laptop, events, at('2026-01')).estimated).toBe(true)
  })

  it('declining-balance depreciation compounds annually and respects the floor', () => {
    const camera = asset('camera', { method: 'decliningBalance', annualRate: '0.3', floorPerUnit: '3000' })
    const events = [buy('camera', '2025-01-31', '2', '24000')]
    expect(valueAsset(camera, events, at('2026-01')).carryingValue).toBe('16800')
    expect(Number(valueAsset(camera, events, at('2025-07')).carryingValue)).toBeCloseTo(24000 * 0.7 ** 0.5, 6)
    expect(valueAsset(camera, events, at('2030-01')).carryingValue).toBe('6000')
  })

  it('comps take the median and replace depreciation from their date', () => {
    const bike = asset('bike', { method: 'straightLine', usefulLifeMonths: 60 })
    const events: AssetEvent[] = [
      buy('bike', '2025-01-31', '1', '30000'),
      { id: 'comps', assetId: 'bike', kind: 'comps', unitValues: ['22000', '18000', '25000', '20000'], effectiveDate: '2025-06-15', recordedAt: REC },
    ]
    const value = valueAsset(bike, events, at('2025-12'))
    expect(value.carryingValue).toBe('21000')
    expect(value.estimated).toBe(true)
    const manual: AssetEvent = { id: 'appraisal', assetId: 'bike', kind: 'valuation', unitValue: '19000', effectiveDate: '2025-09-01', recordedAt: REC }
    expect(valueAsset(bike, [...events, manual], at('2025-12'))).toMatchObject({ carryingValue: '19000', estimated: false })
  })

  it('applies the ownership share and realises gains on partial and full disposal', () => {
    const gpus = asset('gpus')
    const events: AssetEvent[] = [
      buy('gpus', '2025-01-31', '2', '20000'),
      buy('gpus', '2025-03-31', '1', '12000'),
      { id: 'sell-1', assetId: 'gpus', kind: 'disposal', quantity: '2', netProceeds: '23000', effectiveDate: '2025-06-10', recordedAt: REC },
    ]
    const interests = [{ id: 'oi', ownerId: 'person-demo', target: { kind: 'asset' as const, id: 'gpus' }, share: '0.5', effectiveFrom: '2025-01-01' }]
    const partial = valueAsset(gpus, events, { ...at('2025-06'), ownershipInterests: interests, policy: { ownerIds: ['person-demo'] } })
    // FIFO: both units from the first lot (basis 20000) leave.
    expect(partial).toMatchObject({ quantity: '1', carryingValue: '12000', ownedValue: '6000', realisedGain: '3000', ownedRealisedGain: '1500' })
    const full = valueAsset(gpus, [...events, { id: 'sell-2', assetId: 'gpus', kind: 'disposal', netProceeds: '9000', effectiveDate: '2025-08-01', recordedAt: REC }], at('2025-08'))
    expect(full).toMatchObject({ quantity: '0', carryingValue: '0', realisedGain: '0' })
    expect(full.disposals.map((row) => row.realisedGain)).toEqual(['3000', '-3000'])
  })

  it('a theft write-off with an insurance claim and later settlement is counted once', () => {
    const data: ValuationData = {
      accounts: [account('things', 'physical', { liquidityTier: 5 }), account('bank', 'cash')],
      assets: [asset('bike')],
      assetEvents: [
        buy('bike', '2025-01-31', '1', '10000'),
        { id: 'stolen', assetId: 'bike', kind: 'writeOff', effectiveDate: '2025-03-10', recordedAt: REC },
        { id: 'claim', assetId: 'bike', kind: 'insuranceClaim', amount: '8000', effectiveDate: '2025-03-12', recordedAt: REC },
        { id: 'payout', assetId: 'bike', kind: 'settlement', claimId: 'claim', amount: '7500', final: true, movementId: 'mv-payout', effectiveDate: '2025-05-20', recordedAt: REC },
      ],
      observations: [total('bank', '2025-03-31', '1000'), total('bank', '2025-05-31', '8500')],
      movements: [movement('bank', '2025-05-20', '7500', 'investmentReallocation', { id: 'mv-payout', counterpartyAccountId: 'things' })],
    }
    const close = (m: string) => valueMonth({ month: m, inputCutoff: '2030-01-01T00:00:00Z', data })
    const march = close('2025-03')
    expect(march.totals.byClass.physical).toBe('8000')
    expect(march.totals.netWorth).toBe('9000')
    const may = close('2025-05')
    expect(may.totals.byClass.physical).toBe('0')
    expect(may.totals.netWorth).toBe('8500')
    const stolen = valueAsset(data.assets![0]!, data.assetEvents!, at('2025-05'))
    expect(stolen).toMatchObject({ writeOffBasis: '10000', settledInsurance: '7500', insuranceReceivable: '0' })
  })
})
