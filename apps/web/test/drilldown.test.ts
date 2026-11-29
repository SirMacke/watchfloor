import { describe, expect, it } from 'vitest'
import { movedTo } from '../app/utils/address'
import { classFromQuery, CLASS_SLUG, segmentAt, toggleClass, withClass } from '../app/utils/drilldown'

const ALL = ['cash', 'broker', 'company', 'p2p', 'physical', 'crypto'] as const

describe('overview drill-down state', () => {
  it('reads the isolated class from the address', () => {
    expect(classFromQuery('brokerage', ALL)).toBe('broker')
    expect(classFromQuery('companies', ALL)).toBe('company')
    expect(classFromQuery(['crypto', 'cash'], ALL)).toBe('crypto')
    for (const key of ALL) expect(classFromQuery(CLASS_SLUG[key], ALL)).toBe(key)
  })

  it('shows all classes for anything that is not a class on the page', () => {
    for (const value of [undefined, null, '', 'broker', 'Brokerage', 'liabilities', 'constructor', 7]) expect(classFromQuery(value, ALL)).toBeNull()
    // A class that never held anything cannot be isolated.
    expect(classFromQuery('p2p', ['cash', 'broker'])).toBeNull()
  })

  it('picking a class isolates it, picking it again goes back to all', () => {
    expect(toggleClass(null, 'broker')).toBe('broker')
    expect(toggleClass('cash', 'broker')).toBe('broker')
    expect(toggleClass('broker', 'broker')).toBeNull()
  })

  it('keeps the rest of the address when the class is set or cleared', () => {
    expect(withClass({ range: '60', tag: 'motorcycle' }, 'broker')).toEqual({ range: '60', tag: 'motorcycle', class: 'brokerage' })
    expect(withClass({ range: 'all', class: 'cash' }, 'crypto')).toEqual({ range: 'all', class: 'crypto' })
    expect(withClass({ range: 'all', forecast: '0', class: 'cash' }, null)).toEqual({ range: 'all', forecast: '0' })
    expect(withClass({}, null)).toEqual({})
  })

  it('uses the same words as the class pages', () => {
    expect(Object.values(CLASS_SLUG).sort()).toEqual(['brokerage', 'cash', 'companies', 'crypto', 'p2p', 'physical'])
  })
})

describe('the class segment under the pointer', () => {
  // A column drawn from y = 100 (top) to 300 (baseline): cash at the bottom, crypto on top, 2 px between them.
  const column = [{ key: 'cash', y: 262, height: 38 }, { key: 'broker', y: 160, height: 100 }, { key: 'crypto', y: 100, height: 58 }]

  it('finds the segment that contains the position', () => {
    expect(segmentAt(column, 280)).toBe('cash')
    expect(segmentAt(column, 200)).toBe('broker')
    expect(segmentAt(column, 100)).toBe('crypto')
  })

  it('gives the gap between two segments to the nearer one', () => {
    expect(segmentAt(column, 260.4)).toBe('broker')
    expect(segmentAt(column, 261.6)).toBe('cash')
  })

  it('finds nothing above the column, below it, or in an empty month', () => {
    expect(segmentAt(column, 90)).toBeNull()
    expect(segmentAt(column, 310)).toBeNull()
    expect(segmentAt([], 200)).toBeNull()
  })

  it('keeps a hairline segment within reach', () => {
    expect(segmentAt([{ key: 'p2p', y: 150, height: .6 }], 152)).toBe('p2p')
  })
})

describe('redirects of old addresses', () => {
  it('redirects when the page lives somewhere else', () => {
    expect(movedTo('/accounts/demo-broker-isk', '/accounts/acc_isk')).toBe(true)
    expect(movedTo('/accounts/demo-broker-isk', '/accounts/0b0c7e3a-1111-4222-8333-444455556666')).toBe(true)
    expect(movedTo('/assets/brokerage', '/accounts/brokerage')).toBe(true)
    expect(movedTo('/accounts/new-name', '/accounts/old-name')).toBe(true)
  })

  it('stays when the address is already the right one', () => {
    expect(movedTo('/accounts/demo-broker-isk', '/accounts/demo-broker-isk')).toBe(false)
    expect(movedTo('/accounts/demo-broker-isk', '/accounts/demo-broker-isk/')).toBe(false)
    expect(movedTo('/assets/cash', '/assets/cash')).toBe(false)
  })
})
