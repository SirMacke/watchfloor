/**
 * Built-in spending rules: a movement's text (description and counterparty) → a spending category, or a flow that
 * takes it out of spending (tax, own transfers and investments, income). The rules are data
 * (`spending-rules.json`); this module only compiles and applies them. An instance's own rules (stored in its
 * database, D-0031) are tried first (`withOwnRules`).
 *
 * Only imported movements are classified this way; a movement classified by hand or by a confirmed transfer link
 * is never touched.
 */
import { spendingCategories } from './types'
import type { SpendingCategory } from './types'
import data from './spending-rules.json'

/** Flows a rule can move a movement to. */
export type RuleFlow = 'tax' | 'transfer' | 'income'

export interface SpendingRule {
  /** Stable id; categories use their name when the rule has no id. */
  id: string
  category?: SpendingCategory
  flow?: RuleFlow
  /** Only money in (`in`) or out (`out`). Category rules are always `out`. */
  direction?: 'in' | 'out'
  match: readonly string[]
}

interface CompiledRule extends SpendingRule { pattern: RegExp }

/** Lower-case ASCII words separated by single spaces: `WWW.ICA-NÄRA.SE` → `www ica nara se`. */
export function foldWords(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, ' ').trim()
}

function compile(rule: SpendingRule): CompiledRule {
  const words = rule.match.map((p) => p.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9*]+/gu, ' ').trim())
    .filter(Boolean)
    .map((p) => p.split(' ').map((w) => w.replace(/\*/gu, '[a-z0-9]*')).join(' '))
  if (!words.length) throw new Error(`Spending rule ${rule.id} has no patterns`)
  return { ...rule, pattern: new RegExp(`(?:^| )(?:${words.join('|')})(?= |$)`, 'u') }
}

function load(raw: unknown): CompiledRule[] {
  const rules = (raw as { rules: (Omit<SpendingRule, 'id'> & { id?: string })[] }).rules
  return rules.map((r, i) => {
    if (r.category !== undefined && !spendingCategories.includes(r.category)) throw new Error(`Unknown spending category ${r.category}`)
    if (!r.category === !r.flow) throw new Error(`Spending rule ${i} needs exactly one of category and flow`)
    return compile({ ...r, id: r.id ?? `${r.category}`, ...(r.category ? { direction: 'out' as const } : {}) })
  })
}

const BUILT_IN = load(data)
/** Rule lists already compiled (the built-in list and those from `withOwnRules`): matched without compiling again. */
const COMPILED = new WeakSet<readonly SpendingRule[]>([BUILT_IN])

/** The built-in rules, in the order they are tried. */
export const spendingRules: readonly SpendingRule[] = BUILT_IN.map(({ pattern: _pattern, ...rule }) => rule)

/**
 * A pattern as rules match it: lower-case ASCII words, `*` kept (`Café  Exempel*` → `cafe exempel*`). Empty when the
 * text has no letter or digit.
 */
export function foldPattern(text: string): string {
  const words = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9*]+/gu, ' ').trim()
  return /[a-z0-9]/u.test(words) ? words : ''
}

/**
 * The instance's own rules (D-0031) ahead of the built-in ones, compiled once: pass the result to `classifyImported`
 * or `matchSpendingRule` for every movement. Own rules are tried in the order given; a rule without a usable pattern,
 * or with neither or both of category and flow, is left out.
 */
export function withOwnRules(own: readonly SpendingRule[]): readonly SpendingRule[] {
  const usable = own.flatMap((rule) => {
    const match = rule.match.map(foldPattern).filter(Boolean)
    if (!match.length || !rule.category === !rule.flow) return []
    if (rule.category && !spendingCategories.includes(rule.category)) return []
    return [compile({ ...rule, match, ...(rule.category ? { direction: 'out' as const } : {}) })]
  })
  const rules = [...usable, ...BUILT_IN]
  COMPILED.add(rules)
  return rules
}

/** The first rule matching the text for money going in the given direction. */
export function matchSpendingRule(text: string, direction: 'in' | 'out', rules: readonly SpendingRule[] = BUILT_IN): SpendingRule | undefined {
  const folded = foldWords(text)
  if (!folded) return undefined
  const compiled = COMPILED.has(rules) ? rules as readonly CompiledRule[] : rules.map((r) => ('pattern' in r ? r as CompiledRule : compile(r)))
  return compiled.find((r) => (!r.direction || r.direction === direction) && r.pattern.test(folded))
}

/** True when the text reads as a salary or similar income (`Lön`, `CSN`, `Salary`). */
export const isSalaryText = (text: string) => matchSpendingRule(text, 'in')?.id === 'salary'

export interface ClassifiableMovement {
  /** Flow as stored (database or engine names; only `spending`, `income` and `fee` are reclassified). */
  flowType: string
  amount: string | number
  description: string
  counterparty?: string | null
  category?: string | null
}

export interface Classification {
  flowType: string
  /** Category for spending and fees; null for other flows. */
  category: SpendingCategory | null
  /** The rule that decided, when one matched. */
  ruleId?: string
}

/**
 * Flow and category of an imported movement after the built-in rules. Spending gets a category (`unclassified`
 * when no rule matches); spending or income that is a tax payment, an own transfer or investment, or (money in)
 * a salary gets that flow instead. Fees are `fees`. Other flows are returned as they are.
 */
export function classifyImported(m: ClassifiableMovement, rules: readonly SpendingRule[] = BUILT_IN): Classification {
  const known = (c: string | null | undefined): SpendingCategory | null =>
    c && c !== 'unclassified' && (spendingCategories as readonly string[]).includes(c) ? c as SpendingCategory : null
  if (m.flowType === 'fee') return { flowType: 'fee', category: known(m.category) ?? 'fees' }
  if (m.flowType !== 'spending' && m.flowType !== 'income') return { flowType: m.flowType, category: known(m.category) }
  const direction = Number(m.amount) < 0 ? 'out' : 'in'
  const rule = matchSpendingRule([m.description, m.counterparty ?? ''].join(' '), direction, rules)
  if (rule?.flow) return { flowType: rule.flow, category: null, ruleId: rule.id }
  if (m.flowType === 'income') return { flowType: 'income', category: null, ...(rule ? { ruleId: rule.id } : {}) }
  return { flowType: 'spending', category: rule?.category ?? known(m.category) ?? 'unclassified', ...(rule ? { ruleId: rule.id } : {}) }
}
