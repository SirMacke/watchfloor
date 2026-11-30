import { describe, expect, it } from 'vitest'
import { cashFlow, classifyImported, foldPattern, isSalaryText, matchSpendingRule, spendingCategories, spendingRules, withOwnRules } from '../src'
import type { Movement } from '../src'

const spend = (description: string, amount = '-100') => classifyImported({ flowType: 'spending', amount, description })

describe('built-in spending rules', () => {
  it('categorises common Swedish merchants as written on card and bank statements', () => {
    expect(spend('ICA NARA EXEMPEL,EXEMPELSTAD,SE').category).toBe('groceries')
    expect(spend('K*COOP KONSUM').category).toBe('groceries')
    expect(spend('Willys Hemma').category).toBe('groceries')
    expect(spend('SYSTEMBOLAGET 0123').category).toBe('groceries')
    expect(spend('Foodora').category).toBe('restaurants')
    expect(spend('PIZZERIA EXEMPEL').category).toBe('restaurants')
    expect(spend('SL').category).toBe('transport')
    expect(spend('Q*EXEMPELTRAFIKSKOLA').category).toBe('transport')
    expect(spend('SPOTIFY P1234ABCD').category).toBe('subscriptions')
    expect(spend('NETFLIX.COM,LOS GATOS,US').category).toBe('subscriptions')
    expect(spend('WWW.ALIEXPRESS.COM').category).toBe('shopping')
    expect(spend('HM.COM').category).toBe('shopping')
    expect(spend('Telia Sverige').category).toBe('utilities')
    expect(spend('Hyresavi mars').category).toBe('housing')
    expect(spend('APOTEK HJARTAT').category).toBe('health')
    expect(spend('Ryanair').category).toBe('travel')
    expect(spend('Steam purchase').category).toBe('leisure')
    expect(spend('Kortavgift').category).toBe('fees')
  })

  it('matches whole words only', () => {
    expect(spend('MUSICA EXEMPEL').category).toBe('unclassified')
    expect(spend('Slottet').category).toBe('unclassified')
    expect(spend('Swish till Exempel Person').category).toBe('unclassified')
  })

  it('takes tax, own transfers, investments and salary out of spending', () => {
    expect(spend('Skatteverket')).toMatchObject({ flowType: 'tax', category: null, ruleId: 'tax' })
    expect(classifyImported({ flowType: 'income', amount: '1200', description: 'Återbetalning skatt' }).flowType).toBe('tax')
    expect(spend('Avanza Bank').flowType).toBe('transfer')
    expect(spend('Fondsparande').flowType).toBe('transfer')
    expect(spend('ICA Banken').flowType).toBe('transfer')
    expect(classifyImported({ flowType: 'income', amount: '500', description: 'Insättning från Nordnet' }).flowType).toBe('transfer')
    expect(classifyImported({ flowType: 'income', amount: '25000', description: 'LÖN EXEMPELBOLAGET' })).toMatchObject({ flowType: 'income', ruleId: 'salary' })
    expect(isSalaryText('Lön december')).toBe(true)
    expect(isSalaryText('Salary')).toBe(true)
    expect(isSalaryText('Swish från Exempel')).toBe(false)
  })

  it('uses the counterparty as well as the description', () => {
    expect(classifyImported({ flowType: 'spending', amount: '-50', description: 'Kortköp', counterparty: 'Circle K' }).category).toBe('transport')
  })

  it('does not categorise money coming in, and leaves other flows alone', () => {
    expect(classifyImported({ flowType: 'income', amount: '100', description: 'ICA' })).toEqual({ flowType: 'income', category: null })
    expect(classifyImported({ flowType: 'transfer', amount: '-100', description: 'ICA' })).toEqual({ flowType: 'transfer', category: null })
    expect(classifyImported({ flowType: 'fee', amount: '-5', description: 'Avgift' })).toEqual({ flowType: 'fee', category: 'fees' })
    expect(classifyImported({ flowType: 'spending', amount: '-5', description: 'Okänd', category: 'housing' }).category).toBe('housing')
  })

  it('is valid data: every rule has patterns and a known category', () => {
    expect(spendingRules.length).toBeGreaterThan(10)
    for (const rule of spendingRules) {
      expect(rule.match.length).toBeGreaterThan(0)
      if (rule.category) expect(spendingCategories).toContain(rule.category)
    }
    expect(matchSpendingRule('', 'out')).toBeUndefined()
  })

  it('fills the cash-flow categories once applied', () => {
    const base = { accountId: 'a', currency: 'SEK' }
    const rows = [
      { id: '1', effectiveDate: '2025-01-03', amount: '-400', description: 'ICA NARA' },
      { id: '2', effectiveDate: '2025-01-04', amount: '-129', description: 'SPOTIFY' },
      { id: '3', effectiveDate: '2025-01-05', amount: '-2000', description: 'Avanza Bank' },
      { id: '4', effectiveDate: '2025-01-25', amount: '25000', description: 'Lön' },
    ]
    const movements: Movement[] = rows.map((r) => {
      const c = classifyImported({ flowType: Number(r.amount) < 0 ? 'spending' : 'income', amount: r.amount, description: r.description })
      return { ...base, id: r.id, effectiveDate: r.effectiveDate, amount: r.amount, flowType: c.flowType as Movement['flowType'], ...(c.category ? { category: c.category } : {}) }
    })
    const [month] = cashFlow({ movements, from: '2025-01', to: '2025-01', coverage: 'assumeComplete' })
    expect(month!.consumption).toBe('529')
    expect(month!.byCategory.groceries).toBe('400')
    expect(month!.byCategory.subscriptions).toBe('129')
    expect(month!.income).toBe('25000')
  })
})

describe('own rules (D-0033)', () => {
  const own = withOwnRules([
    { id: 'r1', category: 'leisure', match: ['Swish till Exempel Klubb'] },
    { id: 'r2', flow: 'transfer', match: ['exempel sparbolag'] },
    // Takes precedence over the built-in grocery rule for this one shop.
    { id: 'r3', category: 'restaurants', match: ['ICA Nara Exempelkiosk'] },
    { id: 'r4', category: 'shopping', match: ['bg * * exempelbutik'] },
    { id: 'bad', category: 'shopping', match: ['  —  '] },
  ])

  it('are tried before the built-in rules, on the same folded text', () => {
    expect(classifyImported({ flowType: 'spending', amount: '-200', description: 'Swish till Exempel Klubb' }, own))
      .toEqual({ flowType: 'spending', category: 'leisure', ruleId: 'r1' })
    expect(classifyImported({ flowType: 'spending', amount: '-200', description: 'Överföring', counterparty: 'Exempel Sparbolag AB' }, own))
      .toMatchObject({ flowType: 'transfer', category: null, ruleId: 'r2' })
    expect(classifyImported({ flowType: 'spending', amount: '-50', description: 'ICA NÄRA EXEMPELKIOSK' }, own).category).toBe('restaurants')
    expect(classifyImported({ flowType: 'spending', amount: '-50', description: 'ICA NÄRA ANNANSTAD' }, own).category).toBe('groceries')
    expect(classifyImported({ flowType: 'spending', amount: '-75', description: 'BG 1234-5678 EXEMPELBUTIK' }, own).category).toBe('shopping')
    // A category rule is for money going out; income is left alone.
    expect(classifyImported({ flowType: 'income', amount: '200', description: 'Swish till Exempel Klubb' }, own).flowType).toBe('income')
    // Without own rules nothing changes.
    expect(classifyImported({ flowType: 'spending', amount: '-200', description: 'Swish till Exempel Klubb' }).category).toBe('unclassified')
  })

  it('skip a rule without a usable pattern, and fold patterns like the text', () => {
    expect(own).toHaveLength(spendingRules.length + 4)
    expect(foldPattern('  Café  Exempel*, AB ')).toBe('cafe exempel* ab')
    expect(foldPattern(' — ')).toBe('')
  })
})
