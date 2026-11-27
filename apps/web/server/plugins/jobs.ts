import { startScheduler, stopScheduler } from '../jobs/scheduler'

/** Daily FX refresh in this process (`server/jobs/README.md`); off unless enabled. The M4 worker replaces it. */
export default defineNitroPlugin((nitro) => {
  if (startScheduler()) console.info('[watchfloor] daily FX refresh scheduled')
  nitro.hooks.hook('close', () => stopScheduler())
})
