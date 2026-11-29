import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  assignSlugs, buildDemoDataset, createAccount, createTestClient, findAccount, FOLD_FROM, FOLD_TO, RESERVED_SLUGS, slugify, uniqueSlug,
  updateAccount, type Client,
} from '../src'
import { account, accountSlugAlias, entity, institution } from '../src/schema'

describe('slugify', () => {
  it('lowercases, folds letters to ASCII and joins words with one hyphen', () => {
    expect(slugify('FundingPartner')).toBe('fundingpartner')
    expect(slugify('Demo Bank · Savings')).toBe('demo-bank-savings')
    expect(slugify('Sparkonto Östra (ISK)')).toBe('sparkonto-ostra-isk')
    expect(slugify('ÅÄÖ åäö')).toBe('aao-aao')
    expect(slugify('Crème brûlée & Straße')).toBe('creme-brulee-strasse')
    expect(slugify('Mining rigs (3)')).toBe('mining-rigs-3')
    expect(slugify('  --Spaced   out--  ')).toBe('spaced-out')
  })

  it('folds letters outside the table through decomposition and falls back when nothing is left', () => {
    expect(slugify('Ǎccount ǹ')).toBe('account-n')
    expect(slugify('口座')).toBe('account')
    expect(slugify('···')).toBe('account')
  })

  it('caps the length without leaving a hyphen at the end', () => {
    const slug = slugify('a'.repeat(59) + ' b c')
    expect(slug).toBe('a'.repeat(59))
    expect(slugify('x'.repeat(200))).toHaveLength(60)
  })

  it('keeps the folding tables the same length (translate() in the migration pairs them by position)', () => {
    expect([...FOLD_FROM]).toHaveLength([...FOLD_TO].length)
    expect(new Set(FOLD_FROM).size).toBe([...FOLD_FROM].length)
  })
})

describe('uniqueSlug', () => {
  it('numbers a clash from 2 and skips numbers already taken', () => {
    expect(uniqueSlug('savings', [])).toBe('savings')
    expect(uniqueSlug('savings', ['savings'])).toBe('savings-2')
    expect(uniqueSlug('savings', ['savings', 'savings-2', 'savings-4'])).toBe('savings-3')
  })

  it('never hands out a word the old class URLs used', () => {
    for (const word of RESERVED_SLUGS) expect(uniqueSlug(word, [])).toBe(word + '-2')
    expect(uniqueSlug(slugify('Crypto'), ['crypto-2'])).toBe('crypto-3')
  })

  it('gives the first of two equal names the bare slug', () => {
    expect(assignSlugs(['Savings', 'Savings', 'Brokerage', 'savings'])).toEqual(['savings', 'savings-2', 'brokerage-2', 'savings-3'])
  })

  it('gives every demo account a distinct slug', () => {
    const slugs = buildDemoDataset().account.map(row => row.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    expect(slugs).toContain('demo-broker-isk')
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  })
})

describe('account slugs in the database', () => {
  let client: Client
  const fields = { type: 'current', holderEntityId: 'e1', institutionId: 'i1', reportingClass: 'cash' as const, liquidityTier: 'immediate',
    freshnessDays: 45, openedOn: '2025-01-01' }
  const make = (name: string) => createAccount(client.db, { ...fields, name, mode: 'total', currencies: ['SEK'] })

  beforeAll(async () => {
    client = await createTestClient()
    await client.migrate()
    await client.db.insert(entity).values({ id: 'e1', name: 'Test holder', kind: 'company' })
    await client.db.insert(institution).values({ id: 'i1', name: 'Test bank' })
  })
  afterAll(() => client.close())

  it('gives a new account the slug of its name and numbers a second one', async () => {
    const [first, second, class_] = [await make('Räkningar & Mat'), await make('Räkningar & mat'), await make('Brokerage')]
    expect([first.slug, second.slug, class_.slug]).toEqual(['rakningar-mat', 'rakningar-mat-2', 'brokerage-2'])
  })

  it('finds an account by slug or id', async () => {
    const row = await make('Lookup')
    expect((await findAccount(client.db, 'lookup'))?.id).toBe(row.id)
    expect((await findAccount(client.db, row.id))?.slug).toBe('lookup')
    expect(await findAccount(client.db, 'nothing-here')).toBeUndefined()
  })

  it('moves the slug with a rename and keeps the old one pointing at the account', async () => {
    const row = await make('Old name')
    const renamed = await updateAccount(client.db, row.id, { name: 'New name' })
    expect(renamed.slug).toBe('new-name')
    expect((await findAccount(client.db, 'old-name'))?.id).toBe(row.id)
    expect((await findAccount(client.db, 'new-name'))?.id).toBe(row.id)
    // The retired slug is not handed to another account.
    expect((await make('Old name')).slug).toBe('old-name-2')
    // Renaming back takes the old slug up again; the one in between becomes the alias.
    expect((await updateAccount(client.db, row.id, { name: 'Old name' })).slug).toBe('old-name')
    const aliases = await client.db.select().from(accountSlugAlias).where(sql`${accountSlugAlias.accountId} = ${row.id}`)
    expect(aliases.map(alias => alias.slug)).toEqual(['new-name'])
  })

  it('leaves the slug alone when the name is not part of the change, or gives the same slug', async () => {
    const row = await make('Steady')
    expect((await updateAccount(client.db, row.id, { freshnessDays: 30 })).slug).toBe('steady')
    expect((await updateAccount(client.db, row.id, { name: 'STEADY' })).slug).toBe('steady')
    expect(await client.db.select().from(accountSlugAlias).where(sql`${accountSlugAlias.accountId} = ${row.id}`)).toEqual([])
  })

  it('backfills existing rows in the migration with the same rules as slugify()', async () => {
    const fresh = await createTestClient()
    try {
      await fresh.migrate()
      const db = fresh.db
      await db.insert(entity).values({ id: 'e1', name: 'Test holder', kind: 'company' })
      await db.insert(institution).values({ id: 'i1', name: 'Test bank' })
      // As a database looks before migration 0003: accounts without a slug, in opening order.
      const names = ['Sparkonto Östra (ISK)', 'ÅÄÖ åäö', 'Savings', 'Savings', 'Crypto', 'Straße & Æble', '···', 'Demo Bank · Savings', 'x'.repeat(80)]
      await db.insert(account).values(names.map((name, index) => ({
        ...fields, id: `acc_${index}`, name, slug: `placeholder-${index}`, openedOn: `2020-01-${String(index + 1).padStart(2, '0')}`,
      })))
      await db.execute(sql`alter table account alter column slug drop not null`)
      await db.execute(sql`update account set slug = null`)
      const migration = readFileSync(fileURLToPath(new URL('../migrations/0003_account_slug.sql', import.meta.url)), 'utf8')
      const backfill = migration.split('--> statement-breakpoint').find(statement => statement.includes('DO $$'))!
      await db.execute(sql.raw(backfill))
      const rows = await db.select({ id: account.id, slug: account.slug }).from(account).orderBy(account.openedOn)
      expect(rows.map(row => row.slug)).toEqual(assignSlugs(names))
      expect(rows.map(row => row.slug).slice(0, 5)).toEqual(['sparkonto-ostra-isk', 'aao-aao', 'savings', 'savings-2', 'crypto-2'])
    } finally {
      await fresh.close()
    }
  })
})
