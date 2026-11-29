// Writes the synthetic named-importer fixtures. Every account number, name, ISIN and amount is invented.
// Run: npx tsx test/named/fixtures/generate.ts (from packages/importers)
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeWorkbook } from '../../../src/named/xlsx.js'

const dir = import.meta.dirname
const BOM = '﻿'
const write = (name: string, text: string) => writeFileSync(join(dir, name), text, 'utf8')

// Avanza: UTF-8 with BOM, `;`, Swedish decimals, newest first. Accounts 1111111 (trading), 2222222 (KF), 3333333 (savings).
write('avanza-transactions.csv', BOM + [
  'Datum;Konto;Typ av transaktion;Värdepapper/beskrivning;Antal;Kurs;Belopp;Transaktionsvaluta;Courtage;Valutakurs;Instrumentvaluta;ISIN;Resultat',
  '2025-03-31;1111111;Inlåningsränta;;;;1,23;SEK;;;;;',
  '2025-03-31;2222222;Avkastningsskatt;Avkastningsskatt;;;-12,4;SEK;;;;;',
  '2025-03-31;3333333;Inlåningsränta;;;;3,33;SEK;;;;;',
  '2025-03-20;1111111;Sälj;Exempel Tech Inc;-5;110;5480,51;SEK;19,49;10;USD;US0000000001;480,51',
  '2025-03-15;1111111;Utdelning;Fiktiv Fond A;10;2,5;25;SEK;;;SEK;SE0000000002;',
  '2025-03-15;1111111;Preliminärskatt;Fiktiv Fond A;;;-7,5;SEK;;;;;',
  '2025-03-10;3333333;Uttag;Uttag till 9999-0000000;;;-500;SEK;;;;;',
  '2025-03-05;2222222;Delåterköp AVA internt;Överföring till Avanzakonto 3333333;;;-2000;SEK;;;;;',
  '2025-03-05;3333333;Överföring från delåterköp;Överföring från Avanzakonto 2222222;;;2000;SEK;;;;;',
  '2025-02-28;2222222;Uttag av riskkostnad;Riskpremie;;;-3,1;SEK;;;;;',
  '2025-02-10;1111111;Köp;Exempel Tech Inc;10;100;-10019,9;SEK;19,9;10;USD;US0000000001;',
  '2025-02-01;1111111;Insättning;Direktinsättning via Swish;;;15000;SEK;;;;;',
  '2025-02-01;1111111;Insättning;Direktinsättning via Swish;;;15000;SEK;;;;;',
  '2025-01-20;1111111;Okänd händelse;Något;;;0;SEK;;;;;',
  '2025-01-15;2222222;Köp;Fiktiv Global Indexfond;3,5;200;-700;SEK;0;;SEK;SE0000000003;',
  '2025-01-02;2222222;Insättning;ÖVERFÖRING;;;5000;SEK;;;;;',
  '2025-13-01;1111111;Insättning;Felaktigt datum;;;1;SEK;;;;;',
].join('\r\n') + '\r\n')

// SaveLend: UTF-8, `,`, dot decimals, newest first, leading space in the currency column. One file per portfolio.
write('savelend-primary.csv', [
  'Belopp,Typ,Datum, Valuta',
  '-0.1234,Skatt,2025-02-28, SEK',
  '-0.0500,Serviceavgift,2025-02-28, SEK',
  '0.4113,Ränta,2025-02-28, SEK',
  '120.0000,Kapitalbelopp,2025-02-28, SEK',
  '-1000,Depåöverföring,2025-02-15, SEK',
  '0.4113,Ränta,2025-01-31, SEK',
  '0.4113,Ränta,2025-01-31, SEK',
  '3.2000,Forward flow,2025-01-31, SEK',
  '-500.0000,Investering,2025-01-20, SEK',
  '-250.0000,Köp (andrahandsmarknad),2025-01-20, SEK',
  '5000,Insättning,2025-01-10, SEK',
].join('\n') + '\n')
write('savelend-andra-depa.csv', [
  'Belopp,Typ,Datum, Valuta',
  '0.7500,Dröjsmålsavgift,2025-02-27, SEK',
  '-900.0000,Investering,2025-02-16, SEK',
  '1000,Depåöverföring,2025-02-15, SEK',
].join('\n') + '\n')

// Wise: one CSV per currency balance, newest first, DD-MM-YYYY.
const wiseHeader = '"TransferWise ID",Date,"Date Time",Amount,Currency,Description,"Payment Reference","Running Balance","Exchange From","Exchange To","Exchange Rate","Payer Name","Payee Name","Payee Account Number",Merchant,"Card Last Four Digits","Card Holder Full Name",Attachment,Note,"Total fees","Exchange To Amount","Transaction Type","Transaction Details Type"'
const wiseRow = (v: Record<string, string>) => [
  v.id, v.date, `"${v.time}"`, v.amount, v.currency, `"${v.description}"`, v.reference ?? '', v.balance,
  v.from ?? '', v.to ?? '', v.rate ?? '', v.payer ? `"${v.payer}"` : '', v.payee ? `"${v.payee}"` : '', v.payeeAccount ?? '',
  v.merchant ? `"${v.merchant}"` : '', '', '', '', '', v.fees ?? '0', v.toAmount ?? '', v.direction, v.details,
].join(',')
write('wise-SEK.csv', [wiseHeader,
  wiseRow({ id: 'TRANSFER-300', date: '20-02-2025', time: '20-02-2025 09:00:00.001', amount: '-300.00', currency: 'SEK', description: 'Sent money to Test Person', balance: '196.50', payee: 'Test Person', payeeAccount: 'SE0000000000000000000000', fees: '1.50', direction: 'DEBIT', details: 'TRANSFER' }),
  wiseRow({ id: 'FEE-TRANSFER-300', date: '20-02-2025', time: '20-02-2025 09:00:00.000', amount: '-1.50', currency: 'SEK', description: 'Wise Charges for: TRANSFER-300', balance: '496.50', payee: 'Wise', direction: 'DEBIT', details: 'TRANSFER' }),
  wiseRow({ id: 'CONVERSION-200', date: '10-01-2025', time: '10-01-2025 12:00:00.000', amount: '-500.00', currency: 'SEK', description: 'Converted 500.00 SEK to 43.50 EUR', balance: '498.00', from: 'SEK', to: 'EUR', rate: '0.08700', toAmount: '43.50', direction: 'DEBIT', details: 'CONVERSION' }),
  wiseRow({ id: 'FEE-TRANSFER-100', date: '05-01-2025', time: '05-01-2025 10:00:00.001', amount: '-2.00', currency: 'SEK', description: 'Wise Charges for: TRANSFER-100', balance: '998.00', payee: 'Wise', direction: 'DEBIT', details: 'MONEY_ADDED' }),
  wiseRow({ id: 'TRANSFER-100', date: '05-01-2025', time: '05-01-2025 10:00:00.000', amount: '1000.00', currency: 'SEK', description: 'Topped up account', balance: '1000.00', fees: '2.00', direction: 'CREDIT', details: 'MONEY_ADDED' }),
].join('\n') + '\n')
write('wise-EUR.csv', [wiseHeader,
  wiseRow({ id: 'CARD-400', date: '15-01-2025', time: '15-01-2025 08:30:00.000', amount: '-12.30', currency: 'EUR', description: 'Card transaction of 12.30 EUR issued by Exempel Cafe', balance: '31.20', merchant: 'Exempel Cafe', direction: 'DEBIT', details: 'CARD' }),
  wiseRow({ id: 'CONVERSION-200', date: '10-01-2025', time: '10-01-2025 12:00:00.000', amount: '43.50', currency: 'EUR', description: 'Converted 500.00 SEK to 43.50 EUR', balance: '43.50', from: 'SEK', to: 'EUR', rate: '0.08700', toAmount: '43.50', direction: 'CREDIT', details: 'CONVERSION' }),
].join('\n') + '\n')
write('wise-USD.csv', wiseHeader + '\n')

// PayPal (Swedish locale): UTF-8 with BOM, quoted, NBSP thousands, U+2212 minus, DD.MM.YYYY, oldest first.
const paypalColumns = ['Datum', 'Tid', 'Tidszon', 'Namn', 'Typ', 'Status', 'Valuta', 'Brutto', 'Avgift', 'Netto', 'Från mejladress', 'Till mejladress', 'Transaktions-id', 'Leveransadress', 'Adresstatus', 'Objektstitel', 'Objekt-id', 'Leverans- och hanteringsbelopp', 'Försäkringsbelopp', 'Moms', 'Alternativ 1, namn', 'Alternativ 1, värde', 'Alternativ 2, namn', 'Alternativ 2, värde', 'Referensöverförings-id', 'Fakturanummer', 'Anpassat nummer', 'Antal', 'Kvitto-id', 'Saldo', 'Adressrad 1', 'Adressrad 2/distrikt/område', 'Ort/Stad', 'Delstat/provins/region/län/territorium/prefektur/republik', 'Postnummer', 'Land', 'Kontakttelefon', 'Ärende', 'Obs!', 'Landskod', 'Saldoeffekt']
const M = '−'
const N = ' '
const paypalRow = (v: Record<string, string>) => paypalColumns.map((c) => `"${v[c] ?? ''}"`).join(',')
const pp = (date: string, time: string, type: string, currency: string, gross: string, fee: string, net: string, id: string, saldo: string, impact: string, extra: Record<string, string> = {}) =>
  paypalRow({ Datum: date, Tid: time, Tidszon: 'CET', Typ: type, Status: 'Slutförd', Valuta: currency, Brutto: gross, Avgift: fee, Netto: net, 'Transaktions-id': id, Saldo: saldo, Saldoeffekt: impact, ...extra })
write('paypal-activity.csv', BOM + [
  paypalColumns.map((c) => `"${c}"`).join(','),
  pp('03.01.2025', '10:00:00', 'Allmän kortinsättning', 'SEK', '200,00', '0,00', '200,00', 'PPFAKE0001', '200,00', 'Kreditering', { 'Referensöverförings-id': 'PPFAKE0004' }),
  pp('03.01.2025', '10:00:01', 'Allmän valutaomvandling', 'SEK', `${M}200,00`, '0,00', `${M}200,00`, 'PPFAKE0002', '0,00', 'Debitering', { 'Referensöverförings-id': 'PPFAKE0004' }),
  pp('03.01.2025', '10:00:01', 'Allmän valutaomvandling', 'USD', '18,50', '0,00', '18,50', 'PPFAKE0003', '18,50', 'Kreditering', { 'Referensöverförings-id': 'PPFAKE0004' }),
  pp('03.01.2025', '10:00:02', 'Express Checkout-betalning', 'USD', `${M}18,50`, '0,00', `${M}18,50`, 'PPFAKE0004', '0,00', 'Debitering', { Namn: 'Exempelbutiken Ltd', Objektstitel: 'Fiktiv vara' }),
  pp('10.01.2025', '08:00:00', 'Allmänt godkännande', 'USD', '5,00', '0,00', '5,00', 'PPFAKE0005', '0,00', 'Memo'),
  pp('15.02.2025', '12:00:00', 'Allmän betalning', 'SEK', `1${N}250,00`, `${M}45,00`, `1${N}205,00`, 'PPFAKE0006', `1${N}205,00`, 'Kreditering', { Namn: 'Fiktiv Kund AB', 'Ärende': 'Faktura 1' }),
  pp('20.02.2025', '09:00:00', 'Återbetalning av betalning', 'EUR', '9,99', '0,00', '9,99', 'PPFAKE0007', '9,99', 'Kreditering', { Namn: 'Exempelbutiken Ltd' }),
  pp('28.02.2025', '18:00:00', 'Allmän överföring', 'SEK', `${M}1${N}205,00`, '0,00', `${M}1${N}205,00`, 'PPFAKE0008', '0,00', 'Debitering'),
].join('\r\n') + '\r\n')

// eToro: sheets as an xlsx reader returns them (numbers as doubles, dates as text), first row = header.
const etoro = {
  accountSummary: [
    ['Details', null], ['Name', 'Totals'], ['Name', 'Test Person'], ['Currency', 'USD'],
    ['Start Date', '01/01/2025 00:00:00'], ['End Date', '28/02/2025 23:59:59'], [null, null],
    ['Account Summary (USD)', 'Total (USD)'], ['Beginning Realized Equity', 0], ['Deposits', 500],
    ['Withdrawals', '(100.00)'], ['Ending Realized Equity', 426.1], ['Unrealized Account Summary*', 'Total (USD)'],
    ['Beginning Unrealized Equity', 0], ['Ending Unrealized Equity', 430.55],
  ],
  accountActivity: [
    ['Date', 'Type', 'Details', 'Amount', 'Units / Contracts', 'Realized Equity Change', 'Realized Equity', 'Balance', 'Position ID', 'Asset type', 'NWA'],
    ['02/01/2025 09:00:00', 'Deposit', '500.00 USD PayPal', 500, '-', 500, 500, 500, '-', '-', 0],
    ['03/01/2025 14:30:00', 'Open Position', 'EXMPL/USD', 200, '2.5', 0, 500, 300, '1000000001', 'Stocks', 0],
    ['03/01/2025 14:30:00', 'Commission', 'On Open', -1, '-', 0, 500, 300, '1000000001', 'Stocks', 0],
    ['15/01/2025 12:00:00', 'Dividend', 'EXMPL/USD', 1.2, '-', 1.2, 501.2, 301.2, '1000000001', 'Stocks', 0],
    ['31/01/2025 22:00:00', 'Overnight fee', 'Daily', -0.1, '-', -0.1, 501.1, 301.1, '1000000002', 'CFD', 0],
    ['10/02/2025 16:00:00', 'Position closed', 'EXMPL/USD', 230.3, '2.5', 30.3, 531.4, 531.4, '1000000001', 'Stocks', 0],
    ['11/02/2025 10:00:00', 'SDRT', 'FAKE.l/GBX', -0.3, '-', -0.30000000000000004, 531.1, 531.1, '1000000003', 'Stocks', 0],
    ['12/02/2025 10:00:00', 'Start Copy', 'SomeTrader', 100, '-', 0, 531.1, 431.1, '-', '-', 0],
    ['20/02/2025 11:00:00', 'Withdraw Request', '-', -100, '-', -100, 431.1, 331.1, '-', '-', 0],
    ['20/02/2025 11:00:00', 'Withdraw Fee', '-', -5, '-', -5, 426.1, 326.1, '-', '-', 0],
    ['21/02/2025 10:00:00', 'Mystery Event', '-', 0, '-', 0, 426.1, 326.1, '-', '-', 0],
  ],
  closedPositions: [
    ['Position ID', 'Action', 'Long / Short', 'Amount', 'Units / Contracts', 'Open Date', 'Close Date', 'Leverage', 'Spread Fees (USD)', 'Market Spread (USD)', 'Profit(USD)', 'FX rate at open (USD)', 'FX rate at close (USD)', 'Open Rate', 'Close Rate', 'Take profit rate', 'Stop loss rate', 'Overnight Fees and Dividends', 'Copied From', 'Type', 'ISIN', 'Notes'],
    ['1000000001', 'Example Corp (EXMPL)', 'Long', 200, '2.5', '03/01/2025 14:30:00', '10/02/2025 16:00:00', '1', 0, '0.01', 30.3, '-', '-', 80, 92.12, 0, 0, 1.2, '-', 'Stocks', 'US0000000009', ''],
  ],
}
write('etoro-statement.json', JSON.stringify(etoro, null, 1) + '\n')

// The same statement as the workbook eToro downloads, for the app's xlsx path.
writeFileSync(join(dir, 'etoro-account-statement.xlsx'), await writeWorkbook([
  { name: 'Account Summary', rows: etoro.accountSummary },
  { name: 'Closed Positions', rows: etoro.closedPositions },
  { name: 'Account Activity', rows: etoro.accountActivity },
]))

// Montrose: UTF-8 with BOM, `,`, dot decimals, newest first, accounts 9000001 and 9000002 in one file.
write('montrose-transactions.csv', BOM + [
  'Datum,Typ,Konto,Värdepapper / Beskr.,Ticker,ISIN,Antal,Kurs,Kursvaluta,Totalt,Totalvaluta,Courtage,Courtagevaluta',
  '2025-03-25,Uttag,9000002,Uttag till bankkonto,,,,,,-300.00,SEK,,',
  '2025-03-20,Sälj,9000001,Exempel Industri AB,EXIND,SE0000000101,-4,120.00,SEK,479.00,SEK,1.00,SEK',
  '2025-03-15,Utdelning,9000001,Exempel Industri AB,EXIND,SE0000000101,10,2.50,SEK,25.00,SEK,,',
  '2025-03-05,Överföring,9000001,Överföring till 9000002,,,,,,-200.00,SEK,,',
  '2025-03-05,Överföring,9000002,Överföring från 9000001,,,,,,200.00,SEK,,',
  '2025-03-01,Köp,9000002,Fiktiv Global Fond,FIKGLB,SE0000000202,2.5,200.00,SEK,-500.00,SEK,,',
  '2025-02-15,Köp,9000001,Exempel Tech Inc,EXTEC,US0000000303,3,10.00,USD,-320.50,SEK,1.50,SEK',
  '2025-02-10,Köp,9000001,Exempel Industri AB,EXIND,SE0000000101,10,100.00,SEK,-1000.00,SEK,1.00,SEK',
  '2025-02-05,Köp,9000001,Exempel Industri AB,EXIND,SE0000000101,5,100.00,SEK,-501.00,SEK,1.00,SEK',
  '2025-02-01,Insättning,9000002,INS VIA BG,,,,,,1000.00,SEK,,',
  '2025-02-01,Insättning,9000001,Trustly,,,,,,2000.00,SEK,,',
  '2025-01-20,Insättning,9000001,Swish,,,,,,1500.00,SEK,,',
  '2025-01-10,Okänd typ,9000001,Något,,,,,,0.00,SEK,,',
].join('\r\n') + '\r\n')

// Kameo: UTF-8 file in which some fields carry Latin-1 bytes (and one double-encoded label), quoted, newest first.
// SEK: deposit 10 000, two bids (one funded, one cancelled), interest and principal, a withdrawal, an exchange to NOK.
{
  const A = 'Tillgängligt för köp eller uttag'
  const R = 'Reserverade belopp'
  const C = 'Betalningsskyldigheter'
  type K = [currency: string, account: string, ledger: string, type: string, amount: string, saldo: string, date: string, ref: string, text: string, latin1?: boolean]
  const rows: K[] = [
    ['NOK', '9990002', A, 'VÃ¤xling', '980,00', '980,00', '2025-02-25', 'FX-0001', 'Växling från SEK'],
    ['SEK', '9990001', A, 'Växling', '-1000,00', '3545,00', '2025-02-25', 'FX-0001', 'Växling till NOK', true],
    ['SEK', '9990001', R, 'Uttag', '-2000,00', '0,00', '2025-02-20', 'PAY-0001', 'Uttag till bankkonto'],
    ['SEK', '9990001', R, 'Uttag', '2000,00', '2000,00', '2025-02-20', 'Uttag', 'Uttag'],
    ['SEK', '9990001', A, 'Uttag', '-2000,00', '4545,00', '2025-02-20', 'Uttag', 'Uttag', true],
    ['SEK', '9990001', A, 'Dröjsmålsränta', '5,00', '6545,00', '2025-02-15', 'L-1001', 'Dröjsmålsränta lån L-1001'],
    ['SEK', '9990001', A, 'Amortering', '500,00', '6540,00', '2025-02-15', 'L-1001', 'Amortering lån L-1001'],
    ['SEK', '9990001', A, 'Ränta', '40,00', '6040,00', '2025-02-15', 'L-1001', 'Ränta lån L-1001'],
    ['SEK', '9990001', A, 'Köp', '1000,00', '6000,00', '2025-01-20', 'L-1002', 'Lån L-1002 makulerat', true],
    ['SEK', '9990001', R, 'Köp', '-1000,00', '0,00', '2025-01-20', 'L-1002', 'Lån L-1002 makulerat'],
    ['SEK', '9990001', C, 'Köp', '4000,00', '0,00', '2025-01-15', 'L-1001', 'Lån L-1001 utbetalt'],
    ['SEK', '9990001', R, 'Köp', '-4000,00', '1000,00', '2025-01-15', 'L-1001', 'Lån L-1001 utbetalt'],
    ['SEK', '9990001', R, 'Köp', '1000,00', '5000,00', '2025-01-12', 'L-1002', 'Bud på lån L-1002'],
    ['SEK', '9990001', A, 'Köp', '-1000,00', '5000,00', '2025-01-12', 'L-1002', 'Bud på lån L-1002', true],
    ['SEK', '9990001', C, 'Köp', '-4000,00', '-4000,00', '2025-01-10', 'L-1001', 'Bud på lån L-1001'],
    ['SEK', '9990001', R, 'Köp', '4000,00', '4000,00', '2025-01-10', 'L-1001', 'Bud på lån L-1001'],
    ['SEK', '9990001', A, 'Köp', '-4000,00', '6000,00', '2025-01-10', 'L-1001', 'Bud på lån L-1001'],
    ['SEK', '9990001', A, 'Insättning', '10000,00', '10000,00', '2025-01-05', 'Insättning', 'Insättning', true],
    ['SEK', '9990001', R, 'Insättning', '-10000,00', '0,00', '2025-01-05', 'Insättning', 'Insättning'],
    ['SEK', '9990001', R, 'Insättning', '10000,00', '10000,00', '2025-01-05', 'BG-0001', 'Insättning via bankgiro'],
  ]
  const q = (v: string) => `"${v}"`
  const parts: Buffer[] = [Buffer.from('Valuta,Kontonummer,Kontotyp,Typ,Belopp,Saldo,Datum,Referens,Beskrivning\r\n', 'utf8')]
  for (const [currency, account, ledger, type, amount, saldo, date, ref, text, latin1] of rows) {
    const line = [currency, account, ledger, type, amount, saldo, date, ref, text].map(q).join(',') + '\r\n'
    parts.push(Buffer.from(line, latin1 ? 'latin1' : 'utf8'))
  }
  writeFileSync(join(dir, 'kameo-transactions.csv'), Buffer.concat(parts))
}

// FundingPartner "Past Transactions": one workbook per currency. The SEK sheet has a title row and Date cells,
// the EUR sheet has text dates and one Swedish text amount.
{
  const header = ['Transaktionsdatum', 'Låntagare', 'Lånenummer', 'Beskrivning', 'Valuta', 'Investerat belopp', 'Avdrag', 'Bruttoränta', 'Dröjsmålsränta', 'Plattformsarvode', 'Nettoränta', 'Utbetalningdatum', 'Utbetalningsbelopp', 'Annan valuta']
  const d = (iso: string) => new Date(`${iso}T00:00:00Z`)
  writeFileSync(join(dir, 'fundingpartner-SEK.xlsx'), await writeWorkbook([{ name: 'Past Transactions', rows: [
    ['Past Transactions'],
    header,
    [d('2025-01-03'), null, null, 'Inbetalning', 'SEK', 20000, null, null, null, null, null, null, null, null],
    [d('2025-01-10'), 'Exempel Bygg AB', 'FP-1001', 'Utbetalning till låntagare', 'SEK', -15000, null, null, null, null, null, null, null, null],
    [d('2025-01-20'), null, null, 'Till annan valuta', 'SEK', -2000, null, null, null, null, null, null, null, 'EUR'],
    [d('2025-02-10'), 'Exempel Bygg AB', 'FP-1001', 'Inbetalning från låntagare', 'SEK', 1100, 1000, 125, 0, 25, 100, null, null, null],
    [d('2025-03-10'), 'Exempel Bygg AB', 'FP-1001', 'Inbetalning från låntagare', 'SEK', 1090, 1000, 90, null, null, 90, null, null, null],
    [d('2025-03-31'), null, null, 'Automatisk utbetalning', 'SEK', -3000, null, null, null, null, null, d('2025-03-31'), 3000, null],
    [d('2025-03-31'), null, null, 'Okänd händelse', 'SEK', 0, null, null, null, null, null, null, null, null],
  ] }]))
  writeFileSync(join(dir, 'fundingpartner-EUR.xlsx'), await writeWorkbook([{ name: 'Past Transactions', rows: [
    header,
    ['2025-01-20', null, null, 'Från annan valuta', 'EUR', 175, null, null, null, null, null, null, null, 'SEK'],
    ['2025-01-25', 'Fiktiv Fastighet AB', 'FP-2001', 'Utbetalning till låntagare', 'EUR', '-150,00', null, null, null, null, null, null, null, null],
    ['2025-02-25', 'Fiktiv Fastighet AB', 'FP-2001', 'Inbetalning från låntagare', 'EUR', 51.5, 50, 1.5, null, null, 1.5, null, null, null],
  ] }]))
}

// Revolut (Swedish locale): one CSV per currency, oldest first. Not completed rows (AVVISAD, ÅTERFÖRD) are skipped.
{
  const header = 'Typ,Produkt,Startdatum,Slutfört datum,Beskrivning,Belopp,Avgift,Valuta,State,Saldo'
  write('revolut-SEK.csv', [header,
    'Påfyllning,Aktuellt,2025-01-02 10:00:00,2025-01-02 10:00:05,Påfyllning via kort,1000.00,0.00,SEK,KLAR,1000.00',
    'Kortbetalning,Aktuellt,2025-01-05 12:00:00,2025-01-06 08:00:00,Exempel Kafé,-45.50,0.00,SEK,KLAR,954.50',
    'Kortbetalning,Aktuellt,2025-01-06 13:00:00,,Exempel Butik,-99.00,0.00,SEK,AVVISAD,',
    'Växling,Aktuellt,2025-01-10 09:00:00,2025-01-10 09:00:00,Växlat till EUR,-200.00,1.00,SEK,KLAR,753.50',
    'Överföringen,Aktuellt,2025-01-15 09:00:00,2025-01-15 09:00:00,Till SEK-valv,-100.00,0.00,SEK,KLAR,653.50',
    'Överföringen,Sparande,2025-01-15 09:00:00,2025-01-15 09:00:00,Från Aktuellt,100.00,0.00,SEK,KLAR,100.00',
    'Överföringen,Aktuellt,2025-01-20 18:00:00,2025-01-20 18:00:00,Till Exempel Vän,-50.00,0.00,SEK,KLAR,603.50',
    'Överföringen,Aktuellt,2025-01-25 07:00:00,2025-01-25 07:00:00,Från Test Person,500.00,0.00,SEK,KLAR,1103.50',
    'Kortåterbetalning,Aktuellt,2025-01-27 10:00:00,2025-01-28 10:00:00,Exempel Kafé,45.50,0.00,SEK,KLAR,1149.00',
    'Kortbetalning,Aktuellt,2025-01-28 11:00:00,2025-01-28 11:30:00,Exempel Butik,-20.00,0.00,SEK,ÅTERFÖRD,1129.00',
    'Okänd händelse,Aktuellt,2025-01-30 09:00:00,2025-01-30 09:00:00,Något,0.00,0.00,SEK,KLAR,1149.00',
    'Överföringen,Aktuellt,2025-02-01 09:00:00,2025-02-01 09:00:00,Till Flexibelt konto,-300.00,0.00,SEK,KLAR,849.00',
  ].join('\n') + '\n')
  write('revolut-EUR.csv', [header,
    'Växling,Aktuellt,2025-01-10 09:00:00,2025-01-10 09:00:00,Växlat från SEK,17.40,0.00,EUR,KLAR,17.40',
    'Kortbetalning,Aktuellt,2025-01-12 15:00:00,2025-01-12 15:00:02,Exempel Café Paris,-5.00,0.00,EUR,KLAR,12.40',
  ].join('\n') + '\n')
}
