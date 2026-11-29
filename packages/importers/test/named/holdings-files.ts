// Synthetic broker files for the month-end holdings tests (importer and web). Invented accounts, ISINs, names and amounts.

/**
 * Montrose, one account: a fund bought in fractional units in January and twice in February, an exchange-traded
 * product bought in January and sold in full in March, and a deposit that ends the file in April.
 */
export const MONTROSE_HOLDINGS = [
  'Datum,Typ,Konto,Värdepapper / Beskr.,Ticker,ISIN,Antal,Kurs,Kursvaluta,Totalt,Totalvaluta,Courtage,Courtagevaluta',
  '2025-04-30,Insättning,9100001,Swish,,,,,,1000.00,SEK,,',
  '2025-03-05,Sälj,9100001,Exempel ETP Guld,EXGLD,XS0000000001,-10,55.00,SEK,550.00,SEK,,',
  '2025-02-25,Köp,9100001,Exempel Global,,SE0000000901,1,103.50,SEK,-103.50,SEK,,',
  '2025-02-10,Köp,9100001,Exempel Global,,SE0000000901,5.5,102.00,SEK,-561.00,SEK,,',
  '2025-01-20,Köp,9100001,Exempel ETP Guld,EXGLD,XS0000000001,10,50.00,SEK,-500.00,SEK,,',
  '2025-01-15,Köp,9100001,Exempel Global,,SE0000000901,12.3456,101.25,SEK,-1250.00,SEK,,',
  '2025-01-02,Insättning,9100001,Swish,,,,,,3000.00,SEK,,',
].join('\r\n') + '\r\n'

/**
 * Avanza, one account: a fund bought in fractional units in May and July, a foreign share bought in May (with
 * brokerage) and sold in full in June, and an interest row that ends the file in July.
 */
export const AVANZA_HOLDINGS = [
  'Datum;Konto;Typ av transaktion;Värdepapper/beskrivning;Antal;Kurs;Belopp;Transaktionsvaluta;Courtage;Valutakurs;Instrumentvaluta;ISIN;Resultat',
  '2025-07-31;5550001;Inlåningsränta;;;;0,5;SEK;;;;;',
  '2025-07-01;5550001;Köp;Testfond Sverige;1,7895;160;-286,32;SEK;;;SEK;SE0000000801;',
  '2025-06-12;5550001;Sälj;Exempel Bolag B;-4;27,5;1099;SEK;1;10;USD;US0000000901;98',
  '2025-05-20;5550001;Köp;Exempel Bolag B;4;25;-1001;SEK;1;10;USD;US0000000901;',
  '2025-05-05;5550001;Köp;Testfond Sverige;3,2105;155,75;-500,04;SEK;;;SEK;SE0000000801;',
  '2025-05-02;5550001;Insättning;Insättning;;;2000;SEK;;;;;',
].join('\r\n') + '\r\n'
