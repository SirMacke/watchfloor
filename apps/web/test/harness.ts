// Request harness for write-route tests: the gate decision, the JSON check and the route table's handler on PGlite.
import type { Client } from '@watchfloor/db'
import { authorize, type AccessConfig } from '../server/utils/access'
import { WriteError } from '../server/write/errors'
import { matchRoute, mutationRejection } from '../server/write/routes'

const DEV: AccessConfig = { AUTH_MODE: 'dev', NODE_ENV: 'test' }
const LOCAL = { host: 'localhost:3000', peer: '127.0.0.1', origin: 'http://localhost:3000' }

export function harness(getClient: () => Client, start = Date.parse('2026-02-10T09:00:00Z')) {
  let clock = start
  const now = () => new Date(clock += 60_000)
  async function call<T = unknown>(method: string, url: string, body?: unknown) {
    const [path, search] = url.split('?') as [string, string | undefined]
    const decision = await authorize({ method, path, host: LOCAL.host, peer: LOCAL.peer, origin: LOCAL.origin }, DEV)
    if (!decision.allow) return { status: decision.status, body: undefined as T }
    const rejected = mutationRejection(method, body === undefined ? undefined : 'application/json')
    if (rejected) return { status: rejected.status, body: undefined as T }
    const route = matchRoute(method, path)
    if (!route) return { status: 404, body: undefined as T }
    try {
      const result = await route.handler({ db: getClient().db, actor: 'dev', params: route.params,
        body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)), query: Object.fromEntries(new URLSearchParams(search ?? '')), now })
      return { status: 200, body: JSON.parse(JSON.stringify(result)) as T }
    } catch (error) {
      if (error instanceof WriteError) return { status: error.status, body: error.body as T }
      throw error
    }
  }
  async function ok<T>(method: string, url: string, body?: unknown) {
    const response = await call<T>(method, url, body)
    if (response.status !== 200) throw new Error(`${method} ${url} → ${response.status} ${JSON.stringify(response.body)}`)
    return response.body
  }
  return { call, ok, now }
}
