import type { AssetClass, Freshness, MonthState } from '../../shared/types/dashboard'

type Balances = Record<AssetClass, number>
interface Flow {
  salary: number
  other: number
  dividend: number
  spend: number
  amort: number
  income: number
  saved: number
}
export interface DemoMonth {
  i: number
  y: number
  m: number
  v: Balances
  total: number
  loan: number
  net: number
  contribution: number
  flow: Flow | null
  isk: { value: number; deposit: number; cumDep: number }
  state: MonthState
  gap: { key: AssetClass; who: string; why: string } | null
  revised: boolean
}

/* ═══ Synthetic demo persona ═══════════════════════════════════════════════
   One invented person, 60 month-ends (Dec 2021 – Nov 2026), in SEK. Deterministic
   (fixed seed). Every figure, name and rate in this file is invented. The same
   dataset feeds all five mockup pages so their numbers agree with each other. */
export const AMORT = 2600;                         // student-loan principal, kr / month
function buildDemoData() {
  let seed = 20211231;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const jit = (amp: number) => (rnd() - 0.5) * 2 * amp;

  // Invented index paths, Dec 2021 = 1.00, shaped like a risk-asset cycle.
  const CRYPTO = [1.00,
    .83,.88,.97,.82,.62,.40,.46,.41,.40,.42,.34,.33,
    .46,.47,.57,.59,.55,.61,.59,.52,.54,.69,.76,.86,
    .86,1.22,1.42,1.22,1.36,1.26,1.30,1.18,1.27,1.41,1.93,1.88,
    2.05,1.69,1.65,1.88,2.08,2.14,2.31,2.16,2.26,2.19,1.80,1.74,
    1.66,1.52,1.60,1.78,1.95,1.88,2.04,2.21,2.12,2.30,2.38];
  const EQUITY = [1.00,
    .94,.92,.95,.91,.90,.84,.90,.87,.80,.84,.89,.86,
    .91,.90,.92,.93,.93,.97,.99,.97,.93,.91,.98,1.02,
    1.03,1.07,1.10,1.07,1.11,1.13,1.14,1.16,1.18,1.16,1.20,1.19,
    1.23,1.22,1.16,1.10,1.17,1.21,1.24,1.26,1.30,1.33,1.33,1.35,
    1.37,1.36,1.32,1.35,1.39,1.41,1.40,1.43,1.46,1.45,1.48];

  const months: DemoMonth[] = [];
  let cash = 268000, brokerUnits = 512000, cryptoUnits = 655000, p2p = 96000, company = 186000, physical = 58000;
  let loan = 310000, iskDep = 262000;
  const N = 60;
  for (let i = 0; i < N; i++) {
    const y = 2021 + Math.floor((i + 11) / 12), m = (i + 11) % 12;          // m: 0 = Jan
    let contribution = 0, flow: Flow | null = null, iskIn = 0;                           // new money in
    if (i > 0) {
      const yearIdx = y - 2022;
      contribution = Math.round((13500 + yearIdx * 1900 + jit(4500)) / 100) * 100;
      const extra = (m === 5 || m === 11) ? 9000 : 0;                        // tax refund in June, bonus in December
      contribution += extra;
      cash += contribution;
      const buy = 7000 + yearIdx * 1000;                                     // monthly fund purchase
      cash -= buy; brokerUnits += buy / EQUITY[i]!; iskIn = Math.round(buy * 0.6 / 100) * 100;
      const dca = 2500; cash -= dca; cryptoUnits += dca / CRYPTO[i]!;         // small recurring crypto buy
      p2p *= 1.0065;                                                         // interest reinvested
      if (y === 2023 && m === 6) p2p -= 9500;                                // one default written off
      if (y >= 2025) { const out = Math.min(p2p, 1500); p2p -= out; cash += out; }   // slow wind-down
      const profit = [10500, 14500, 19500, 23500, 27000][yearIdx]!;           // retained earnings
      company += profit * (0.55 + rnd() * 0.9);
      let dividend = 0;
      if (m === 3) { const div = [66000, 78000, 98000, 118000, 138000][yearIdx]!; company -= div; dividend = div * 0.8; cash += dividend; }
      if (y === 2024 && m === 8) { company += 25000; cash -= 25000; }         // second company founded
      physical *= 0.978;                                                     // depreciation
      if (y === 2023 && m === 7) { physical += 86000; cash -= 86000; }        // mining rigs, batch 1
      if (y === 2024 && m === 1) { physical += 124000; cash -= 124000; }      // mining rigs, batch 2
      if (y === 2025 && m === 11) { physical -= 38000; cash += 41000; }       // one rig resold
      if ((y === 2024 && m === 2) || (y === 2025 && m === 0) || (y === 2025 && m === 6)) {   // profit-taking
        const sold = cryptoUnits * 0.2; cryptoUnits -= sold; cash += sold * CRYPTO[i]! * 0.97;
      }
      if (cash > 520000) { const sweep = 150000; cash -= sweep; brokerUnits += sweep / EQUITY[i]!; iskIn += sweep * 0.6; }
      cash += jit(7000);
      loan -= AMORT; iskDep += iskIn;
      // Personal cash flow that explains the contribution: income − spending − loan principal = new money in.
      const salary = 40000 + yearIdx * 2500;
      const spend = salary + extra - contribution - AMORT;
      flow = { salary, other: extra, dividend, spend, amort: AMORT, income: salary + extra, saved: salary + extra - spend };
    }
    const r100 = (x: number) => Math.round(x / 100) * 100;
    const v = { cash: r100(cash), broker: r100(brokerUnits * EQUITY[i]!), company: r100(company),
                p2p: r100(p2p), physical: r100(physical), crypto: r100(cryptoUnits * CRYPTO[i]!) };
    const isk = { value: r100(v.broker * (i === N - 1 ? 0.583 : 0.585)), deposit: iskIn, cumDep: iskDep };
    let state: MonthState = i === N - 1 ? "open" : (i <= 18 ? "backfill" : "closed"), gap: DemoMonth["gap"] = null;
    // Two kinds of hole (plan §5.2): "unknown" = no evidence for an account, "incomplete" = a price or FX rate is missing.
    if (i === 3 || i === 4) { gap = { key: "p2p", who: "Demo P2P", why: "no statement found for this month" }; v.p2p = 0; state = "unknown"; }
    if (i === 55) { gap = { key: "broker", who: "Social trading · USD", why: "no USD/SEK rate at month-end" }; v.broker = r100(v.broker * 0.853); state = "incomplete"; }
    const total = v.cash + v.broker + v.company + v.p2p + v.physical + v.crypto;
    months.push({ i, y, m, v, total, loan, net: total - loan, contribution, flow, isk, state, gap, revised: i === 51 });
  }
  return months;
}

/* ═══ Model ════════════════════════════════════════════════════════════════ */
export const DATA = buildDemoData();
export const LATEST = DATA[DATA.length - 1]!, PREV = DATA[DATA.length - 2]!, YEAR_AGO = DATA[DATA.length - 13]!;

// Fixed order = stack order, bottom → top. Colour follows the class, never its rank.
export const CLASSES = [
  { key: "cash",     name: "Cash & savings",    liquid: true },
  { key: "broker",   name: "Brokerage",         liquid: true },
  { key: "company",  name: "Private companies", liquid: false },
  { key: "p2p",      name: "P2P lending",       liquid: false },
  { key: "physical", name: "Physical assets",   liquid: false },
  { key: "crypto",   name: "Crypto",            liquid: true },
] as const;
export const KONSULT_EQUITY = 229000;              // Demo Konsult AB book equity, see the company page
// Accounts: [name, share of class now, share of class at last close]
export const ACCOUNTS: Record<AssetClass, [string, number, number][]> = {
  cash:     [["Demo Bank · Spending", .11, .13], ["Demo Bank · Savings", .64, .63], ["Demo Bank · EUR buffer", .25, .24]],
  broker:   [["Demo Broker · ISK", .583, .585], ["Demo Broker · KF", .27, .268], ["Social trading · USD", .147, .147]],
  company:  [["Exempel Holding AB", .72, .725], ["Demo Konsult AB", .28, .275]],
  p2p:      [["Demo P2P", 1, 1]],
  physical: [["Mining rigs (3)", .62, .625], ["Camera & audio kit", .25, .245], ["Resale stock", .13, .13]],
  crypto:   [["Demo Exchange", .30, .33], ["Cold wallet · BTC", .56, .54], ["Cold wallet · ETH", .14, .13]],
};
export const SOURCES: { name: string; sub: string; st: Freshness; lab: string; age: string; val: (v: Balances) => number; btn?: string; why?: string }[] = [
  { name: "Demo Bank",       sub: "Spending · Savings · EUR buffer", st: "action", lab: "Login needed", age: "9 d",    val: (v) => v.cash, btn: "Log in", why: "BankID session expired 17 Nov · 3 accounts held at last known value" },
  { name: "Demo Broker",     sub: "ISK · KF",                        st: "ok",     lab: "OK",           age: "12 min", val: (v) => v.broker * .853 },
  { name: "Social trading",  sub: "USD portfolio",                   st: "ok",     lab: "OK",           age: "1 h",    val: (v) => v.broker * .147 },
  { name: "Demo Exchange",   sub: "Spot · staking",                  st: "ok",     lab: "OK",           age: "4 min",  val: (v) => v.crypto * .30 },
  { name: "Cold wallets",    sub: "BTC · ETH, read on-chain",        st: "ok",     lab: "OK",           age: "4 min",  val: (v) => v.crypto * .70 },
  { name: "Demo P2P",        sub: "Statement import",                st: "stale",  lab: "Stale",        age: "3 d",    val: (v) => v.p2p, btn: "Import", why: "Last file covers to 23 Nov · no API for this source" },
  { name: "Company books",   sub: "2 companies · October closed",    st: "ok",     lab: "OK",           age: "1 d",    val: (v) => v.company },
  { name: "FX & prices",     sub: "Daily fix · market data",         st: "ok",     lab: "OK",           age: "32 min", val: () => 0 },
  { name: "Physical assets", sub: "Manual valuation · 5 items",      st: "manual", lab: "Manual",       age: "25 d",   val: (v) => v.physical, btn: "Review", why: "Mining rigs: resale value is 25 days old · review every 30" },
  { name: "Student loan",    sub: "Annual statement + schedule",     st: "ok",     lab: "OK",           age: "1 d",    val: () => 0 },
];
export const REFERENCE: [string, string, number][] = [
  ["USD/SEK", "9.482", -0.3], ["EUR/SEK", "10.964", 0.1], ["BTC/SEK", "968 400", 3.5], ["ETH/SEK", "33 120", 2.1],
  ["Global equity index", "148.0", 2.1], ["Nordic equity index", "2 741", 1.4], ["Policy rate", "1.75 %", 0], ["Inflation, 12 mo", "1.9 %", 0],
];
// Life milestones. `i` is the month index (0 = Dec 2021, 59 = Nov 2026, 60+ = planned).
export const MILESTONES = [
  { i: 20, label: "First mining rigs",   note: "86 000 kr of hardware entered the asset register" },
  { i: 33, label: "Founded company",     note: "Demo Konsult AB · 25 000 kr share capital" },
  { i: 42, label: "Motorcycle licence",  note: "Investment in yourself · cost 23 800 kr, counted as spending, adds 0 to net worth" },
  { i: 48, label: "First rig sold",      note: "Sold for 41 000 kr · book value 38 000 kr" },
  { i: 65, label: "Motorcycle",          note: "Planned purchase · 110 000 kr from cash, 95 000 kr enters Physical assets", planned: true },
];

/* Trailing-12-month cash flow: the last 12 complete months (Nov 2025 – Oct 2026). */
export const T12 = (() => {
  const win = DATA.slice(47, 59), avg = (f: (flow: Flow) => number) => win.reduce((s, d) => s + f(d.flow!), 0) / 12;
  const income = avg(flow => flow.income), spend = avg(flow => flow.spend), dividend = avg(flow => flow.dividend);
  return { income, spend, dividend, saved: income - spend, rate: (income - spend) / income, from: "Nov 2025", to: "Oct 2026" };
})();

/* Planning assumptions (all editable in the app). Rates are nominal per year. */
export const ASSUME = {
  income: 50000,                          // net salary; bonuses and refunds left out on purpose
  spend: 30000,                           // owner's planning figure, above the trailing average
  alloc: { broker: 0.60, crypto: 0.14, cash: 0.26 },
  ret: { cash: 0.020, broker: 0.065, p2p: 0.070, crypto: 0.080 },
  retained: 17000,                        // company book profit per month
  dividend: 150000,                       // gross, each April; 80 % reaches the owner after tax
  physDep: 0.022,                         // per month
  inflation: 0.02,
  fiSpend: 30000, fiMultiple: 25,
  events: [{ i: 65, cash: -110000, physical: 95000 }],
};
export const CASES: Record<"base" | "low" | "high" | "part", { name: string; ret: Partial<Balances>; spendUp?: number; what?: string; incomeFrom?: { i: number; factor: number } }> = {
  base: { name: "Baseline", ret: {} },
  low:  { name: "Downside", ret: { broker: 0.03, crypto: -0.12 }, spendUp: 0.10, what: "equities 3 %, crypto −12 % a year, spending +10 %" },
  high: { name: "Upside", ret: { broker: 0.085, crypto: 0.15 }, what: "equities 8.5 %, crypto +15 % a year" },
  part: { name: "80 % work from 2028", ret: {}, incomeFrom: { i: 73, factor: 0.8 }, what: "net salary × 0.8 from January 2028" },
};
export const FI_TARGET = ASSUME.fiSpend * 12 * ASSUME.fiMultiple;

/* Deterministic projection: opening balances earn their class return, the monthly surplus
   (income − spending − loan principal) is allocated by fixed shares, events land on their month. */
export function project(nMonths: number, caseKey: keyof typeof CASES = 'base') {
  const c = CASES[caseKey], A = ASSUME, ret = Object.assign({}, A.ret, c.ret);
  const mr = (r: number) => Math.pow(1 + r, 1 / 12) - 1;
  const v = Object.assign({}, LATEST.v); let loan = LATEST.loan; const out = [];
  for (let t = 1; t <= nMonths; t++) {
    const i = LATEST.i + t, y = 2021 + Math.floor((i + 11) / 12), m = (i + 11) % 12;
    const before = v.cash + v.broker + v.company + v.p2p + v.physical + v.crypto - loan;
    for (const k of ["cash", "broker", "p2p", "crypto"] as const) v[k] *= 1 + mr(ret[k]);
    v.physical *= 1 - A.physDep;
    v.company += A.retained;
    if (m === 3) { const d = Math.min(A.dividend, v.company * 0.5); v.company -= d; v.cash += d * 0.8; }
    const wind = Math.min(v.p2p, 1500); v.p2p -= wind; v.cash += wind;
    const income = A.income * (c.incomeFrom && i >= c.incomeFrom.i ? c.incomeFrom.factor : 1);
    const spend = A.spend * (1 + (c.spendUp || 0));
    const principal = Math.min(loan, AMORT); loan -= principal;
    const surplus = income - spend - principal;
    v.broker += surplus * A.alloc.broker; v.crypto += surplus * A.alloc.crypto; v.cash += surplus * A.alloc.cash;
    for (const e of A.events) if (e.i === i) { v.cash += e.cash; v.physical += e.physical; }
    const r100 = (x: number) => Math.round(x / 100) * 100, snap = { ...v }; for (const { key } of CLASSES) snap[key] = r100(v[key]);
    const total = snap.cash + snap.broker + snap.company + snap.p2p + snap.physical + snap.crypto, saved = income - spend;
    out.push({ i, y, m, t, v: snap, total, loan, net: total - loan, proj: true, saved, growth: total - loan - before - saved, state: "plan" as const });
  }
  return out;
}
// First projected month (index) where net worth in today's money reaches the FI target, or null.
export function fiMonth(path: ReturnType<typeof project>) {
  for (const d of path) if (d.net / Math.pow(1 + ASSUME.inflation, d.t / 12) >= FI_TARGET) return d;
  return null;
}
