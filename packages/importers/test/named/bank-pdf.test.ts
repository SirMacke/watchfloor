import { describe, expect, it } from 'vitest'
import {
  ImportParseError, NAMED_FORMATS, NAMED_FORMAT_INFO, detectNamedFile, linesFromItems, looksLikePdf, readPdfText, runNamedImport,
  settleRows, statementRows, swedishAmount, swedishBankFlow, wholeMonths,
} from '../../src/index.js'
import type { ImportWarning, NamedMovementCandidate, NamedRun } from '../../src/index.js'
import { fixture, movements, observations } from './helpers.js'

const file = (name: string) => ({ fileName: name, bytes: fixture(name) })
const run = (format: Parameters<typeof runNamedImport>[0], names: string[], ownNames?: string[]) =>
  runNamedImport(format, names.map(file), ownNames ? { ownNames } : {})
const byText = (r: NamedRun, text: string) => movements(r.result).filter((m) => m.description.includes(text))
const one = (r: NamedRun, text: string): NamedMovementCandidate => {
  const hits = byText(r, text)
  expect(hits, text).toHaveLength(1)
  return hits[0]!
}

describe('PDF statement detection', () => {
  const expected: Record<string, string> = {
    'skandia-statement.pdf': 'skandia-statement', 'skandia-statement-text.pdf': 'skandia-statement',
    'skandia-sparkonto.pdf': 'skandia-statement', 'skandia-empty.pdf': 'skandia-statement',
    'northmill-personkonto.pdf': 'northmill-statement', 'northmill-sparkonto.pdf': 'northmill-statement', 'northmill-empty.pdf': 'northmill-statement',
    'froda-statement.pdf': 'froda-statement', 'fedelta-statement.pdf': 'fedelta-statement',
    'lansforsakringar-kontoutdrag.pdf': 'lansforsakringar-statement', 'lansforsakringar-historik.pdf': 'lansforsakringar-statement',
  }

  it('recognises each statement from the text of its first page', async () => {
    for (const [name, format] of Object.entries(expected)) {
      const detected = await detectNamedFile(file(name))
      expect([name, detected.format, detected.container]).toEqual([name, format, 'pdf'])
    }
  })

  it('registers the formats for the wizard', () => {
    for (const id of ['skandia-statement', 'northmill-statement', 'lansforsakringar-statement', 'froda-statement', 'fedelta-statement'] as const) {
      expect(NAMED_FORMATS).toContain(id)
      expect(NAMED_FORMAT_INFO[id].label).toMatch(/PDF/u)
    }
  })

  it('leaves CSV files alone and refuses a file that is not a PDF', async () => {
    expect((await detectNamedFile(file('revolut-SEK.csv'))).container).toBe('csv')
    expect(looksLikePdf(fixture('skandia-statement.pdf'))).toBe(true)
    expect(looksLikePdf(fixture('revolut-SEK.csv'))).toBe(false)
    await expect(readPdfText(fixture('revolut-SEK.csv'))).rejects.toThrow(ImportParseError)
    await expect(run('skandia-statement', ['revolut-SEK.csv'])).rejects.toThrow(/is a PDF file/u)
  })

  it('reports a damaged PDF as a parse error', async () => {
    const bytes = fixture('skandia-statement.pdf').slice(0, 400)
    await expect(readPdfText(bytes)).rejects.toThrow(ImportParseError)
  })

  it('refuses a statement of another bank', async () => {
    await expect(run('skandia-statement', ['northmill-personkonto.pdf'])).rejects.toThrow(/not a Skandia statement/u)
    await expect(run('froda-statement', ['lansforsakringar-kontoutdrag.pdf'])).rejects.toThrow(/not a Froda or Fedelta/u)
  })
})

describe('Skandia statement', () => {
  it('reads every row oldest first with the running balance', async () => {
    const r = await run('skandia-statement', ['skandia-statement.pdf'])
    const m = movements(r.result)
    expect(m).toHaveLength(14)
    expect(m.map((x) => x.date)).toEqual([...m.map((x) => x.date)].sort())
    expect(m[0]).toMatchObject({ accountRef: 'skandia:91500000001', date: '2025-01-02', amount: '25000', balanceAfter: '35000', currency: 'SEK' })
    expect(one(r, 'ICA SUPERMARKET')).toMatchObject({ amount: '-1234.5', balanceAfter: '33765.5', flowType: 'payment', flowTypeHint: 'spending' })
    expect(r.sources).toEqual([expect.objectContaining({ key: 'skandia:91500000001', label: 'Skandia 9150-000.000-1', rows: 28 })])
  })

  it('reads a misaligned amount and an amount and balance printed as one run', async () => {
    const r = await run('skandia-statement', ['skandia-statement.pdf'])
    expect(one(r, 'Kortavgift')).toMatchObject({ amount: '-25', flowType: 'fee' })
    expect(one(r, 'SPOTIFY')).toMatchObject({ amount: '-129', balanceAfter: '27237.5' })
  })

  it('classifies bank texts without a type column', async () => {
    const r = await run('skandia-statement', ['skandia-statement.pdf'])
    expect(one(r, 'Skatteverket').flowType).toBe('tax')
    expect(one(r, 'Återbet.').flowType).toBe('refund')
    expect(one(r, 'Ränta').flowType).toBe('interest')
    expect(one(r, 'Överföring')).toMatchObject({ flowType: 'withdrawal', transferHint: { direction: 'out', confidence: 'medium' } })
    expect(one(r, 'Swish från').flowTypeHint).toBe('income')
    expect(byText(r, 'Insättning Exempelbolaget').map((m) => m.flowTypeHint)).toEqual(['income', 'income'])
  })

  it('warns about a bad row and keeps the others', async () => {
    const r = await run('skandia-statement', ['skandia-statement.pdf'])
    expect(r.result.warnings).toEqual([expect.objectContaining({ code: 'invalid-row', message: expect.stringMatching(/Invalid date "2025-02-30"/u) })])
  })

  it('keeps two identical rows apart and fingerprints stably', async () => {
    const a = await run('skandia-statement', ['skandia-statement.pdf'])
    const b = await run('skandia-statement', ['skandia-statement.pdf'])
    const swish = byText(a, 'Swish till Exempel Person')
    expect(swish).toHaveLength(2)
    expect(new Set(swish.map((m) => m.fingerprint)).size).toBe(2)
    expect(movements(b.result).map((m) => m.fingerprint)).toEqual(movements(a.result).map((m) => m.fingerprint))
  })

  it('reads rows extracted as one run of text the same way, settling an ambiguous amount by the balance', async () => {
    const cells = await run('skandia-statement', ['skandia-statement.pdf'])
    const text = await run('skandia-statement', ['skandia-statement-text.pdf'])
    const pick = (r: NamedRun) => movements(r.result).map((m) => [m.date, m.amount, m.balanceAfter, m.fingerprint])
    expect(pick(text)).toEqual(pick(cells))
    // `Swish från Exempel 3 12 450,00 …`: `450,00` would also read as an amount; the balance says 12 450,00.
    expect(one(text, 'Swish från Exempel 3')).toMatchObject({ amount: '12450', description: 'Swish från Exempel 3' })
    expect(text.result.warnings.filter((w) => w.code === 'balance-break')).toEqual([])
  })

  it('gives end-of-day balances and the printed balance on the print date', async () => {
    const r = await run('skandia-statement', ['skandia-statement.pdf'])
    const o = observations(r.result)
    expect(o.find((x) => x.effectiveDate === '2025-01-05')).toMatchObject({ amount: '33265.5', scope: 'pocket', unit: 'SEK' })
    expect(o.find((x) => x.effectiveDate === '2025-04-02')?.amount).toBe('61792.73')
  })

  it('pairs a transfer between two accounts in one import and reads an empty statement', async () => {
    const r = await run('skandia-statement', ['skandia-statement.pdf', 'skandia-sparkonto.pdf', 'skandia-empty.pdf'])
    expect(r.sources.map((s) => s.key)).toEqual(['skandia:91500000001', 'skandia:91500000002', 'skandia:91500000003'])
    const out = one(r, 'Överföring 9150-000.000-2')
    const into = one(r, 'Överföring 9150-000.000-1')
    expect(out.transferGroupHint).toBeDefined()
    expect(into.transferGroupHint).toBe(out.transferGroupHint)
    expect(observations(r.result).filter((o) => o.accountRef === 'skandia:91500000003')).toEqual([
      expect.objectContaining({ effectiveDate: '2025-04-02', amount: '0' }),
    ])
  })

  it('lists the whole months each statement covers', async () => {
    const r = await run('skandia-statement', ['skandia-statement.pdf', 'skandia-empty.pdf'])
    expect(r.coverage).toEqual([
      { accountRef: 'skandia:91500000001', from: '2025-01-01', to: '2025-03-31' },
      { accountRef: 'skandia:91500000003', from: '2025-01-01', to: '2025-03-31' },
    ])
    expect(wholeMonths('2025-01-15', '2025-03-31')).toEqual({ from: '2025-02-01', to: '2025-03-31' })
    expect(wholeMonths('2024-01-01', '2024-02-28')).toEqual({ from: '2024-01-01', to: '2024-01-31' })
    expect(wholeMonths('2024-01-01', '2024-02-29')).toEqual({ from: '2024-01-01', to: '2024-02-29' })
    expect(wholeMonths('2025-11-01', '2025-11-29')).toBeUndefined()
  })

  it('imports a row once when two statements overlap', async () => {
    const r = await run('skandia-statement', ['skandia-statement.pdf', 'skandia-statement-text.pdf'])
    expect(movements(r.result)).toHaveLength(14)
    expect(r.result.warnings.map((w) => w.code)).toContain('overlap')
  })

  it('treats a row naming the owner as an own transfer', async () => {
    const r = await run('skandia-statement', ['skandia-statement.pdf'], ['Exempel Person'])
    expect(byText(r, 'Swish till Exempel Person').map((m) => m.flowType)).toEqual(['withdrawal', 'withdrawal'])
  })
})

describe('Northmill statement', () => {
  it('reads the card account, including amounts written without spaces', async () => {
    const r = await run('northmill-statement', ['northmill-personkonto.pdf'])
    expect(r.sources).toEqual([expect.objectContaining({ key: 'northmill:99990000001', label: 'Northmill Personkonto 9999-0000001' })])
    expect(one(r, 'Insättning med Swish')).toMatchObject({ amount: '9000', balanceAfter: '9418.22', flowType: 'payment', flowTypeHint: 'income' })
    expect(one(r, 'Foodora')).toMatchObject({ amount: '-189', flowTypeHint: 'spending' })
    expect(one(r, 'Cashback').flowType).toBe('refund')
    expect(one(r, '9999-0000002')).toMatchObject({ flowType: 'withdrawal', transferHint: { confidence: 'medium' } })
    // Rows exist, so the header balance (which may include a booking of the next day) is not used.
    expect(observations(r.result).map((o) => o.effectiveDate)).not.toContain('2025-04-02')
  })

  it('treats savings-account movements as own transfers', async () => {
    const r = await run('northmill-statement', ['northmill-sparkonto.pdf'])
    expect(r.sources[0]).toMatchObject({ key: 'northmill:99990000002', label: 'Northmill Rörligt sparkonto 9999 0000002' })
    expect(one(r, 'Överföring')).toMatchObject({ flowType: 'deposit', transferHint: { confidence: 'high' } })
    expect(one(r, 'Kapitalisering av ränta').flowType).toBe('interest')
    expect(one(r, 'Skatt')).toMatchObject({ flowType: 'tax', amount: '-3' })
    // Two rows on 2025-03-31: the day closes on the later one.
    expect(observations(r.result).find((o) => o.effectiveDate === '2025-03-31')?.amount).toBe('1012')
  })

  it('takes the balance of a statement without rows', async () => {
    const r = await run('northmill-statement', ['northmill-empty.pdf'])
    expect(movements(r.result)).toEqual([])
    expect(observations(r.result)).toEqual([expect.objectContaining({ accountRef: 'northmill:99990000003', effectiveDate: '2025-04-02', amount: '0' })])
  })
})

describe('Froda and Fedelta statements', () => {
  it('reads the type and message columns', async () => {
    const r = await run('froda-statement', ['froda-statement.pdf'])
    expect(r.sources).toEqual([expect.objectContaining({ key: 'froda:1000001', label: 'Froda Sparkonto 1000001' })])
    expect(one(r, 'Insättning')).toMatchObject({
      sourceType: 'Insättning', description: 'Insättning: Från 9999-0000001', amount: '20000', flowType: 'deposit',
      transferHint: { direction: 'in', confidence: 'high' },
    })
    expect(one(r, 'Uttag')).toMatchObject({ flowType: 'withdrawal', amount: '-10000' })
    expect(one(r, 'Ränta')).toMatchObject({ flowType: 'interest', amount: '15' })
    expect(one(r, 'Bonus').flowType).toBe('other')
    expect(r.result.warnings).toEqual([expect.objectContaining({ code: 'unknown-type', message: expect.stringContaining('"Bonus"') })])
    // The printed balance is dated by the creation date.
    expect(observations(r.result).find((o) => o.effectiveDate === '2025-04-02')?.amount).toBe('10020')
  })

  it('reads a Fedelta statement with split words and no rows', async () => {
    const r = await run('fedelta-statement', ['fedelta-statement.pdf'])
    expect(r.parserId).toBe('fedelta-statement')
    expect(r.sources[0]).toMatchObject({ key: 'fedelta:20000001', label: 'Fedelta Sparkonto Rörligt 20000001' })
    expect(observations(r.result)).toEqual([expect.objectContaining({ effectiveDate: '2025-04-02', amount: '0' })])
  })
})

describe('Länsförsäkringar statements', () => {
  it('reads the bank statement: booking date, continuation lines, period balances', async () => {
    const r = await run('lansforsakringar-statement', ['lansforsakringar-kontoutdrag.pdf'])
    expect(r.sources).toEqual([expect.objectContaining({ key: 'lansforsakringar:90250000001', label: 'Länsförsäkringar Privatkonto 90250000001' })])
    const m = movements(r.result)
    expect(m).toHaveLength(6)
    expect(one(r, 'ICA NARA')).toMatchObject({ date: '2025-01-03', amount: '-456.7', description: 'ICA NARA EXEMPEL,EXEMPELSTAD,SE' })
    expect(one(r, 'SKATTEVERKET')).toMatchObject({ flowType: 'tax', amount: '1200' })
    expect(r.result.warnings).toEqual([])
    const last = m.at(-1)!
    expect(observations(r.result).find((o) => o.effectiveDate === '2025-03-31')?.amount).toBe(last.balanceAfter)
  })

  it('recognises the owner by name', async () => {
    const r = await run('lansforsakringar-statement', ['lansforsakringar-kontoutdrag.pdf'], ['Testa Testsson'])
    expect(one(r, 'Testa Testsson')).toMatchObject({ flowType: 'withdrawal', transferHint: { confidence: 'high' } })
  })

  it('reads the internet-bank printout and imports rows it shares with the statement once', async () => {
    const historik = await run('lansforsakringar-statement', ['lansforsakringar-historik.pdf'])
    expect(movements(historik.result)).toHaveLength(5)
    expect(one(historik, 'Kortköp ICA NARA EXEMPEL')).toMatchObject({ sourceType: 'Kortköp', amount: '-456.7', date: '2025-01-03' })
    const both = await run('lansforsakringar-statement', ['lansforsakringar-kontoutdrag.pdf', 'lansforsakringar-historik.pdf'])
    expect(movements(both.result)).toHaveLength(6)
    expect(both.result.warnings).toEqual([expect.objectContaining({ code: 'overlap', message: expect.stringMatching(/^5 row/u) })])
  })
})

describe('PDF row reading', () => {
  const item = (x: number, y: number, str: string, width = str.length * 4) => ({ x, y, width, height: 9, str })
  const warnings = () => [] as ImportWarning[]

  it('parses Swedish amounts as printed', () => {
    expect(swedishAmount('−1 234,50 kr')).toBe('-1234.5')
    expect(swedishAmount('-24 999,33')).toBe('-24999.33')
    expect(swedishAmount('9000,00kr')).toBe('9000')
    expect(swedishAmount('27 328,70')).toBe('27328.7')
    expect(() => swedishAmount('12.50')).toThrow(ImportParseError)
  })

  it('groups items into lines and cells, joining items that touch', () => {
    const text = linesFromItems([[item(57, 500, '2025-01-02', 40), item(156, 500.6, 'ICA', 15), item(172, 500, 'NARA', 20),
      item(420, 500, '−1 234,50 kr', 45), item(500, 500, '9 000,00 kr', 40), item(57, 480, 'Sid 1')]])
    expect(text.pages[0]!.map((l) => l.cells.map((c) => c.text))).toEqual([['2025-01-02', 'ICA NARA', '−1 234,50 kr', '9 000,00 kr'], ['Sid 1']])
    const w = warnings()
    expect(statementRows(text.pages[0]!, 1, w)).toEqual([expect.objectContaining({ dates: ['2025-01-02'], description: 'ICA NARA', balance: '9000' })])
  })

  it('orders same-day rows by the balance chain and warns about a break', () => {
    const lines = linesFromItems([[
      item(57, 500, '2025-01-02 B 50,00 150,00', 120), item(57, 480, '2025-01-02 A 100,00 100,00', 120),
    ]]).pages[0]!
    const w = warnings()
    expect(settleRows(statementRows(lines, 1, w), w).map((r) => r.description)).toEqual(['A', 'B'])
    expect(w).toEqual([])
    const broken = linesFromItems([[item(57, 500, '2025-01-03 C 10,00 999,00', 120), item(57, 480, '2025-01-02 A 100,00 100,00', 120)]]).pages[0]!
    settleRows(statementRows(broken, 1, w), w)
    expect(w).toEqual([expect.objectContaining({ code: 'balance-break' })])
  })

  it('classifies common Swedish bank texts', () => {
    expect(swedishBankFlow('Kapitalisering av ränta', '5').flowType).toBe('interest')
    expect(swedishBankFlow('Preliminärskatt', '-5').flowType).toBe('tax')
    expect(swedishBankFlow('Egen överföring', '-5')).toMatchObject({ flowType: 'withdrawal', transferHint: { confidence: 'high' } })
    expect(swedishBankFlow('9999.99.999.99', '5')).toMatchObject({ flowType: 'deposit' })
    expect(swedishBankFlow('Kortköp ICA', '-5').flowType).toBe('payment')
    expect(swedishBankFlow('Fondsparande', '-5', { savings: true }).flowType).toBe('withdrawal')
  })
})
