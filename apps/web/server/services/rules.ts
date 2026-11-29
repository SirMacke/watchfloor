/**
 * An instance's own categorisation rules (D-0031): rows of the `rule` table as `@watchfloor/domain` spending rules,
 * tried before the built-in ones when imported movements are classified at read time.
 */
import { foldWords, spendingCategories, type RuleFlow, type SpendingCategory, type SpendingRule } from '@watchfloor/domain'
import type { Snapshot } from '@watchfloor/db'

type RuleRow = Snapshot['rule'][number]

/** Flows an own rule can move a movement to, besides a spending category. */
export const OWN_RULE_FLOWS = ['transfer', 'tax', 'income'] as const satisfies readonly RuleFlow[]
/** Categories an own rule can give: every spending category but `unclassified`. */
export const OWN_RULE_CATEGORIES = spendingCategories.filter(c => c !== 'unclassified') as Exclude<SpendingCategory, 'unclassified'>[]

/**
 * Enabled rules in the order they are tried (priority, then id). A `spending` rule gives its category to money going
 * out; a `transfer` or `tax` rule takes a movement either way out of spending; an `income` rule applies to money in.
 * Other flows (a rule stored by an import for loan principal) are not applied at read time.
 */
export function ownSpendingRules(rows: readonly RuleRow[]): SpendingRule[] {
  return [...rows].filter(r => r.enabled).sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id)).flatMap((r): SpendingRule[] => {
    const match = r.matchers.map(m => m.pattern)
    if (r.flowType === 'spending') {
      return r.category && r.category !== 'unclassified' ? [{ id: r.id, category: r.category as SpendingCategory, match }] : []
    }
    const flow = OWN_RULE_FLOWS.find(f => f === r.flowType)
    if (!flow) return []
    return [{ id: r.id, flow, match, ...(flow === 'income' ? { direction: 'in' as const } : {}) }]
  })
}

/**
 * How a movement text is grouped in the list of unclassified texts, and the pattern a rule made from it starts with:
 * its words folded as rules match them, each word with a digit replaced by `*` (a date, a card or invoice number).
 * Empty when nothing but numbers is left.
 */
export function textPattern(description: string): string {
  const words = foldWords(description).split(' ').filter(Boolean).map(w => /\d/u.test(w) ? '*' : w)
  return words.some(w => w !== '*') ? words.join(' ') : ''
}
