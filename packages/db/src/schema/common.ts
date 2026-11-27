import { sql } from 'drizzle-orm'
import { customType, numeric, text, timestamp } from 'drizzle-orm/pg-core'

export const id = () => text('id').primaryKey().default(sql`gen_random_uuid()::text`)
export const money = (name: string) => numeric(name, { precision: 20, scale: 6 })
export const quantity = (name: string) => numeric(name, { precision: 28, scale: 10 })
export const instant = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' })
export const bytes = customType<{ data: Buffer }>({ dataType: () => 'bytea' })
export type Json = string | boolean | number | null | Json[] | { [key: string]: Json }
