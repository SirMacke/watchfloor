/**
 * Daily FX refresh inside the web process. Checks every ten minutes whether today's refresh is due (after
 * `WATCHFLOOR_FX_REFRESH_AT`, default 17:30 in the instance timezone, after the Riksbank's afternoon fixing)
 * and starts it once per day. Safe with one web replica; the M4 worker replaces it.
 */
import { closePolicy, localDate } from '../write/context'
import { useDatabase } from '../services/db'
import { fxProviders, syncFx } from './fx'
import { instrumentPriceProviders, syncInstrumentPrices } from './prices'
import { startJob } from './runner'

const CHECK_MS = 10 * 60 * 1000

/** `WATCHFLOOR_SCHEDULER=1|0`; default on in production unless the instance serves the demo dataset. */
export function schedulerEnabled(env: Record<string, string | undefined> = process.env) {
  const flag = env.WATCHFLOOR_SCHEDULER
  if (flag !== undefined && flag !== '') return flag === '1' || flag.toLowerCase() === 'true'
  const demo = env.WATCHFLOOR_DEMO
  const isDemo = demo !== undefined && demo !== '' ? demo === '1' || demo.toLowerCase() === 'true' : process.env.NODE_ENV !== 'production'
  return process.env.NODE_ENV === 'production' && !isDemo
}

export function refreshTime(env: Record<string, string | undefined> = process.env) {
  const value = env.WATCHFLOOR_FX_REFRESH_AT?.trim() || '17:30'
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : '17:30'
}

function localClock(at: Date, timezone: string) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
}

interface State { timer?: ReturnType<typeof setInterval>, lastDay?: string }
const KEY = Symbol.for('watchfloor.scheduler')
const state: State = ((globalThis as Record<symbol, unknown>)[KEY] ??= {}) as State

/** Starts the refresh when it is due; returns whether it started. Exposed for tests. */
export function tick(now = new Date()) {
  const policy = closePolicy()
  const today = localDate(now)
  if (state.lastDay === today || localClock(now, policy.timezone!) < refreshTime()) return false
  state.lastDay = today
  startJob('fx-refresh', 'schedule', async () => syncFx((await useDatabase()).db, {
    mode: 'refresh', target: policy.baseCurrency ?? 'SEK', today, providers: fxProviders(),
  }))
  // Fund and ETP prices, only where the instance turned a provider on (D-0034).
  const providers = instrumentPriceProviders()
  if (providers.length) {
    startJob('price-refresh', 'schedule', async () => syncInstrumentPrices((await useDatabase()).db, { mode: 'refresh', today, providers }))
  }
  return true
}

export function startScheduler() {
  if (state.timer || !schedulerEnabled()) return false
  state.timer = setInterval(() => tick(), CHECK_MS)
  state.timer.unref?.()
  setTimeout(() => tick(), 60_000).unref?.()
  return true
}

export function stopScheduler() {
  if (state.timer) clearInterval(state.timer)
  state.timer = undefined
}

/** Next due time as an ISO string, for the Data page. */
export function nextRun(now = new Date()) {
  if (!state.timer) return null
  const policy = closePolicy()
  const [h, m] = refreshTime().split(':').map(Number) as [number, number]
  const today = localDate(now)
  const due = state.lastDay === today || localClock(now, policy.timezone!) >= refreshTime()
  const day = due ? localDate(new Date(now.getTime() + 86_400_000)) : today
  return `${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00 ${policy.timezone}`
}
