import { describe, expect, it } from 'vitest'
import { closeMonth, currentRevisions, publishCorrection, replay, sha256Hex, verifyRevision } from '../src/index'
import type { ValuationData } from '../src/index'
import { account, fx, total } from './helpers'

const data: ValuationData = {
  accounts: [account('bank', 'cash'), account('eur', 'cash')],
  observations: [
    total('bank', '2025-12-31', '1000', 'SEK', { recordedAt: '2026-01-02T08:00:00Z' }),
    total('eur', '2025-12-31', '10', 'EUR', { recordedAt: '2026-01-02T08:00:00Z' }),
    total('eur', '2026-01-31', '20', 'EUR', { recordedAt: '2026-02-02T08:00:00Z' }),
  ],
  fxRates: [fx('EUR', '2025-12-30', '11', { recordedAt: '2026-01-01T00:00:00Z' }), fx('EUR', '2026-01-30', '12', { recordedAt: '2026-01-31T00:00:00Z' })],
}

describe('sha256', () => {
  it('matches the FIPS 180-2 test vectors', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
  })
})

describe('close revisions (plan §5.3)', () => {
  it('is immutable, deterministic and replays identically', () => {
    const a = closeMonth({ month: '2025-12', inputCutoff: '2026-01-05T00:00:00Z', data })
    const b = closeMonth({ month: '2025-12', inputCutoff: '2026-01-05T00:00:00Z', data: { ...data, observations: [...data.observations!].reverse() } })
    expect(a.contentHash).toBe(b.contentHash)
    expect(a.id).toBe(b.id)
    expect(a.results.totals.netWorth).toBe('1110')
    expect(Object.isFrozen(a)).toBe(true)
    expect(Object.isFrozen(a.results.totals)).toBe(true)
    expect(() => { (a.results.totals as { netWorth: string }).netWorth = '0' }).toThrow()
    expect(verifyRevision(a)).toBe(true)
    const again = replay(a)
    expect(again.identical).toBe(true)
    expect(again.results).toEqual(a.results)
    // Inputs recorded after the input cutoff are not pinned.
    expect(a.inputs.observations!.every((row) => row.recordedAt <= '2026-01-05T00:00:00Z')).toBe(true)
    expect(a.policy.version).toBe('1')
  })

  it('a late correction supersedes every affected month while old revisions replay unchanged', () => {
    const dec = closeMonth({ month: '2025-12', inputCutoff: '2026-01-05T00:00:00Z', data })
    const jan = closeMonth({ month: '2026-01', inputCutoff: '2026-02-05T00:00:00Z', data })
    expect(jan.results.totals.netWorth).toBe(String(1000 + 20 * 12))
    // A December bank statement arrives late with a different balance; January carries it forward.
    const corrected: ValuationData = {
      ...data,
      observations: [...data.observations!, total('bank', '2025-12-31', '1500', 'SEK', { sourceKind: 'statement', recordedAt: '2026-02-20T09:00:00Z' })],
    }
    const { published, unchanged } = publishCorrection({
      revisions: [dec, jan], data: corrected, inputCutoff: '2026-02-21T00:00:00Z', reason: 'Late December statement', createdAt: '2026-02-21T00:00:00Z',
    })
    expect(unchanged).toEqual([])
    expect(published.map((row) => [row.month, row.revision, row.supersedes])).toEqual([
      ['2025-12', 2, dec.id], ['2026-01', 2, jan.id],
    ])
    expect(published[0]!.results.totals.netWorth).toBe('1610')
    expect(published[1]!.results.totals.netWorth).toBe('1740')
    expect(replay(dec).identical).toBe(true)
    expect(replay(dec).results.totals.netWorth).toBe('1110')
    expect(replay(jan).results.totals.netWorth).toBe('1240')
    const current = currentRevisions([dec, jan, ...published])
    expect(current.get('2025-12')!.id).toBe(published[0]!.id)
    expect(current.get('2026-01')!.results.totals.netWorth).toBe('1740')
  })

  it('leaves months whose numbers do not change, and refuses to supersede without a reason', () => {
    const dec = closeMonth({ month: '2025-12', inputCutoff: '2026-01-05T00:00:00Z', data })
    const jan = closeMonth({ month: '2026-01', inputCutoff: '2026-02-05T00:00:00Z', data })
    const corrected: ValuationData = {
      ...data, observations: [...data.observations!, total('eur', '2026-01-31', '25', 'EUR', { sourceKind: 'statement', recordedAt: '2026-02-20T00:00:00Z' })],
    }
    const result = publishCorrection({ revisions: [dec, jan], data: corrected, inputCutoff: '2026-02-21T00:00:00Z', reason: 'January statement' })
    expect(result.unchanged).toEqual(['2025-12'])
    expect(result.published.map((row) => row.month)).toEqual(['2026-01'])
    expect(publishCorrection({ revisions: [dec, jan], data, inputCutoff: '2026-02-21T00:00:00Z', reason: 'No-op' }).published).toEqual([])
    expect(() => closeMonth({ month: '2025-12', inputCutoff: '2026-02-01T00:00:00Z', data }, { supersedes: dec })).toThrow(/reason/)
    expect(() => currentRevisions([jan, result.published[0]!, { ...result.published[0]!, revision: 4 }])).toThrow()
  })

  it('detects a tampered revision', () => {
    const dec = closeMonth({ month: '2025-12', inputCutoff: '2026-01-05T00:00:00Z', data })
    const tampered = { ...dec, results: { ...dec.results, totals: { ...dec.results.totals, netWorth: '1' } } }
    expect(verifyRevision(tampered)).toBe(false)
  })
})
