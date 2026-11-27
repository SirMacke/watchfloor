// Uploaded-file helpers shared by the import routes: base64 bodies, size limits and parse errors.
import { ImportParseError } from '@watchfloor/importers'
import { WriteError } from './errors'
import * as v from './validate'

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** `{ fileName, content }` with base64 content → bytes, refusing anything over `limit` bytes. */
export function fileBytes(body: Record<string, unknown>, limit: number, field = 'content') {
  v.text(body, 'fileName', { max: 255 })
  const content = typeof body.content === 'string' ? body.content.replace(/\s+/g, '') : ''
  if (!content || !BASE64.test(content)) throw new WriteError(400, 'invalid_file', 'Expected the file as base64', field)
  if (content.length > Math.ceil(limit / 3) * 4) throw new WriteError(413, 'too_large', `Files are limited to ${limit / 1024 / 1024} MiB`, field)
  return new Uint8Array(Buffer.from(content, 'base64'))
}

/** A list of uploaded files (1 to `max`). */
export function uploadedFiles(body: Record<string, unknown>, limit: number, max = 20) {
  const list = v.list(body, 'files', { min: 1, max })
  return list.map((raw, i) => {
    const file = v.object(raw, ['fileName', 'content'], `files.${i}`)
    return { fileName: v.text(file, 'fileName', { max: 255 }), bytes: fileBytes(file, limit, `files.${i}`) }
  })
}

export const parseError = (error: unknown): never => {
  if (error instanceof ImportParseError) throw new WriteError(422, 'parse', error.message, 'content')
  throw error
}
