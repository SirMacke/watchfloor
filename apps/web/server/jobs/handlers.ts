/**
 * Job routes (in the write route table, so they go through the same gate, JSON check and audit):
 * `GET /api/jobs`, `POST /api/jobs/fx-backfill`, `POST /api/jobs/fx-refresh`, `POST /api/jobs/kraken`.
 * FX jobs run in the background and return the run at once; poll `GET /api/jobs`. A Kraken archive is parsed
 * and stored within the request.
 */
import type { JobRun, JobsResponse } from '../../shared/types/imports'
import { audit, closePolicy, localDate, type WriteHandler } from '../write/context'
import { WriteError } from '../write/errors'
import { fileBytes } from '../write/imports-files'
import * as v from '../write/validate'
import { fxProviders, syncFx } from './fx'
import { importKrakenArchive } from './kraken'
import { listRuns, startJob, waitForJob } from './runner'
import { nextRun, refreshTime, schedulerEnabled } from './scheduler'

const KRAKEN_LIMIT = 64 * 1024 * 1024

export const jobsHandler: WriteHandler<JobsResponse> = async () => ({
  runs: listRuns(),
  scheduler: { enabled: schedulerEnabled(), nextRun: nextRun(), time: refreshTime() },
})

const fxJob = (mode: 'backfill' | 'refresh'): WriteHandler<JobRun> => async (ctx) => {
  v.object(ctx.body ?? {}, [])
  const policy = closePolicy()
  const today = localDate(ctx.now())
  const db = ctx.db
  const run = startJob(mode === 'backfill' ? 'fx-backfill' : 'fx-refresh', 'manual',
    () => syncFx(db, { mode, target: policy.baseCurrency ?? 'SEK', today, providers: fxProviders() }))
  await audit(ctx, `job.fx-${mode}`, run.id)
  return run
}
export const fxBackfillHandler = fxJob('backfill')
export const fxRefreshHandler = fxJob('refresh')

export const krakenHandler: WriteHandler<JobRun> = async (ctx) => {
  const body = v.object(ctx.body, ['fileName', 'content', 'pair'])
  const bytes = fileBytes(body, KRAKEN_LIMIT)
  const fileName = v.text(body, 'fileName', { max: 255 })
  const pair = v.optText(body, 'pair', { max: 20 })
  if (pair && !/^[A-Z0-9]{5,16}$/.test(pair)) throw new WriteError(400, 'invalid', 'Expected a Kraken pair such as XBTEUR', 'pair')
  const text = Buffer.from(bytes).toString('utf8')
  const db = ctx.db
  const run = startJob('kraken-import', 'manual', () => importKrakenArchive(db, text, { fileName, ...(pair ? { pair } : {}) }))
  const done = await waitForJob(run.id)
  if (done?.state === 'failed') throw new WriteError(422, 'parse', done.message ?? 'The archive could not be read', 'content')
  await audit(ctx, 'job.kraken-import', run.id)
  return done ?? run
}
