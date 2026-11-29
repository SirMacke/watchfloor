// Writes the synthetic PDF statement fixtures. Every name, account number and amount is invented; the layouts copy
// the banks' column order and wording only. Run: npx tsx test/named/fixtures/generate-pdf.ts (from packages/importers)
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import type { PDFFont } from 'pdf-lib'

const dir = import.meta.dirname

/** A text run: left-aligned at `x`, or right-aligned to `right`. */
interface Run { text: string; x?: number; right?: number; y: number; size?: number }
type Page = Run[]

async function writePdf(name: string, pages: Page[]): Promise<void> {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const font: PDFFont = await doc.embedFont(StandardFonts.Helvetica)
  for (const runs of pages) {
    const page = doc.addPage([595, 842])
    for (const r of runs) {
      const size = r.size ?? 9
      const x = r.right !== undefined ? r.right - font.widthOfTextAtSize(r.text, size) : r.x ?? 0
      page.drawText(r.text, { x, y: r.y, size, font })
    }
  }
  writeFileSync(join(dir, name), await doc.save({ useObjectStreams: false }))
}

/** Swedish amount from öre: -123450 → `-1 234,50`. */
function sek(ore: number): string {
  const sign = ore < 0 ? '-' : ''
  const abs = Math.abs(ore)
  const kr = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/gu, ' ')
  return `${sign}${kr},${String(abs % 100).padStart(2, '0')}`
}

interface Tx { date: string; text: string; ore: number; other?: string; type?: string }
/** Running balances, oldest first. */
function withBalances(opening: number, txs: Tx[]): (Tx & { balance: number })[] {
  let balance = opening
  return txs.map((t) => ({ ...t, balance: (balance += t.ore) }))
}
const chunk = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size))

// ─── Skandia ─────────────────────────────────────────────────────────────────

const skandiaMain = withBalances(1_000_000, [
  { date: '2025-01-02', text: 'Insättning Exempelbolaget AB', ore: 2_500_000 },
  { date: '2025-01-03', text: 'Kortköp ICA SUPERMARKET EXEMPEL', ore: -123_450 },
  { date: '2025-01-05', text: 'Swish till Exempel Person', ore: -25_000 },
  { date: '2025-01-05', text: 'Swish till Exempel Person', ore: -25_000 },
  { date: '2025-01-10', text: 'Överföring 9150-000.000-2', ore: -500_000 },
  { date: '2025-01-15', text: 'BG 5555-5555 Exempel Energi AB', ore: -89_900 },
  { date: '2025-01-20', text: 'SPOTIFY P1234ABCD', ore: -12_900 },
  { date: '2025-01-25', text: 'Skatteverket', ore: -150_000 },
  { date: '2025-01-28', text: 'Återbet. dubbel debitering', ore: 12_900 },
  { date: '2025-02-01', text: 'Avanza Bank', ore: -200_000 },
  { date: '2025-02-14', text: 'Swish från Exempel 3', ore: 1_245_000 },
  { date: '2025-02-25', text: 'Insättning Exempelbolaget AB', ore: 2_500_000 },
  { date: '2025-03-03', text: 'Kortavgift', ore: -2_500 },
  { date: '2025-03-31', text: 'Ränta', ore: 123 },
])

function skandiaPages(account: string, rows: ReturnType<typeof withBalances>, saldo: number, options: { textRuns?: boolean; quirks?: boolean } = {}): Page[] {
  const newestFirst = [...rows].reverse()
  const header: Page = [
    { text: '2025-04-02', x: 57, y: 776 },
    { text: 'Testa Testsson', x: 57, y: 714 }, { text: 'Exempelgatan 1', x: 57, y: 701 }, { text: '111 11 Exempelstad', x: 57, y: 688 },
    { text: 'Kontoutdrag 2025-01-01 - 2025-03-31', x: 57, y: 580, size: 12 },
    { text: 'Innehavare', x: 57, y: 550 }, { text: 'Personnummer', x: 156, y: 550 }, { text: 'Konto', x: 249, y: 550 },
    { text: 'Valuta', x: 343, y: 550 }, { text: 'Saldo', x: 440, y: 550 }, { text: 'Tillgängligt', x: 500, y: 550 },
    { text: 'T Testsson', x: 57, y: 536 }, { text: '19000101-0000', x: 156, y: 536 }, { text: account, x: 249, y: 536 },
    { text: 'SEK', x: 343, y: 536 }, { text: sek(saldo), right: 465, y: 536 }, { text: sek(saldo), right: 550, y: 536 },
  ]
  const columns = (y: number): Page => [
    { text: 'Bokf.datum', x: 57, y }, { text: 'Beskrivning', x: 156, y }, { text: 'Belopp', right: 465, y }, { text: 'Saldo', right: 550, y },
  ]
  if (!rows.length) return [[...header, { text: 'Det finns inga transaktioner för perioden.', x: 57, y: 511 }]]
  const pages = chunk(newestFirst, 8)
  return pages.map((part, p) => {
    const top = p === 0 ? 510 : 771
    const runs: Page = [...(p === 0 ? header : []), ...columns(top)]
    part.forEach((r, i) => {
      const y = top - 13 * (i + 1)
      if (options.textRuns) {
        runs.push({ text: `${r.date} ${r.text} ${sek(r.ore)} ${sek(r.balance)}`, x: 57, y })
        return
      }
      runs.push({ text: r.date, x: 57, y }, { text: r.text, x: 156, y })
      if (options.quirks && r.text === 'SPOTIFY P1234ABCD') {
        // One run holding the amount and the balance.
        runs.push({ text: `${sek(r.ore)} ${sek(r.balance)}`, right: 550, y })
      } else {
        // The amount column drifts right on one row (a misaligned layout extraction).
        runs.push({ text: sek(r.ore), right: options.quirks && r.text === 'Kortavgift' ? 492 : 465, y }, { text: sek(r.balance), right: 550, y })
      }
    })
    if (options.quirks && p === 0) runs.push({ text: '2025-02-30', x: 57, y: top - 13 * 9 }, { text: 'Felaktigt datum', x: 156, y: top - 13 * 9 },
      { text: '0,00', right: 465, y: top - 13 * 9 }, { text: sek(part.at(-1)!.balance - part.at(-1)!.ore), right: 550, y: top - 13 * 9 })
    runs.push({ text: `Sid ${p + 1}(${pages.length})`, x: 57, y: 14 }, { text: 'Exempelbank Aktiebolag (publ)', x: 462, y: 31 })
    return runs
  })
}

// The invalid row sits between the last row of page 1 and the first of page 2 and changes nothing (0,00).
await writePdf('skandia-statement.pdf', skandiaPages('9150-000.000-1', skandiaMain, skandiaMain.at(-1)!.balance + 50_000, { quirks: true }))
await writePdf('skandia-statement-text.pdf', skandiaPages('9150-000.000-1', skandiaMain, skandiaMain.at(-1)!.balance + 50_000, { textRuns: true }))
await writePdf('skandia-sparkonto.pdf', skandiaPages('9150-000.000-2', withBalances(0, [
  { date: '2025-01-10', text: 'Överföring 9150-000.000-1', ore: 500_000 },
  { date: '2025-03-31', text: 'Ränta', ore: 200 },
]), 500_200))
await writePdf('skandia-empty.pdf', skandiaPages('9150-000.000-3', [], 0))

// ─── Northmill ───────────────────────────────────────────────────────────────

function northmillPages(kind: 'person' | 'spar', account: string, rows: ReturnType<typeof withBalances>, saldo: number): Page[] {
  const kr = (ore: number) => `${sek(ore)} kr`
  const head: Page = kind === 'person'
    ? [
        { text: 'Northmill Bank AB', x: 57, y: 799, size: 11 }, { text: 'Kontoutdrag', x: 298, y: 799, size: 11 },
        { text: 'Exempelgatan 2', x: 57, y: 782 }, { text: 'Utskriftsdatum: 2025-04-02', x: 298, y: 782 },
        { text: 'Kundinformation', x: 57, y: 698 }, { text: 'Kontoinformation', x: 298, y: 698 },
        { text: 'Testa Testsson', x: 57, y: 685 }, { text: 'Saldo:', x: 298, y: 685 }, { text: kr(saldo), right: 538, y: 685 },
        { text: 'Personnummer:', x: 298, y: 672 }, { text: '190001010000', right: 538, y: 672 },
        { text: 'Kontonummer:', x: 298, y: 660 }, { text: account, right: 538, y: 660 },
        { text: 'Kontotransaktioner', x: 57, y: 585, size: 11 }, { text: '(Från 2025-01-01 till 2025-03-31)', x: 148, y: 585 },
      ]
    : [
        { text: 'Kontoutdrag', x: 298, y: 796, size: 11 }, { text: 'Utskriftsdatum: 2025-04-02', x: 298, y: 783 },
        { text: 'Kundinformation', x: 48, y: 723 }, { text: 'Kontoinformation', x: 298, y: 723 },
        { text: 'Rörligt sparkonto öppnades:', x: 298, y: 708 }, { text: '2024-12-20', right: 548, y: 708 },
        { text: 'Saldo - Rörligt sparkonto:', x: 298, y: 695 }, { text: kr(saldo), right: 548, y: 695 },
        { text: 'Saldo - Fasträntekonto(n):', x: 298, y: 682 }, { text: kr(0), right: 548, y: 682 },
        { text: 'Personnummer:', x: 48, y: 643 }, { text: '190001010000', x: 148, y: 643 },
        { text: 'Kontonummer:', x: 298, y: 643 }, { text: account, right: 548, y: 643 },
        { text: 'Kontotransaktioner', x: 48, y: 581, size: 11 },
      ]
  if (!rows.length) return [head]
  const pages = chunk([...rows].reverse(), 5)
  return pages.map((part, p) => {
    const top = p === 0 ? 505 : 661
    const runs: Page = [...(p === 0 ? head : [{ text: 'Kontoutdrag', x: 298, y: 799, size: 11 }]),
      { text: 'Datum', x: 85, y: top }, { text: 'Transaktion', x: 170, y: top }, { text: 'Belopp', x: 340, y: top }, { text: 'Saldo', right: 510, y: top }]
    part.forEach((r, i) => {
      const y = top - 28 * (i + 1)
      runs.push({ text: r.date, x: 85, y }, { text: r.text, x: 170, y })
      if (r.text === 'Insättning med Swish') runs.push({ text: `${sek(r.ore).replace(/ /gu, '')}kr ${sek(r.balance).replace(/ /gu, '')}kr`, x: 340, y })
      else runs.push({ text: kr(r.ore), x: 340, y }, { text: kr(r.balance), right: 510, y })
    })
    runs.push({ text: `Sida ${p + 1}/${pages.length}`, x: 507, y: 30 })
    return runs
  })
}

await writePdf('northmill-personkonto.pdf', northmillPages('person', '9999-0000001', withBalances(194_571, [
  { date: '2025-01-04', text: 'WWW.EXEMPELBUTIK.SE', ore: -34_900 },
  { date: '2025-01-09', text: 'Foodora', ore: -18_900 },
  { date: '2025-01-12', text: 'Cashback', ore: 1_000 },
  { date: '2025-02-01', text: '9999-0000002', ore: -100_000 },
  { date: '2025-02-28', text: 'Ränta', ore: 51 },
  { date: '2025-03-15', text: 'Insättning med Swish', ore: 900_000 },
]), 0))
await writePdf('northmill-sparkonto.pdf', northmillPages('spar', '9999 0000002', withBalances(0, [
  { date: '2025-02-01', text: 'Överföring', ore: 100_000 },
  { date: '2025-03-31', text: 'Kapitalisering av ränta', ore: 1_500 },
  { date: '2025-03-31', text: 'Skatt', ore: -300 },
]), 101_200))
await writePdf('northmill-empty.pdf', northmillPages('person', '9999-0000003', [], 0))

// ─── Froda and Fedelta ───────────────────────────────────────────────────────

function savingsPages(provider: 'froda' | 'fedelta', account: string, rows: ReturnType<typeof withBalances>, saldo: number): Page[] {
  const k = provider === 'fedelta' ? (t: string) => t.replace(/^(\p{L})/u, '$1 ') : (t: string) => t
  const kr = (ore: number) => `${sek(ore)} kr`
  const runs: Page = [
    { text: 'Skapat: 2025-04-02 10:00', x: 403, y: 735 },
    { text: 'Testa Testsson', x: 66, y: 685 }, { text: '111 11 Exempelstad', x: 66, y: 672 },
    { text: k('Kontoutdrag'), x: 64, y: 612, size: 14 }, { text: 'Belopp är uttryckta i svenska kronor (kr).', x: 64, y: 594 },
    { text: 'Sparform:', x: 63, y: 549 }, { text: provider === 'froda' ? 'Froda Sparkonto' : 'Sparkonto Rörligt', right: 537, y: 549 },
    { text: 'Kontonummer:', x: 63, y: 527 }, { text: account, right: 537, y: 528 },
    { text: 'Aktuell räntesats:', x: 63, y: 506 }, { text: '3,00%', right: 537, y: 506 },
    { text: 'Saldo:', x: 63, y: 483 }, { text: kr(saldo), right: 537, y: 483 },
    { text: 'Kontot öppnades:', x: 63, y: 460 }, { text: '2025-01-02', right: 537, y: 461 },
    { text: 'Kontohändelser under perioden 2025-01-01 - 2025-03-31:', x: 63, y: 417 },
    { text: 'Datum', x: 63, y: 385 }, { text: k('Transaktionstyp'), x: 148, y: 385 }, { text: k('Meddelande'), x: 279, y: 385 },
    { text: 'Belopp', right: 422, y: 385 }, { text: 'Saldo', right: 507, y: 385 },
  ]
  ;[...rows].reverse().forEach((r, i) => {
    const y = 366 - 19 * i
    runs.push({ text: r.date, x: 63, y }, { text: r.type!, x: 148, y }, { text: kr(r.ore), right: 433, y }, { text: kr(r.balance), right: 519, y })
    if (r.other) runs.push({ text: r.other, x: 279, y })
  })
  runs.push(provider === 'froda'
    ? { text: 'Froda AB   Exempelvägen 1   Org.nr 000000-0000   info@example.invalid', x: 63, y: 43 }
    : { text: 'Fedelta Finance A B | 000000-0000 | Exempelgatan 3 | www.example.invalid', x: 71, y: 74 })
  return [runs]
}

await writePdf('froda-statement.pdf', savingsPages('froda', '1000001', withBalances(0, [
  { date: '2025-01-03', type: 'Insättning', other: 'Från 9999-0000001', text: '', ore: 2_000_000 },
  { date: '2025-02-01', type: 'Bonus', text: '', ore: 500 },
  { date: '2025-03-31', type: 'Ränta', text: '', ore: 1_500 },
  { date: '2025-03-31', type: 'Uttag', other: 'Till 9999-0000001', text: '', ore: -1_000_000 },
]), 1_002_000))
await writePdf('fedelta-statement.pdf', savingsPages('fedelta', '20000001', [], 0))

// ─── Länsförsäkringar ────────────────────────────────────────────────────────

const lfRows = withBalances(100_000, [
  { date: '2025-01-02', other: '2025-01-01', text: 'LÖN EXEMPELBOLAGET', ore: 2_000_000, type: 'Insättning' },
  { date: '2025-01-03', other: '2025-01-02', text: 'ICA NARA EXEMPEL,EXEMPELSTAD,SE', ore: -45_670, type: 'Kortköp' },
  { date: '2025-01-07', other: '2025-01-07', text: 'Testa Testsson', ore: -300_000, type: 'Överföring' },
  { date: '2025-01-20', other: '2025-01-18', text: 'NETFLIX.COM,LOS GATOS,US', ore: -12_900, type: 'Kortköp' },
  { date: '2025-02-03', other: '2025-02-03', text: 'Swish Exempel Person', ore: -10_000, type: 'Swish till' },
  { date: '2025-02-12', other: '2025-02-12', text: 'SKATTEVERKET', ore: 120_000, type: 'Insättning' },
])

function lfKontoutdrag(rows: typeof lfRows): Page[] {
  const runs: Page = [
    { text: 'Kontoutdrag', x: 338, y: 790, size: 12 }, { text: 'Utskriftsdatum', x: 500, y: 790 },
    { text: 'Privatkonto', x: 338, y: 777 }, { text: '2025-04-02', x: 500, y: 777 }, { text: 'Sid 1 (1)', x: 500, y: 763 },
    { text: 'Testa Testsson', x: 91, y: 740 },
    { text: 'Kontonummer:', x: 65, y: 683 }, { text: '90250000001', x: 158, y: 683 },
    { text: 'Saldo på kontot', x: 63, y: 601 }, { text: '2025-01-01', x: 140, y: 601 }, { text: sek(100_000), right: 393, y: 601 }, { text: 'SEK', x: 400, y: 601 },
    { text: 'Saldo på kontot', x: 63, y: 589 }, { text: '2025-03-31', x: 140, y: 589 }, { text: sek(rows.at(-1)!.balance), right: 393, y: 589 }, { text: 'SEK', x: 400, y: 589 },
    { text: 'Intjänad ränta, inte utbetald', x: 63, y: 577 }, { text: '0,00', right: 393, y: 577 }, { text: 'SEK', x: 400, y: 577 },
    { text: 'Räntehändelser under perioden', x: 65, y: 528 }, { text: 'Datum', x: 186, y: 516 }, { text: 'Räntesats', x: 245, y: 516 },
    { text: 'Privatkonto', x: 65, y: 503 }, { text: '2025-01-01', x: 186, y: 503 }, { text: '0,00 %', x: 257, y: 503 },
    { text: 'Transaktioner under perioden', x: 65, y: 458 },
    { text: 'Datum', x: 65, y: 446 }, { text: 'Datum', x: 122, y: 446 }, { text: 'Beskrivning', x: 186, y: 446 },
    { text: 'Insättning / Uttag', x: 414, y: 446 }, { text: 'Saldo på kontot', x: 508, y: 446 },
    { text: 'bokföring', x: 65, y: 435 }, { text: 'transaktion', x: 122, y: 435 }, { text: 'i SEK', x: 460, y: 435 }, { text: 'i SEK', x: 546, y: 435 },
    { text: 'Ingående saldo', x: 186, y: 421 }, { text: sek(100_000), right: 569, y: 421 },
  ]
  let y = 421
  for (const r of rows) {
    y -= 14
    runs.push({ text: r.date, x: 65, y }, { text: r.other!, x: 122, y }, { text: r.text, x: 186, y }, { text: sek(r.ore), right: 483, y }, { text: sek(r.balance), right: 569, y })
    if (r.text.startsWith('ICA')) { y -= 13; runs.push({ text: 'Referens 1234567890', x: 186, y }) }
  }
  return [runs]
}

function lfHistorik(rows: typeof lfRows): Page[] {
  const runs: Page = [
    { text: '4/2/25, 10:00 AM', x: 24, y: 819, size: 7 }, { text: 'Länsförsäkringar', x: 313, y: 819, size: 7 },
    { text: 'Transaktionshistorik', x: 44, y: 799, size: 12 },
    { text: 'Kontonummer:', x: 44, y: 781 }, { text: '90250000001', x: 140, y: 781 }, { text: 'Tillgängligt belopp:', x: 224, y: 781 }, { text: '0', x: 344, y: 781 },
    { text: 'Kontonamn:', x: 44, y: 768 }, { text: 'Privat', x: 140, y: 768 }, { text: 'Saldo:', x: 224, y: 768 }, { text: '0', x: 344, y: 768 },
    { text: 'Belopp från:', x: 44, y: 754 }, { text: 'Datum från:', x: 224, y: 754 }, { text: '2025-01-01', x: 344, y: 754 },
    { text: 'Belopp till:', x: 44, y: 741 }, { text: 'Datum till:', x: 224, y: 741 }, { text: '2025-02-28', x: 344, y: 741 },
    { text: 'Bokföring', x: 44, y: 719 }, { text: 'Transaktion', x: 116, y: 719 }, { text: 'Transaktionstyp', x: 193, y: 719 },
    { text: 'Meddelande', x: 342, y: 719 }, { text: 'Belopp', right: 505, y: 719 }, { text: 'Saldo', right: 568, y: 719 },
  ]
  // Newest first, worded by type and message.
  ;[...rows].reverse().forEach((r, i) => {
    const y = 704 - 15 * i
    runs.push({ text: r.date, x: 44, y }, { text: r.other!, x: 116, y }, { text: r.type!, x: 193, y }, { text: r.text.split(',')[0]!, x: 342, y },
      { text: sek(r.ore), right: 505, y }, { text: sek(r.balance), right: 568, y })
  })
  runs.push({ text: 'https://example.invalid/account/transactions', x: 24, y: 16, size: 7 }, { text: '1/1', x: 560, y: 16, size: 7 })
  return [runs]
}

await writePdf('lansforsakringar-kontoutdrag.pdf', lfKontoutdrag(lfRows))
// The internet bank's printout of the same account: its rows overlap the statement above and are imported once.
await writePdf('lansforsakringar-historik.pdf', lfHistorik(lfRows.slice(0, 5)))
