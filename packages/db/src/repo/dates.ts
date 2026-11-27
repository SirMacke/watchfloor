/** Normalises YYYY-MM (or YYYY-MM-01) to the first day of the month. */
export function monthStart(month: string) {
  const match = /^(\d{4}-(0[1-9]|1[0-2]))(-01)?$/.exec(month)
  if (!match) throw new RangeError(`Expected a YYYY-MM month, got ${JSON.stringify(month)}`)
  return match[1] + '-01'
}

/** Last calendar day of the month, YYYY-MM-DD. */
export function monthEnd(month: string) {
  const date = new Date(monthStart(month) + 'T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + 1, 0)
  return date.toISOString().slice(0, 10)
}
