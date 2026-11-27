import type { WriteErrorBody } from '../../shared/types/write'

/** A rejected write. The message is shown to the user, so it never contains amounts or record contents. */
export class WriteError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 413 | 415 | 422, readonly code: string, message: string, readonly field?: string) {
    super(message)
    this.name = 'WriteError'
  }
  get body(): WriteErrorBody {
    return { code: this.code, message: this.message, ...(this.field ? { field: this.field } : {}) }
  }
}

export const notFound = (what: string, field?: string) => new WriteError(404, 'not_found', `${what} not found`, field)
