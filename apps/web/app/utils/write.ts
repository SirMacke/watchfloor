import type { WriteErrorBody } from '#shared/types/write'

export type Sent<T> = { ok: true; data: T } | { ok: false; status: number; error: WriteErrorBody }

/** JSON mutation against the write API. Same-origin fetch sends the Origin header the gate checks. */
export async function send<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<Sent<T>> {
  try {
    const data = await $fetch<T>(url, { method, body: body ?? (method === 'DELETE' ? undefined : {}), headers: { accept: 'application/json' } })
    return { ok: true, data }
  } catch (error) {
    const response = error as { status?: number; data?: Partial<WriteErrorBody> }
    const data = response.data && typeof response.data === 'object' ? response.data : {}
    return { ok: false, status: response.status ?? 0, error: { code: data.code ?? 'failed', message: data.message ?? 'Not saved', field: data.field } }
  }
}

/** File bytes as base64 for the import routes. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/** Last calendar day of a YYYY-MM month. */
export function lastDay(month: string) {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}
export const monthLabel = (key: string, long = false) => {
  const [y, m] = key.split('-').map(Number) as [number, number]
  return monthName({ year: y, month: m }, long)
}
export const previousMonth = (key: string) => {
  const [y, m] = key.split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}
