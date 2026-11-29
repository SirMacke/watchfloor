/**
 * Account slugs: the readable, stable part of an account's address (`/accounts/<slug>`), derived from its name.
 * Lowercase ASCII letters, digits and single hyphens. Decision D-0025: the slug follows the name, and a slug an
 * account once had keeps pointing at it (`account_slug_alias`), so a rename never breaks a bookmark.
 *
 * Migration 0003 backfills existing rows with the same rules in SQL; `FOLD_FROM`/`FOLD_TO` are the letters both
 * sides fold. Anything else with a diacritic is folded here through Unicode decomposition.
 */

/** Words an account slug may not be: the class ids that `/accounts/<class>` used to serve (they redirect to `/assets/<class>`). */
export const RESERVED_SLUGS = ['cash', 'bank', 'brokerage', 'broker', 'companies', 'company', 'p2p', 'physical', 'crypto', 'liabilities'] as const

/** Letters folded one to one. */
const FOLD_GROUPS: [letters: string, to: string][] = [
  ['ÅÄÀÁÂÃĀĂĄåäàáâãāăą', 'a'], ['ÇĆČçćč', 'c'], ['ĎĐďđ', 'd'], ['ÉÈÊËĒĖĘĚéèêëēėęě', 'e'], ['ÍÌÎÏĪĮíìîïīį', 'i'], ['Łł', 'l'],
  ['ÑŃŇñńň', 'n'], ['ÖÓÒÔÕØŌŐöóòôõøōő', 'o'], ['Řř', 'r'], ['ŚŠŞśšş', 's'], ['Ťť', 't'], ['ÜÚÙÛŪŮŰŲüúùûūůűų', 'u'], ['ÝŸýÿ', 'y'],
  ['ŹŻŽźżž', 'z'],
]
/** The same folding as two strings of equal length, as `translate()` in migration 0003 takes it. */
export const FOLD_FROM = FOLD_GROUPS.map(([letters]) => letters).join('')
export const FOLD_TO = FOLD_GROUPS.map(([letters, to]) => to.repeat([...letters].length)).join('')
/** Letters that become two (the migration replaces the same ones). */
export const FOLD_PAIRS: [string, string][] = [['ß', 'ss'], ['æ', 'ae'], ['Æ', 'ae'], ['œ', 'oe'], ['Œ', 'oe'], ['þ', 'th'], ['Þ', 'th']]
export const SLUG_MAX = 60
/** The slug of a name with no letter or digit in it. */
export const SLUG_FALLBACK = 'account'

const FOLD = new Map(FOLD_GROUPS.flatMap(([letters, to]) => [...letters].map(letter => [letter, to] as const)))

/** The slug a name gives on its own, before uniqueness: `Sparkonto Östra (ISK)` → `sparkonto-ostra-isk`. */
export function slugify(name: string): string {
  let text = ''
  for (const letter of name) text += FOLD.get(letter) ?? letter
  for (const [from, to] of FOLD_PAIRS) text = text.replaceAll(from, to)
  const slug = text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '')
  return slug || SLUG_FALLBACK
}

/** `base`, or `base-2`, `base-3`, … : the first that is neither reserved nor in `taken`. */
export function uniqueSlug(base: string, taken: Iterable<string>): string {
  const used = new Set<string>([...RESERVED_SLUGS, ...taken])
  if (!used.has(base)) return base
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`
}

/** Slugs for a list of names in order: the first of two equal names keeps the bare slug. */
export function assignSlugs(names: string[], taken: Iterable<string> = []): string[] {
  const used = new Set(taken)
  return names.map((name) => {
    const slug = uniqueSlug(slugify(name), used)
    used.add(slug)
    return slug
  })
}
