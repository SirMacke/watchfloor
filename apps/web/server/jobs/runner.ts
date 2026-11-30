/**
 * In-process job runner for market-data jobs. One run per family at a time (a second request while FX is
 * syncing returns the running job), the last runs kept in memory for the Data page. Safe with one web replica:
 * every job is idempotent, so the worst case of two replicas is duplicate provider calls, never duplicate rows.
 * The M4 worker container replaces this (plan §4, §10); keep job bodies free of HTTP so they move as they are.
 */
import { randomUUID } from 'node:crypto'
import type { JobKind, JobRun } from '../../shared/types/imports'
import { invalidateReadModels } from '../services/db'

const FAMILY: Record<JobKind, string> = { 'fx-backfill': 'fx', 'fx-refresh': 'fx', 'kraken-import': 'kraken', 'price-backfill': 'prices', 'price-refresh': 'prices' }
const KEEP = 20

interface State { runs: JobRun[], active: Map<string, { run: JobRun, done: Promise<JobRun> }> }
const KEY = Symbol.for('watchfloor.jobs')
const state: State = ((globalThis as Record<symbol, unknown>)[KEY] ??= { runs: [], active: new Map() }) as State

export const listRuns = () => state.runs.map(r => ({ ...r }))

/** Starts `body` unless a job of the same family is running; resolves when it has started (not finished). */
export function startJob(kind: JobKind, trigger: JobRun['trigger'], body: () => Promise<Record<string, unknown>>): JobRun {
  const family = FAMILY[kind]
  const running = state.active.get(family)
  if (running) return { ...running.run }
  const run: JobRun = { id: randomUUID(), kind, state: 'running', startedAt: new Date().toISOString(), finishedAt: null, trigger, message: null, result: null }
  state.runs.unshift(run)
  state.runs.length = Math.min(state.runs.length, KEEP)
  const done = (async () => {
    try {
      run.result = await body()
      run.state = 'done'
    } catch (error) {
      run.state = 'failed'
      // Provider errors name a host and a status, never amounts or keys.
      run.message = error instanceof Error ? error.message.slice(0, 300) : 'failed'
      console.error(`[jobs] ${kind} failed:`, run.message)
    } finally {
      run.finishedAt = new Date().toISOString()
      state.active.delete(family)
      invalidateReadModels()
    }
    return { ...run }
  })()
  state.active.set(family, { run, done })
  return { ...run }
}

/** Resolves when the run finishes (tests, and the scheduler's shutdown). */
export async function waitForJob(id: string): Promise<JobRun | undefined> {
  for (const { run, done } of state.active.values()) if (run.id === id) return done
  return state.runs.find(r => r.id === id)
}

export async function waitForAll() {
  await Promise.all([...state.active.values()].map(a => a.done))
}
