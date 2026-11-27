/**
 * Regenerates the synthetic fixtures in this folder. Every name, number and amount is invented.
 * Run from packages/importers: `npx tsx test/fixtures/generate.ts`
 */
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import iconv from 'iconv-lite'

const here = dirname(fileURLToPath(import.meta.url))

// ---------- SIE4: Övningsbolaget Fiktiv AB (fictional) ----------

type Line = [account: string, ore: number, extra?: string]
interface Ver { date: string; text: string; lines: Line[]; raw?: string[] }

const accounts: Record<string, string> = {
  '1220': 'Inventarier och verktyg',
  '1229': 'Ackumulerade avskrivningar på inventarier',
  '1510': 'Kundfordringar',
  '1930': 'Företagskonto',
  '2081': 'Aktiekapital',
  '2091': 'Balanserad vinst eller förlust',
  '2093': 'Erhållna aktieägartillskott',
  '2099': 'Årets resultat',
  '2440': 'Leverantörsskulder',
  '2611': 'Utgående moms på försäljning inom Sverige, 25 %',
  '2641': 'Debiterad ingående moms',
  '2710': 'Personalskatt',
  '2731': 'Avräkning lagstadgade sociala avgifter',
  '3001': 'Försäljning inom Sverige, 25 % moms',
  '5010': 'Lokalhyra',
  '5420': 'Programvaror',
  '6570': 'Bankkostnader',
  '6590': 'Övriga externa tjänster',
  '7210': 'Löner till tjänstemän',
  '7510': 'Arbetsgivaravgifter',
  '7832': 'Avskrivningar på inventarier och verktyg',
  '8310': 'Ränteintäkter från omsättningstillgångar',
  '8999': 'Årets resultat',
}

const kr = (value: number) => Math.round(value * 100)
const fy1: Ver[] = [
  { date: '20241104', text: 'Inbetalning aktiekapital', lines: [['1930', kr(25000)], ['2081', kr(-25000)]] },
  { date: '20241115', text: 'Programvara november', lines: [['5420', kr(960)], ['2641', kr(240)], ['1930', kr(-1200)]] },
  { date: '20241130', text: 'Bankavgift', lines: [['6570', kr(95)], ['1930', kr(-95)]] },
  { date: '20241210', text: 'Faktura 1001', lines: [['1510', kr(1250)], ['3001', kr(-1000)], ['2611', kr(-250)]] },
  { date: '20241220', text: 'Programvara december', lines: [['5420', kr(960)], ['2641', kr(240)], ['1930', kr(-1200)]] },
  { date: '20241228', text: 'Betalning faktura 1001', lines: [['1930', kr(1250)], ['1510', kr(-1250)]] },
  { date: '20241231', text: 'Bankavgift', lines: [['6570', kr(95)], ['1930', kr(-95)]] },
]

const fy0: Ver[] = []
const months = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']
const monthEnd = (m: string) => ({ '02': '28', '04': '30', '06': '30', '09': '30', '11': '30' } as Record<string, string>)[m] ?? '31'
for (const m of months) {
  fy0.push({ date: `2025${m}15`, text: `Programvara 2025-${m}`, lines: [['5420', kr(960)], ['2641', kr(240)], ['1930', kr(-1200)]] })
  if (m === '03') {
    // A corrected voucher: the fee was first booked on 6590, then moved to 6570.
    fy0.push({
      date: '20250331', text: 'Bankavgift (rättad)', lines: [],
      raw: [
        '#BTRANS 6590 {} 95.00 20250331 "Bankavgift" "" "Exempelsignatur"',
        '#RTRANS 6570 {} 95.00 20250331 "Bankavgift" "" "Exempelsignatur"',
        '#TRANS 6570 {} 95.00 20250331 "Bankavgift"',
        '#TRANS 1930 {} -95.00 20250331 "Bankavgift"',
      ],
    })
  } else {
    fy0.push({ date: `2025${m}${monthEnd(m)}`, text: 'Bankavgift', lines: [['6570', kr(95)], ['1930', kr(-95)]] })
  }
  if (Number(m) >= 3) {
    fy0.push({ date: `2025${m}01`, text: 'Hyra "kontor"', lines: [['5010', kr(2000), '{1 "100"}'], ['1930', kr(-2000)]] })
    fy0.push({ date: `2025${m}${monthEnd(m)}`, text: 'Avskrivning inventarier', lines: [['7832', kr(400)], ['1229', kr(-400)]] })
  }
}
fy0.push(
  { date: '20250210', text: 'Dator, leverantörsfaktura', lines: [['1220', kr(19200)], ['2641', kr(4800)], ['2440', kr(-24000)]] },
  { date: '20250220', text: 'Villkorat aktieägartillskott', lines: [['1930', kr(50000)], ['2093', kr(-50000)]] },
  { date: '20250225', text: 'Betalning leverantör', lines: [['2440', kr(24000)], ['1930', kr(-24000)]] },
  { date: '20250520', text: 'Disposition enligt årsstämma', lines: [['2091', kr(1110)], ['2099', kr(-1110)]] },
  { date: '20250625', text: 'Lön juni', lines: [['7210', kr(10000)], ['7510', kr(3142)], ['2710', kr(-2400)], ['2731', kr(-3142)], ['1930', kr(-7600)]] },
  { date: '20250712', text: 'Skattekonto juli', lines: [['2710', kr(2400)], ['2731', kr(3142)], ['1930', kr(-5542)]] },
  { date: '20251230', text: 'Ränta', lines: [['1930', 1234], ['8310', -1234]] },
)
for (const [n, date, paid] of [[1002, '20250410', '20250430'], [1003, '20250612', '20250702'], [1004, '20250905', '20250925'], [1005, '20251120', '20251210']] as const) {
  fy0.push({ date, text: `Faktura ${n}`, lines: [['1510', kr(6250)], ['3001', kr(-5000)], ['2611', kr(-1250)]] })
  fy0.push({ date: paid, text: `Betalning faktura ${n}`, lines: [['1930', kr(6250)], ['1510', kr(-6250)]] })
}

const isPnl = (a: string) => Number(a[0]) >= 3
const activeLines = (v: Ver): Line[] => v.raw
  ? [['6570', kr(95)], ['1930', kr(-95)]]
  : v.lines
function closeYear(vers: Ver[], date: string) {
  const pnl = vers.flatMap(activeLines).filter(([a]) => isPnl(a)).reduce((s, [, o]) => s + o, 0)
  vers.push({ date, text: 'Årets resultat', lines: [['2099', pnl], ['8999', -pnl]] })
}
closeYear(fy1, '20241231')
closeYear(fy0, '20251231')
for (const list of [fy1, fy0]) list.sort((a, b) => a.date.localeCompare(b.date))

const amount = (ore: number) => (ore < 0 ? '-' : '') + `${Math.floor(Math.abs(ore) / 100)}.${String(Math.abs(ore) % 100).padStart(2, '0')}`
function totals(vers: Ver[], opening: Map<string, number>) {
  const ub = new Map(opening); const res = new Map<string, number>(); const psaldo = new Map<string, number>()
  for (const v of vers) for (const [a, o] of activeLines(v)) {
    const target = isPnl(a) ? res : ub
    target.set(a, (target.get(a) ?? 0) + o)
    const key = `${v.date.slice(0, 6)} ${a}`
    psaldo.set(key, (psaldo.get(key) ?? 0) + o)
  }
  return { ub, res, psaldo }
}
const y1 = totals(fy1, new Map())
const y0 = totals(fy0, y1.ub)

const out: string[] = [
  '#FLAGGA 0',
  '#PROGRAM "Watchfloor fixture generator" 1.0',
  '#FORMAT PC8',
  '#GEN 20260215 "Exempelsignatur"',
  '#SIETYP 4',
  '#FNAMN "Övningsbolaget Fiktiv AB"',
  '#ORGNR 000000-0000',
  '#RAR 0 20250101 20251231',
  '#RAR -1 20241101 20241231',
  '#KPTYP BAS2024',
  '#VALUTA SEK',
  '#DIM 1 "Kostnadsställe"',
  '#OBJEKT 1 "100" "Huvudkontor"',
]
for (const [code, label] of Object.entries(accounts)) {
  out.push(`#KONTO ${code} "${label}"`)
  out.push(`#KTYP ${code} ${Number(code[0]) === 1 ? 'T' : Number(code[0]) === 2 ? 'S' : Number(code[0]) === 3 || code === '8310' ? 'I' : 'K'}`)
}
out.push('#SRU 1930 7281', '#SRU 2081 7301', '#SRU 3001 7410')
const sorted = (m: Map<string, number>) => [...m].filter(([, v]) => v !== 0).sort(([a], [b]) => a.localeCompare(b))
for (const [a, o] of sorted(y1.ub)) out.push(`#IB 0 ${a} ${amount(o)}`)
for (const [a, o] of sorted(y0.ub)) out.push(`#UB 0 ${a} ${amount(o)}`)
for (const [a, o] of sorted(y1.ub)) out.push(`#UB -1 ${a} ${amount(o)}`)
for (const [a, o] of sorted(y0.res)) out.push(`#RES 0 ${a} ${amount(o)}`)
for (const [a, o] of sorted(y1.res)) out.push(`#RES -1 ${a} ${amount(o)}`)
for (const [year, t] of [[0, y0], [-1, y1]] as const) {
  for (const [key, o] of sorted(t.psaldo)) {
    const [period, a] = key.split(' ')
    out.push(`#PSALDO ${year} ${period} ${a} {} ${amount(o)}`)
  }
}
let number = 0
for (const v of [...fy1, ...fy0]) {
  number++
  out.push(`#VER A ${number} ${v.date} "${v.text.replace(/"/gu, '\\"')}" ${v.date}`, '{')
  if (v.raw) out.push(...v.raw.map((l) => `   ${l}`))
  else for (const [a, o, objects] of v.lines) out.push(`   #TRANS ${a} ${objects ?? '{}'} ${amount(o)}`)
  out.push('}')
}
writeFileSync(join(here, 'ovningsbolaget-fiktiv-ab.se'), iconv.encode(`${out.join('\r\n')}\r\n`, 'cp437'))

// ---------- Bank CSV, Swedish format (cp1252, semicolons, newest first) ----------

const swedish = (ore: number) => {
  const sign = ore < 0 ? '-' : ''
  const whole = Math.floor(Math.abs(ore) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/gu, ' ')
  return `${sign}${whole},${String(Math.abs(ore) % 100).padStart(2, '0')}`
}
const bankRows: [string, string, number][] = [
  ['2025-03-01', 'Överföring från sparkonto', kr(5000)],
  ['2025-03-03', 'KORTKÖP Exempelbutiken', kr(-1234.56)],
  ['2025-03-03', 'KORTKÖP Kafé Exempel', kr(-45)],
  ['2025-03-03', 'KORTKÖP Kafé Exempel', kr(-45)],
  ['2025-03-10', 'Swish; Testperson Ett', kr(-250)],
  ['2025-03-25', 'LÖN Fiktiv Arbetsgivare AB', kr(28500)],
  ['2025-03-27', 'Hyra lägenhet', kr(-9800)],
  ['2025-03-31', 'Ränta', kr(1.23)],
]
let balance = kr(12000)
const withBalance = bankRows.map(([date, text, ore]) => { balance += ore; return [date, text, ore, balance] as const })
const swedishCsv = ['Bokföringsdag;Valutadag;Text;Belopp;Saldo',
  ...[...withBalance].reverse().map(([d, t, o, b]) => `${d};${d};"${t}";${swedish(o)};${swedish(b)}`)]
writeFileSync(join(here, 'bank-swedish.csv'), iconv.encode(`${swedishCsv.join('\r\n')}\r\n`, 'cp1252'))

// ---------- Bank CSV, ISO format (UTF-8 with BOM, commas, debit/credit columns) ----------

const isoCsv = [
  'Date,Description,Counterparty,Debit,Credit,Currency',
  '2025-04-01,Salary April,Example Employer Ltd,,2850.00,EUR',
  '2025-04-02,"Groceries, weekly",Example Market,123.45,,EUR',
  '2025-04-05,Transfer to savings,Own savings account,500.00,,EUR',
  '2025-04-09,Refund,Example Market,,23.45,EUR',
  '2025-04-30,Account fee,Example Bank,2.50,,EUR',
]
writeFileSync(join(here, 'bank-iso.csv'), `﻿${isoCsv.join('\n')}\n`, 'utf8')
console.log('fixtures written')
