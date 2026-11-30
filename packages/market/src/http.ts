import { MarketDataError } from './decimal.js'
import type { FetchLike } from './types.js'

export interface HttpOptions {
  /** Injected fetch; defaults to the global one. Tests pass recorded responses. */
  fetch?: FetchLike
  /** Minimum time between request starts. */
  minIntervalMs?: number
  /** Retries after 429 or 5xx. */
  maxRetries?: number
  /** Upper bound for one wait, including a server's Retry-After. */
  maxWaitMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  headers?: Record<string, string>
}

export interface HttpResponse {
  status: number
  body: string
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Seconds from `Retry-After`, or from a "Try again in N seconds" message. */
export function retryAfterMs(header: string | null, body: string): number | undefined {
  if (header && /^\d+$/u.test(header.trim())) return Number(header.trim()) * 1000
  if (header) {
    const at = Date.parse(header)
    if (!Number.isNaN(at)) return Math.max(0, at - Date.now())
  }
  const match = /try again in (\d+) seconds?/iu.exec(body)
  return match ? Number(match[1]) * 1000 : undefined
}

/** Serialises requests with a minimum spacing and retries rate-limited or failed calls with backoff. */
export class PoliteHttp {
  private readonly fetchImpl: FetchLike
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private nextAt = 0
  private chain: Promise<unknown> = Promise.resolve()
  readonly requests: string[] = []

  constructor(private readonly options: HttpOptions = {}) {
    const globalFetch = (globalThis as { fetch?: FetchLike }).fetch
    const impl = options.fetch ?? globalFetch
    if (!impl) throw new MarketDataError('No fetch implementation available')
    this.fetchImpl = impl
    this.sleep = options.sleep ?? defaultSleep
    this.now = options.now ?? Date.now
  }

  /** GET with spacing and retries. 204 and 404 come back as status with an empty body for the caller to read as "no data". */
  get(url: string): Promise<HttpResponse> {
    return this.enqueue(url)
  }

  /** POST of a JSON body, with the same spacing, retries and status handling as `get`. */
  postJson(url: string, body: unknown): Promise<HttpResponse> {
    return this.enqueue(url, { method: 'POST', body: JSON.stringify(body) })
  }

  private enqueue(url: string, send?: { method: string; body: string }): Promise<HttpResponse> {
    const run = this.chain.then(() => this.attempt(url, send))
    this.chain = run.catch(() => undefined)
    return run
  }

  private async wait(): Promise<void> {
    const delay = this.nextAt - this.now()
    if (delay > 0) await this.sleep(delay)
    this.nextAt = this.now() + (this.options.minIntervalMs ?? 0)
  }

  private async attempt(url: string, send?: { method: string; body: string }): Promise<HttpResponse> {
    const maxRetries = this.options.maxRetries ?? 3
    const maxWait = this.options.maxWaitMs ?? 120_000
    for (let attempt = 0; ; attempt += 1) {
      await this.wait()
      this.requests.push(url)
      let response: Awaited<ReturnType<FetchLike>>
      try {
        const headers = { accept: 'application/json, text/csv;q=0.9', ...(send ? { 'content-type': 'application/json' } : {}), ...this.options.headers }
        response = await this.fetchImpl(url, send ? { headers, method: send.method, body: send.body } : { headers })
      } catch (error) {
        if (attempt >= maxRetries) throw new MarketDataError(`Request failed: ${(error as Error).message}`)
        await this.sleep(Math.min(maxWait, 1000 * 2 ** attempt))
        continue
      }
      const body = await response.text()
      if (response.ok || response.status === 204 || response.status === 404) return { status: response.status, body: response.status === 204 ? '' : body }
      const retryable = response.status === 429 || response.status >= 500
      if (!retryable || attempt >= maxRetries) {
        throw new MarketDataError(`HTTP ${response.status} from ${new URL(url).host}`, response.status)
      }
      const wait = retryAfterMs(response.headers.get('retry-after'), body) ?? 1000 * 2 ** attempt
      if (wait > maxWait) throw new MarketDataError(`Rate limited for ${Math.ceil(wait / 1000)} s by ${new URL(url).host}`, response.status)
      await this.sleep(wait)
    }
  }
}
