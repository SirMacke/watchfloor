import { describe, expect, it } from 'vitest'
import { monthMarks } from '../app/utils/monthMarks'

type State = 'open' | 'closed' | 'backfill'
const months = (states: State[], values = states.map(() => 100)) => states.map((state, index) => ({ year: 2026, month: index + 1, state, value: values[index]! }))
const marked = (list: ReturnType<typeof months>, options?: Parameters<typeof monthMarks>[2]) => {
  const marks = monthMarks(list, month => month.value, options)
  return { drawn: list.filter(marks.provisional).map(month => month.month), key: marks.key, status: list.map(marks.status) }
}

describe('provisional months on charts (D-0037, D-0038)', () => {
  it('closed months and the one in progress: only that one is marked, and named', () => {
    expect(marked(months(['backfill', 'closed', 'closed', 'open']))).toEqual({
      drawn: [4], key: 'Month in progress', status: ['Backfilled', 'Closed', 'Closed', 'In progress'],
    })
  })

  it('finished months that are not closed are marked next to closed ones', () => {
    expect(marked(months(['closed', 'closed', 'open', 'open']))).toEqual({
      drawn: [3, 4], key: 'Not closed yet', status: ['Closed', 'Closed', 'Not closed', 'In progress'],
    })
  })

  it('nothing closed: marking every month would say nothing, so only the month in progress is, in the key and in the details', () => {
    // A finished month's detail carries no word: "Not closed" on every month says as little as a dashed outline on each.
    expect(marked(months(['open', 'open', 'open']))).toEqual({
      drawn: [3], key: 'Month in progress', status: ['', '', 'In progress'],
    })
  })

  it('a chart of finished months only (Cash flow) has no month in progress', () => {
    // None closed: nothing drawn apart, no key, no word. The note under the chart says the figures are provisional.
    expect(marked(months(['open', 'open', 'open']), { current: false })).toEqual({ drawn: [], key: '', status: ['', '', ''] })
    // Some closed: the others are told apart.
    expect(marked(months(['closed', 'open', 'open']), { current: false })).toEqual({
      drawn: [2, 3], key: 'Not closed yet', status: ['Closed', 'Not closed', 'Not closed'],
    })
    expect(marked(months(['closed', 'closed']), { current: false })).toEqual({ drawn: [], key: '', status: ['Closed', 'Closed'] })
  })

  it('the key is there only for a column that can be seen', () => {
    // An emptied account: its month in progress holds nothing, so there is no faint column to explain.
    expect(marked(months(['closed', 'closed', 'open'], [50, 0, 0])).key).toBe('')
    expect(marked(months(['closed', 'open', 'open'], [50, 20, 0])).key).toBe('Not closed yet')
    expect(marked(months(['closed', 'closed', 'closed'])).key).toBe('')
    expect(marked([])).toEqual({ drawn: [], key: '', status: [] })
  })
})
