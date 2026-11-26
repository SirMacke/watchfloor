"use strict";
/* ═══ Synthetic demo persona ═══════════════════════════════════════════════
   One invented person, 60 month-ends (Dec 2021 – Nov 2026), in SEK. Deterministic
   (fixed seed). Every figure, name and rate in this file is invented. The same
   dataset feeds all five mockup pages so their numbers agree with each other. */
const AMORT = 2600;                         // student-loan principal, kr / month
function buildDemoData() {
  let seed = 20211231;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const jit = (amp) => (rnd() - 0.5) * 2 * amp;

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

  const months = [];
  let cash = 268000, brokerUnits = 512000, cryptoUnits = 655000, p2p = 96000, company = 186000, physical = 58000;
  let loan = 310000, iskDep = 262000;
  const N = 60;
  for (let i = 0; i < N; i++) {
    const y = 2021 + Math.floor((i + 11) / 12), m = (i + 11) % 12;          // m: 0 = Jan
    let contribution = 0, flow = null, iskIn = 0;                           // new money in
    if (i > 0) {
      const yearIdx = y - 2022;
      contribution = Math.round((13500 + yearIdx * 1900 + jit(4500)) / 100) * 100;
      const extra = (m === 5 || m === 11) ? 9000 : 0;                        // tax refund in June, bonus in December
      contribution += extra;
      cash += contribution;
      const buy = 7000 + yearIdx * 1000;                                     // monthly fund purchase
      cash -= buy; brokerUnits += buy / EQUITY[i]; iskIn = Math.round(buy * 0.6 / 100) * 100;
      const dca = 2500; cash -= dca; cryptoUnits += dca / CRYPTO[i];         // small recurring crypto buy
      p2p *= 1.0065;                                                         // interest reinvested
      if (y === 2023 && m === 6) p2p -= 9500;                                // one default written off
      if (y >= 2025) { const out = Math.min(p2p, 1500); p2p -= out; cash += out; }   // slow wind-down
      const profit = [10500, 14500, 19500, 23500, 27000][yearIdx];           // retained earnings
      company += profit * (0.55 + rnd() * 0.9);
      let dividend = 0;
      if (m === 3) { const div = [66000, 78000, 98000, 118000, 138000][yearIdx]; company -= div; dividend = div * 0.8; cash += dividend; }
      if (y === 2024 && m === 8) { company += 25000; cash -= 25000; }         // second company founded
      physical *= 0.978;                                                     // depreciation
      if (y === 2023 && m === 7) { physical += 86000; cash -= 86000; }        // mining rigs, batch 1
      if (y === 2024 && m === 1) { physical += 124000; cash -= 124000; }      // mining rigs, batch 2
      if (y === 2025 && m === 11) { physical -= 38000; cash += 41000; }       // one rig resold
      if ((y === 2024 && m === 2) || (y === 2025 && m === 0) || (y === 2025 && m === 6)) {   // profit-taking
        const sold = cryptoUnits * 0.2; cryptoUnits -= sold; cash += sold * CRYPTO[i] * 0.97;
      }
      if (cash > 520000) { const sweep = 150000; cash -= sweep; brokerUnits += sweep / EQUITY[i]; iskIn += sweep * 0.6; }
      cash += jit(7000);
      loan -= AMORT; iskDep += iskIn;
      // Personal cash flow that explains the contribution: income − spending − loan principal = new money in.
      const salary = 40000 + yearIdx * 2500;
      flow = { salary, other: extra, dividend, spend: salary + extra - contribution - AMORT, amort: AMORT };
      flow.income = flow.salary + flow.other; flow.saved = flow.income - flow.spend;
    }
    const r100 = (x) => Math.round(x / 100) * 100;
    const v = { cash: r100(cash), broker: r100(brokerUnits * EQUITY[i]), company: r100(company),
                p2p: r100(p2p), physical: r100(physical), crypto: r100(cryptoUnits * CRYPTO[i]) };
    const isk = { value: r100(v.broker * (i === N - 1 ? 0.583 : 0.585)), deposit: iskIn, cumDep: iskDep };
    let state = i === N - 1 ? "open" : (i <= 18 ? "backfill" : "closed"), gap = null;
    // Two kinds of hole (plan §5.2): "unknown" = no evidence for an account, "incomplete" = a price or FX rate is missing.
    if (i === 3 || i === 4) { gap = { key: "p2p", who: "Demo P2P", why: "no statement found for this month" }; v.p2p = 0; state = "unknown"; }
    if (i === 55) { gap = { key: "broker", who: "Social trading · USD", why: "no USD/SEK rate at month-end" }; v.broker = r100(v.broker * 0.853); state = "incomplete"; }
    const total = v.cash + v.broker + v.company + v.p2p + v.physical + v.crypto;
    months.push({ i, y, m, v, total, loan, net: total - loan, contribution, flow, isk, state, gap, revised: i === 51 });
  }
  return months;
}

/* ═══ Model ════════════════════════════════════════════════════════════════ */
const DATA = buildDemoData();
const LATEST = DATA[DATA.length - 1], PREV = DATA[DATA.length - 2], YEAR_AGO = DATA[DATA.length - 13], FIRST = DATA[0];

// Fixed order = stack order, bottom → top. Colour follows the class, never its rank.
const CLASSES = [
  { key: "cash",     name: "Cash & savings",    liquid: true,  href: "#" },
  { key: "broker",   name: "Brokerage",         liquid: true,  href: "mockup-account.html" },
  { key: "company",  name: "Private companies", liquid: false, href: "mockup-company.html" },
  { key: "p2p",      name: "P2P lending",       liquid: false, href: "#" },
  { key: "physical", name: "Physical assets",   liquid: false, href: "#" },
  { key: "crypto",   name: "Crypto",            liquid: true,  href: "#" },
];
const KONSULT_EQUITY = 229000;              // Demo Konsult AB book equity, see the company page
// Accounts: [name, share of class now, share of class at last close]
const ACCOUNTS = {
  cash:     [["Demo Bank · Spending", .11, .13], ["Demo Bank · Savings", .64, .63], ["Demo Bank · EUR buffer", .25, .24]],
  broker:   [["Demo Broker · ISK", .583, .585], ["Demo Broker · KF", .27, .268], ["Social trading · USD", .147, .147]],
  company:  [["Exempel Holding AB", .72, .725], ["Demo Konsult AB", .28, .275]],
  p2p:      [["Demo P2P", 1, 1]],
  physical: [["Mining rigs (3)", .62, .625], ["Camera & audio kit", .25, .245], ["Resale stock", .13, .13]],
  crypto:   [["Demo Exchange", .30, .33], ["Cold wallet · BTC", .56, .54], ["Cold wallet · ETH", .14, .13]],
};
const SOURCES = [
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
const REFERENCE = [
  ["USD/SEK", "9.482", -0.3], ["EUR/SEK", "10.964", 0.1], ["BTC/SEK", "968 400", 3.5], ["ETH/SEK", "33 120", 2.1],
  ["Global equity index", "148.0", 2.1], ["Nordic equity index", "2 741", 1.4], ["Policy rate", "1.75 %", 0], ["Inflation, 12 mo", "1.9 %", 0],
];
// Life milestones. `i` is the month index (0 = Dec 2021, 59 = Nov 2026, 60+ = planned).
const MILESTONES = [
  { i: 20, label: "First mining rigs",   note: "86 000 kr of hardware entered the asset register" },
  { i: 33, label: "Founded company",     note: "Demo Konsult AB · 25 000 kr share capital" },
  { i: 42, label: "Motorcycle licence",  note: "Investment in yourself · cost 23 800 kr, counted as spending, adds 0 to net worth" },
  { i: 48, label: "First rig sold",      note: "Sold for 41 000 kr · book value 38 000 kr" },
  { i: 65, label: "Motorcycle",          note: "Planned purchase · 110 000 kr from cash, 95 000 kr enters Physical assets", planned: true },
];

/* Trailing-12-month cash flow: the last 12 complete months (Nov 2025 – Oct 2026). */
const T12 = (() => {
  const win = DATA.slice(47, 59), avg = (f) => win.reduce((s, d) => s + f(d), 0) / 12;
  const income = avg(d => d.flow.income), spend = avg(d => d.flow.spend), dividend = avg(d => d.flow.dividend);
  return { income, spend, dividend, saved: income - spend, rate: (income - spend) / income, from: "Nov 2025", to: "Oct 2026" };
})();

/* Planning assumptions (all editable in the app). Rates are nominal per year. */
const ASSUME = {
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
const CASES = {
  base: { name: "Baseline", ret: {} },
  low:  { name: "Downside", ret: { broker: 0.03, crypto: -0.12 }, spendUp: 0.10, what: "equities 3 %, crypto −12 % a year, spending +10 %" },
  high: { name: "Upside", ret: { broker: 0.085, crypto: 0.15 }, what: "equities 8.5 %, crypto +15 % a year" },
  part: { name: "80 % work from 2028", ret: {}, incomeFrom: { i: 73, factor: 0.8 }, what: "net salary × 0.8 from January 2028" },
};
const FI_TARGET = ASSUME.fiSpend * 12 * ASSUME.fiMultiple;

/* Deterministic projection: opening balances earn their class return, the monthly surplus
   (income − spending − loan principal) is allocated by fixed shares, events land on their month. */
function project(nMonths, caseKey) {
  const c = CASES[caseKey || "base"], A = ASSUME, ret = Object.assign({}, A.ret, c.ret);
  const mr = (r) => Math.pow(1 + r, 1 / 12) - 1;
  const v = Object.assign({}, LATEST.v); let loan = LATEST.loan; const out = [];
  for (let t = 1; t <= nMonths; t++) {
    const i = LATEST.i + t, y = 2021 + Math.floor((i + 11) / 12), m = (i + 11) % 12;
    const before = v.cash + v.broker + v.company + v.p2p + v.physical + v.crypto - loan;
    for (const k of ["cash", "broker", "p2p", "crypto"]) v[k] *= 1 + mr(ret[k]);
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
    const r100 = (x) => Math.round(x / 100) * 100, snap = {}; for (const k in v) snap[k] = r100(v[k]);
    const total = snap.cash + snap.broker + snap.company + snap.p2p + snap.physical + snap.crypto, saved = income - spend;
    out.push({ i, y, m, t, v: snap, total, loan, net: total - loan, proj: true, saved, growth: total - loan - before - saved, state: "plan" });
  }
  return out;
}
// First projected month (index) where net worth in today's money reaches the FI target, or null.
function fiMonth(path) {
  for (const d of path) if (d.net / Math.pow(1 + ASSUME.inflation, d.t / 12) >= FI_TARGET) return d;
  return null;
}

/* ═══ Formatting ═══════════════════════════════════════════════════════════ */
const state = { privacy: false, wall: false, theme: "dark" };
const NB = " ", GS = " ", MINUS = "−";   // NB before units, GS groups thousands
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const group = (n) => Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, GS);
const MASK = "•••" + GS + "•••";
const kr = (n) => state.privacy ? MASK : (n < 0 ? MINUS : "") + group(n);
const krSigned = (n) => state.privacy ? MASK : (n < 0 ? MINUS : "+") + group(n);
const krU = (n) => kr(n) + NB + "kr";
const num = (n, dp) => (n < 0 ? MINUS : "") + Math.abs(n).toFixed(dp).replace(/\B(?=(\d{3})+(?!\d))/g, GS);
const pctSigned = (x, dp = 1) => (x < 0 ? MINUS : "+") + Math.abs(x * 100).toFixed(dp) + NB + "%";
const pct = (x, dp = 0) => (x < 0 ? MINUS : "") + Math.abs(x * 100).toFixed(dp) + NB + "%";
const share = (x) => (x * 100).toFixed(x < 0.0995 ? 1 : 0) + NB + "%";
const compact = (n) => {
  const a = Math.abs(n), s = n < 0 ? MINUS : "";
  if (a >= 1e6) return s + (a / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(/\.?0+$/, "") + "M";
  if (a >= 1e3) return s + Math.round(a / 1e3) + "k";
  return s + String(Math.round(a));
};
const dir = (n) => n > 0 ? "up" : n < 0 ? "down" : "flat";
const arrow = (n) => n > 0 ? "▲" : n < 0 ? "▼" : "–";
const monthName = (d, long) => (long ? MONTH : MON)[d.m] + " " + d.y;
// privacy mode re-expresses chart values as an index where `ref` = 100
const scaleFor = (ref) => state.privacy ? { k: 100 / ref, tick: (v) => String(Math.round(Math.abs(v))) } : { k: 1, tick: compact };

const $ = (s) => document.querySelector(s);
const SVGNS = "http://www.w3.org/2000/svg";
const sv = (tag, attrs, parent) => { const n = document.createElementNS(SVGNS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (parent) parent.appendChild(n); return n; };
const el = (tag, cls, text, parent) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; if (parent) parent.appendChild(n); return n; };
const icon = (id, cls) => { const s = sv("svg", { class: "ico " + (cls || "") }); sv("use", { href: "#i-" + id }, s); return s; };
const delta = (parent, n, text) => { const d = el("span", dir(n), null, parent); el("span", "arr", arrow(n), d); d.append(" " + text); return d; };

/* tooltip building blocks */
const tipHead = (tip, title, tag, tagIcon) => { const h = el("div", "tip-h", null, tip); el("span", "", title, h); const t = el("span", "tip-tag", null, h); if (tagIcon) t.append(icon(tagIcon[0], tagIcon[1])); t.append(tag || ""); return h; };
const tipTotal = (tip, value) => { const t = el("div", "tip-total", null, tip); el("span", "v", value, t); return el("span", "d", null, t); };
const tipRow = (tip, color, name, value, extra, cls) => {
  const r = el("div", "tip-row" + (extra == null ? " two" : "") + (cls ? " " + cls : ""), null, tip);
  const key = el("span", "key", null, r); if (color) key.style.background = color;
  el("span", "n", name, r); el("span", "v", value, r); if (extra != null) el("span", "p", extra, r); return r;
};

function dataTable(wrap, cols, rows) {
  wrap.replaceChildren();
  const t = el("table", "data", null, wrap), hr = el("tr", "", null, el("thead", "", null, t));
  for (const c of cols) el("th", "", c, hr);
  const tb = el("tbody", "", null, t);
  for (const r of rows) { const tr = el("tr", "", null, tb); r.forEach((c, j) => el("td", j === 1 ? "t" : "", c, tr)); }
}

/* ═══ Column chart ═════════════════════════════════════════════════════════
   One component for every page. A datum is one time slot:
     { up: [[cls, value]…], down: [[cls, value]…], tick, proj, open, part, cap, track, rev, major, minor }
   `up` stacks above the baseline, `down` below it (liabilities, outflows), `tick` marks the net.
   Options: scale, tick (formatter), lines, band {lo, hi}, divider {index, left, right}, hlines,
   flags, notes, endLabels, tip(d, i, el), maxBar, padRight, animate, pinned. One y-axis, always. */
function niceStep(max, target) {
  const raw = max / target, pow = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const k of [1, 2, 2.5, 5, 10]) if (raw <= k * pow) return k * pow;
  return 10 * pow;
}
function columnChart(host, cfg) {
  const svg = host.querySelector("svg"), tip = host.querySelector(".tip");
  const W = host.clientWidth, H = host.clientHeight;
  if (!W || !H) return;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.replaceChildren();
  svg.classList.toggle("rise", !!cfg.animate);
  const data = cfg.data, n = data.length, k = cfg.scale || 1, fmt = cfg.tick || compact;
  const sum = (a) => a ? a.reduce((s, p) => s + Math.max(0, p[1]), 0) : 0;
  const ups = data.map(d => sum(d.up) * k), downs = data.map(d => sum(d.down) * k);
  let maxUp = Math.max(...ups), maxDown = Math.max(0, ...downs);
  for (const d of data) if (d.tick != null) { maxUp = Math.max(maxUp, d.tick * k); maxDown = Math.max(maxDown, -d.tick * k); }
  for (const l of cfg.lines || []) for (const v of l.values) if (v != null) maxUp = Math.max(maxUp, v * k);
  if (cfg.band) for (const v of cfg.band.hi) if (v != null) maxUp = Math.max(maxUp, v * k);
  for (const h of cfg.hlines || []) maxUp = Math.max(maxUp, h.value * k * 1.04);

  const flags = cfg.flags || [], hasFlags = flags.length > 0 || !!cfg.divider;
  const hasMajor = data.some(d => d.major), hasTrack = data.some(d => d.track);
  const padL = (cfg.padLeft || 2.9) * rem, padR = (cfg.padRight || 0.5) * rem;
  const showMinor = data.some(d => d.minor) && (cfg.minor === true || (W - padL - padR) / n >= 1.9 * rem);
  const twoRows = flags.length > 2 || (!!cfg.divider && flags.length > 0);
  const laneH = (twoRows ? 2.15 : 1.2) * rem;        // top lane: one or two label rows
  const m = { l: padL, r: padR, t: (cfg.padTop == null ? 1.5 : cfg.padTop) * rem + (hasFlags ? laneH : 0),
              b: (0.45 + (hasTrack ? 0.5 : 0) + (showMinor ? 1.0 : 0) + (hasMajor ? 1.1 : 0)) * rem };
  const step = niceStep(maxUp, cfg.ticks || 5), top = Math.ceil(maxUp / step - 1e-9) * step;
  const mirrored = maxDown > top * 0.25;
  const bottom = maxDown === 0 ? 0 : mirrored ? Math.ceil(maxDown / step - 1e-9) * step : maxDown * 1.15;
  const pw = W - m.l - m.r, ph = H - m.t - m.b, yB = m.t + ph;
  const Y = (v) => m.t + (top - v) / (top + bottom) * ph, y0 = Y(0);
  const slot = pw / n, bw = Math.max(3, Math.min((cfg.maxBar || 1.5) * rem, Math.round(slot * 0.7)));
  const X = (i) => m.l + slot * i + (slot - bw) / 2, CX = (i) => m.l + slot * (i + 0.5);
  const gap = Math.max(1.5, rem / 8), rad = Math.min(rem / 4, bw / 2);
  const laneY = m.t - laneH;

  const hover = sv("rect", { class: "hoverband", x: 0, y: laneY - 0.2 * rem, width: slot, height: yB - laneY + 0.2 * rem, rx: 2 }, svg);
  // grid + y ticks (clean numbers, solid hairlines)
  for (let v = mirrored ? -bottom : 0; v <= top + 1e-9; v += step) {
    const y = Math.round(Y(v)) + 0.5, zero = Math.abs(v) < 1e-9;
    sv("line", { class: zero ? "axis" : "grid", x1: m.l, x2: W - m.r, y1: y, y2: y }, svg);
    sv("text", { x: m.l - 0.5 * rem, y, "text-anchor": "end", "dominant-baseline": "middle" }, svg).textContent = fmt(zero ? 0 : v);
  }
  // time axis: group separators + labels
  const minorY = yB + (hasTrack ? 0.5 : 0) * rem + 1.05 * rem, majorY = (showMinor ? minorY : yB + (hasTrack ? 0.5 : 0) * rem) + 1.1 * rem;
  if (hasMajor) {
    let from = 0;
    const label = (a, b) => { if ((b - a) * slot >= 2.4 * rem) sv("text", { class: "year", x: m.l + slot * (a + b) / 2, y: majorY, "text-anchor": "middle" }, svg).textContent = data[a].major; };
    data.forEach((d, i) => {
      if (i > 0 && d.major !== data[i - 1].major) {
        const x = Math.round(m.l + slot * i) + 0.5;
        sv("line", { class: "yearline", x1: x, x2: x, y1: m.t - 0.4 * rem, y2: majorY + 0.3 * rem }, svg);
        label(from, i); from = i;
      }
    });
    label(from, n);
  }
  // scenario range behind the projected columns
  let bandIdx = [];
  if (cfg.band) {
    bandIdx = data.map((d, i) => i).filter(i => cfg.band.hi[i] != null);
    const hi = bandIdx.map(i => `${CX(i).toFixed(1)} ${Y(cfg.band.hi[i] * k).toFixed(1)}`);
    const lo = bandIdx.map(i => `${CX(i).toFixed(1)} ${Y(cfg.band.lo[i] * k).toFixed(1)}`).reverse();
    sv("path", { class: "sband", d: "M" + hi.concat(lo).join("L") + "Z" }, svg);
  }
  for (const h of cfg.hlines || []) {
    const y = Math.round(Y(h.value * k)) + 0.5;
    sv("line", { class: "hline", x1: m.l, x2: W - m.r, y1: y, y2: y }, svg);
    const t = sv("text", { class: "note", x: m.l + 0.4 * rem, y: y - 0.4 * rem }, svg);
    for (const [s, strong] of h.parts) sv("tspan", strong ? { class: "strong" } : {}, t).textContent = s;
  }

  // thin the slot labels when they would touch (always keeps the last one)
  const minorEvery = Math.max(1, Math.ceil((Math.max(...data.map(d => (d.minor || "").length)) * 0.42 * rem + 4) / slot));
  const cols = [], tops = [];
  data.forEach((d, i) => {
    const g = sv("g", { class: "col" + (d.open ? " is-open" : "") + (d.proj ? " proj" : "") + (d.part ? " part" : "") }, svg);
    if (cfg.animate) g.style.setProperty("--d", Math.round(i / n * 420) + "ms");
    const x = X(i);
    const upParts = (d.up || []).map(p => [p[0], p[1] * k]).filter(p => p[1] > 0);
    let acc = 0;
    upParts.forEach(([key, v], j) => {
      const yb = Y(acc); acc += v; const isTop = j === upParts.length - 1;
      let yt = Y(acc) + (isTop ? 0 : gap); if (yb - yt < 1) yt = yb - 1;           // 2px surface gap between segments
      if (isTop) {
        const r = Math.min(rad, yb - yt);
        sv("path", { class: "seg-" + key, d: `M${x} ${yb}V${yt + r}Q${x} ${yt} ${x + r} ${yt}H${x + bw - r}Q${x + bw} ${yt} ${x + bw} ${yt + r}V${yb}Z` }, g);
      } else sv("rect", { class: "seg-" + key, x, y: yt, width: bw, height: yb - yt }, g);
    });
    const topY = Y(acc); tops.push(topY);
    const downParts = (d.down || []).map(p => [p[0], p[1] * k]).filter(p => p[1] > 0);
    let dacc = 0;
    downParts.forEach(([key, v], j) => {
      const yt = Y(-dacc) + (j === 0 ? 1.5 : gap); dacc += v; const isEnd = j === downParts.length - 1;
      let yb = Y(-dacc); if (yb - yt < 1) yb = yt + 1;
      if (isEnd) {
        const r = Math.min(rad, yb - yt);
        sv("path", { class: "seg-" + key, d: `M${x} ${yt}V${yb - r}Q${x} ${yb} ${x + r} ${yb}H${x + bw - r}Q${x + bw} ${yb} ${x + bw} ${yb - r}V${yt}Z` }, g);
      } else sv("rect", { class: "seg-" + key, x, y: yt, width: bw, height: yb - yt }, g);
    });
    if (d.cap) sv("rect", { class: "cap", x, y: topY - gap - 0.4 * rem, width: bw, height: 0.4 * rem, rx: 1 }, g);
    if (d.tick != null) {                                                        // net marker with a surface ring
      const ty = Y(d.tick * k);
      sv("rect", { class: "tick-ring", x: x - 2, y: ty - 2.5, width: bw + 4, height: 5 }, g);
      sv("rect", { class: "tick", x: x - 1.5, y: ty - 1, width: bw + 3, height: 2, rx: 1 }, g);
    }
    if (d.track) {
      const ty = yB + 0.3 * rem, th = Math.max(2, rem / 8);
      if (d.track === "unknown") sv("rect", { class: "prov-unknown", x: x + 0.5, y: ty - 0.5, width: Math.max(2, bw - 1), height: th + 1, rx: 1 }, g);
      else sv("rect", { class: "prov-" + d.track, x, y: ty, width: bw, height: th, rx: 1 }, g);
      if (d.rev) sv("circle", { class: "rev", cx: x + bw / 2, cy: ty + th + 0.3 * rem, r: Math.max(1.5, rem / 10) }, g);
    }
    if (showMinor && d.minor && (n - 1 - i) % minorEvery === 0) sv("text", { x: x + bw / 2, y: minorY, "text-anchor": "middle" }, svg).textContent = d.minor;
    cols.push(g);
  });

  if (cfg.band && bandIdx.length) for (const side of ["hi", "lo"])
    sv("path", { class: "sband-edge", d: "M" + bandIdx.map(i => `${CX(i).toFixed(1)} ${Y(cfg.band[side][i] * k).toFixed(1)}`).join("L") }, svg);
  for (const l of cfg.lines || []) {
    const pts = l.values.map((v, i) => v == null ? null : [CX(i), Y(v * k)]).filter(Boolean);
    if (pts.length < 2) continue;
    const dd = "M" + pts.map(p => p[0].toFixed(1) + " " + p[1].toFixed(1)).join("L");
    sv("path", { class: "ln-ring", d: dd }, svg); sv("path", { class: "ln " + (l.cls || ""), d: dd }, svg);
    const e = pts[pts.length - 1]; sv("circle", { class: "ln-dot", cx: e[0], cy: e[1], r: 4 }, svg);
  }

  // top lane: "today" divider and milestone flags
  const taken = [[], []];
  const free = (row, a, b) => a >= m.l - 2 && b <= W - 2 && !taken[row].some(([p, q]) => a < q + 6 && b > p - 6);
  if (cfg.divider) {
    const x = Math.round(m.l + slot * cfg.divider.index) + 0.5;
    sv("line", { class: "today", x1: x, x2: x, y1: laneY - 0.1 * rem, y2: yB }, svg);
    const t = sv("text", { class: "today-l", x: x + 0.4 * rem, y: laneY + 0.5 * rem }, svg); t.textContent = cfg.divider.label;
    const tw = t.getComputedTextLength(), hitR = flags.some(f => CX(f.index) > x - 2 && CX(f.index) - 2 < x + 0.9 * rem + tw);
    if (hitR) { t.setAttribute("y", laneY + 1.45 * rem); taken[1].push([x - 2, x + 0.4 * rem + tw]); taken[0].push([x - 1, x + 1]); }   // a flag sits where the label would go: use the second row
    else { taken[0].push([x - 2, x + 0.4 * rem + tw]); taken[1].push([x - 1, x + 1]); }
  }
  for (const f of flags) taken[0].push([CX(f.index) - 1, CX(f.index) + 0.55 * rem]);
  const rows2 = twoRows ? [0, 1] : [0];
  for (const f of flags) {
    const cx = Math.round(CX(f.index)) + 0.5, fy = laneY + 0.1 * rem, fw = 0.5 * rem, fh = 0.4 * rem;
    sv("path", { class: "flag" + (f.planned ? " planned" : ""), d: `M${cx} ${fy}h${fw}l${-fw * 0.3} ${fh / 2}l${fw * 0.3} ${fh / 2}h${-fw}Z` }, svg);
    const lt = sv("text", { class: "flag-l" }, svg); lt.textContent = f.label;
    const w = lt.getComputedTextLength(), r1 = cx + fw + 0.4 * rem, l1 = cx - 0.5 * rem, r2 = cx + 0.4 * rem; let row = -1;
    const put = (rw, x, anchor) => { lt.setAttribute("x", x); lt.setAttribute("y", laneY + (0.5 + rw * 0.95) * rem); lt.setAttribute("text-anchor", anchor); taken[rw].push(anchor === "end" ? [x - w, x] : [x, x + w]); row = rw; };
    if (free(0, r1, r1 + w)) put(0, r1, "start");
    else if (rows2.length > 1 && free(1, r2, r2 + w)) put(1, r2, "start");
    else if (free(0, l1 - w, l1)) put(0, l1, "end");
    else if (rows2.length > 1 && free(1, l1 - w, l1)) put(1, l1, "end");
    else lt.remove();
    sv("line", { class: "flag-pole", x1: cx, x2: cx, y1: fy, y2: Math.min(fy + (row === 1 ? 1.55 : 0.75) * rem, Math.max(fy + fh, tops[f.index] - 0.25 * rem)) }, svg);
  }

  // selective direct labels
  for (const nt of cfg.notes || []) {
    const i = nt.i; let y = tops[i] - 0.55 * rem, x = nt.anchor === "end" ? X(i) + bw : CX(i);
    if (nt.leader) {
      const near = tops.slice(Math.max(0, i - 5), i + 6); y = Math.min(...near) - 1.05 * rem;
      sv("line", { class: "leader", x1: CX(i), x2: CX(i), y1: y + 0.35 * rem, y2: tops[i] - 0.25 * rem }, svg);
    }
    const t = sv("text", { class: "note", x, y, "text-anchor": nt.anchor || "middle" }, svg);
    for (const [s, strong] of nt.parts) sv("tspan", strong ? { class: "strong" } : {}, t).textContent = s;
  }
  if (cfg.endLabels) {
    const ls = cfg.endLabels.map(l => ({ l, y: Y(l.value * k) })).sort((a, b) => a.y - b.y);
    for (let j = 1; j < ls.length; j++) if (ls[j].y - ls[j - 1].y < 0.95 * rem) ls[j].y = ls[j - 1].y + 0.95 * rem;
    for (const { l, y } of ls) {
      const t = sv("text", { class: "note", x: W - m.r + 0.45 * rem, y, "dominant-baseline": "middle" }, svg);
      for (const [s, strong] of l.parts) sv("tspan", strong ? { class: "strong" } : {}, t).textContent = s;
    }
  }

  // hit targets: the whole slot, taller than the mark
  data.forEach((d, i) => {
    const r = sv("rect", { class: "hit", x: m.l + slot * i, y: laneY - 0.2 * rem, width: slot, height: H - laneY }, svg);
    r.addEventListener("pointerenter", (e) => activate(i, e));
    r.addEventListener("pointermove", (e) => activate(i, e));
  });

  const cc = host._cc = { n, active: null, pinned: cfg.pinned == null ? null : cfg.pinned };
  function activate(i, evt) {
    if (cc.active !== i) {
      cols.forEach((c, j) => c.classList.toggle("is-active", j === i));
      svg.classList.add("has-active"); hover.setAttribute("x", m.l + slot * i);
      tip.replaceChildren(); cfg.tip(data[i], i, tip); cc.active = i;
    }
    const tw = tip.offsetWidth, th = tip.offsetHeight, cx = CX(i), off = slot / 2 + 10;
    let left = cx + off; if (left + tw > W - 4) left = cx - off - tw; if (left < 4) left = 4;
    const py = evt ? evt.clientY - host.getBoundingClientRect().top : m.t + 12;
    tip.style.left = left + "px"; tip.style.top = Math.max(4, Math.min(H - th - 4, py - th / 2)) + "px"; tip.classList.add("on");
  }
  function hide() { svg.classList.remove("has-active"); cols.forEach(c => c.classList.remove("is-active")); tip.classList.remove("on"); cc.active = null; }
  cc.activate = activate; cc.hide = hide;
  if (!host._wired) {
    host._wired = true;
    host.addEventListener("pointerleave", () => { host._cc.pinned = null; host._cc.hide(); });
    host.addEventListener("focus", () => { if (host._cc.active == null) host._cc.activate(host._cc.n - 1, null); });
    host.addEventListener("blur", () => { if (host._cc.pinned == null) host._cc.hide(); });
    host.addEventListener("keydown", (e) => {
      const c = host._cc, cur = c.active == null ? c.n - 1 : c.active;
      if (e.key === "Escape") { c.hide(); return; }
      const to = { ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: c.n - 1 }[e.key];
      if (to == null) return; e.preventDefault(); c.activate(Math.max(0, Math.min(c.n - 1, to)), null);
    });
  }
  if (cc.pinned != null && cc.pinned >= 0 && cc.pinned < n) activate(cc.pinned, null); else hide();
}

/* ═══ Shell: nav, theme, privacy, URL flags ════════════════════════════════
   Shared flags: #privacy, #light. Pages add their own through `onFlag(key, value)`. */
function initShell(page, opts) {
  const render = opts.render, onFlag = opts.onFlag, charts = opts.charts || (() => render(false));
  document.querySelectorAll("[data-nav]").forEach(a => { if (a.dataset.nav === page) a.setAttribute("aria-current", "page"); });
  for (const tok of location.hash.replace(/^#/, "").split(/[,&]/).filter(Boolean)) {
    const [k, v] = tok.split("=");
    if (k === "privacy") state.privacy = true; else if (k === "light") state.theme = "light"; else if (onFlag) onFlag(k, v);
  }
  const apply = (animate) => {
    const root = document.documentElement;
    root.dataset.theme = state.theme; root.dataset.mode = state.wall ? "wall" : "desk"; root.dataset.privacy = state.privacy ? "on" : "off";
    $("#btnPrivacy").setAttribute("aria-pressed", state.privacy); $("#btnTheme").setAttribute("aria-pressed", state.theme === "light");
    render(animate);
  };
  $("#btnPrivacy").addEventListener("click", () => { state.privacy = !state.privacy; apply(false); });
  $("#btnTheme").addEventListener("click", () => { state.theme = state.theme === "light" ? "dark" : "light"; apply(false); });
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === "p") { state.privacy = !state.privacy; apply(false); } else if (key === "t") { state.theme = state.theme === "light" ? "dark" : "light"; apply(false); }
  });
  // carry theme and privacy across the mockup pages
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[href^='mockup-']"); if (!a) return;
    const flags = [state.theme === "light" ? "light" : "", state.privacy ? "privacy" : ""].filter(Boolean).join(",");
    a.setAttribute("href", a.getAttribute("href").split("#")[0] + (flags ? "#" + flags : ""));
  });
  let raf = 0;
  const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => charts()); });
  document.querySelectorAll(".plot").forEach(p => ro.observe(p));
  apply(true);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => charts());
  return apply;
}
