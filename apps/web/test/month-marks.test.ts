import { describe, expect, it } from 'vitest'
import { monthMarks } from '../app/utils/monthMarks'

type State = 'open' | 'closed' | 'backfill'
const months = (states: State[], values = states.map(() => 100)) => states.map((state, index) => ({ year: 2026, month: index + 1, state, value: values[index]! }))
const marked = (list: ReturnType<typeof months>) => {
  const marks = monthMarks(list, month => month.value)
  return { drawn: list.filter(marks.provisional).map(month => month.month), key: marks.key, status: list.map(marks.status) }
}

describe('provisional months on account charts (D-0034)', () => {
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

  it('nothing closed: marking every month would say nothing, so only the month in progress is', () => {
    expect(marked(months(['open', 'open', 'open']))).toEqual({
      drawn: [3], key: 'Month in progress', status: ['Not closed', 'Not closed', 'In progress'],
    })
  })

  it('the key is there only for a column that can be seen', () => {
    // An emptied account: its month in progress holds nothing, so there is no faint column to explain.
    expect(marked(months(['closed', 'closed', 'open'], [50, 0, 0])).key).toBe('')
    expect(marked(months(['closed', 'open', 'open'], [50, 20, 0])).key).toBe('Not closed yet')
    expect(marked(months(['closed', 'closed', 'closed'])).key).toBe('')
    expect(marked([])).toEqual({ drawn: [], key: '', status: [] })
  })
})
