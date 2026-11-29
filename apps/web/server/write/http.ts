/**
 * h3 adapter for the write API. The request gate (`plugins/00-security.ts`) has already verified the Access
 * identity and, for mutations, the Origin; this adds the JSON content-type check, parses the body, runs the
 * handler from `routes.ts` on the shared database client, and maps rejections to JSON errors.
 */
import type { H3Event } from 'h3'
import { useDatabase } from '../services/db'
import type { Identity } from '../utils/access'
import { WriteError } from './errors'
import { KEEPS_READ_MODEL, mutationRejection, WRITE_ROUTES, type WriteRoute } from './routes'

const MAX_BODY = 96 * 1024 * 1024

export function writeRoute(route: WriteRoute) {
  const handler = WRITE_ROUTES[route]
  return defineEventHandler(async (event: H3Event) => {
    setResponseHeader(event, 'Cache-Control', 'no-store')
    const rejected = mutationRejection(event.method, getRequestHeader(event, 'content-type'))
    if (rejected) {
      setResponseStatus(event, rejected.status)
      return { code: 'content_type', message: rejected.message }
    }
    const length = Number(getRequestHeader(event, 'content-length') ?? 0)
    if (length > MAX_BODY) {
      setResponseStatus(event, 413)
      return { code: 'too_large', message: 'Request too large' }
    }
    let body: unknown
    if (!['GET', 'HEAD'].includes(event.method)) {
      try {
        body = await readBody(event)
      } catch {
        setResponseStatus(event, 400)
        return { code: 'invalid_json', message: 'Malformed JSON' }
      }
    }
    const identity = event.context.identity as Identity | null | undefined
    try {
      const client = await useDatabase()
      const result = await handler({
        db: client.db, actor: identity?.subject ?? 'dev', params: getRouterParams(event), body,
        query: Object.fromEntries(Object.entries(getQuery(event)).map(([k, v]) => [k, typeof v === 'string' ? v : undefined])),
        now: () => new Date(),
      })
      // Read by plugins/db.ts after the response: a route that stored nothing keeps the cached read model.
      if (KEEPS_READ_MODEL[route]?.(result)) event.context.keepsReadModel = true
      return result
    } catch (error) {
      if (error instanceof WriteError) {
        setResponseStatus(event, error.status)
        return error.body
      }
      // Constraint violations and other surprises: no row contents in the log or the response.
      console.error(`[write] ${route} failed:`, error instanceof Error ? error.name + ' ' + (error as { code?: string }).code : 'unknown')
      setResponseStatus(event, 500)
      return { code: 'failed', message: 'The change was not saved' }
    }
  })
}
