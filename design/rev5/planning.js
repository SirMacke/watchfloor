"use strict";

(() => {
  const { el, fmt, money, plotFrame, plotLabel, svgMark, hairline, topBar } = Floor;
  const classNames = { cash: "Cash", broker: "Brokerage", company: "Companies", p2p: "P2P", physical: "Physical", crypto: "Crypto" };
  const start = PREV;
  const host = $("#plan-chart");
  const fixtureReturns = { ...ASSUME.ret, company: 0, physical: (Math.pow(1 - ASSUME.physDep, 12) - 1) };
  const defaults = { income: T12.income, spending: T12.spend, inflation: ASSUME.inflation, salary: ASSUME.inflation, ...fixtureReturns };
  const assumptions = { ...defaults };
  const salaryShare = DATA.slice(start.i - 11, start.i + 1).reduce((n, d) => n + d.flow.salary, 0) / (12 * T12.income);
  let real = true, years, paths, active = -1, centers;
  const fields = new Map();
  const tooltip = Floor.chartTooltip(host, { onNavigate(key) {
    const i = active < 0 ? 0 : active;
    inspect(key === "Home" ? 0 : key === "End" ? years.length - 1 : Math.max(0, Math.min(years.length - 1, i + (key === "ArrowLeft" ? -1 : 1))));
  } });
  function field(group, key, title, unit, isRate) {
    const row = el("label", "input-row", null, group);
    const caption = el("span", "input-label", null, row);
    if (Floor.palette[key]) el("i", "swatch", null, caption).style.setProperty("--swatch", Floor.palette[key]);
    caption.append(title);
    const control = el("span", "numeric-control", null, row);
    const input = el("input", "mono", null, control);
    input.type = "number";
    input.id = "input-" + key;
    input.setAttribute("aria-label", title + " (" + unit + ")");
    input.min = isRate ? "-50" : "0";
    input.max = isRate ? "50" : "500000";
    input.step = isRate ? ".1" : "1";
    el("span", "micro mono", unit, control);
    fields.set(key, { input, isRate });
    input.addEventListener("input", () => {
      if (input.value === "" || !input.validity.valid) return;
      assumptions[key] = input.valueAsNumber / (isRate ? 100 : 1);
      update();
    });
    input.addEventListener("blur", () => fill(key));
  }
  function fill(key) {
    const { input, isRate } = fields.get(key);
    input.value = isRate ? (assumptions[key] * 100).toFixed(1) : Math.round(assumptions[key]);
  }
  function group(title, unit) {
    const group = el("div", "input-group", null, $("#inputs"));
    const header = el("div", "section-line", null, group);
    el("h3", "", title, header);
    el("span", "micro mono", unit, header);
    return group;
  }
  const flow = group("Cash flow", "12M average");
  field(flow, "income", "Income", "SEK/mo", false);
  field(flow, "spending", "Spending", "SEK/mo", false);
  const growth = group("Growth", "Annual");
  field(growth, "inflation", "Inflation", "%", true);
  field(growth, "salary", "Salary growth", "%", true);
  const returns = group("Returns", "Annual · nominal");
  for (const asset of CLASSES) field(returns, asset.key, classNames[asset.key], "%", true);
  for (const key of fields.keys()) fill(key);

  // Start from the closed October balances. Keep transfers, distributions and loan principal
  // inside the balance sheet, with only dividend tax reducing consolidated wealth.
  function simulate(kind) {
    const a = assumptions, balances = { ...start.v }, annual = { ...a };
    let loan = start.loan, fi = null;
    if (kind === "low" || kind === "high") {
      for (const [key, value] of Object.entries(CASES[kind].ret)) annual[key] += value - ASSUME.ret[key];
    }
    const monthly = Object.fromEntries(CLASSES.map(({ key }) => [key, Math.pow(1 + annual[key], 1 / 12)]));
    function point(t, y, m) {
      const deflator = Math.pow(1 + a.inflation, t / 12);
      const net = Object.values(balances).reduce((acc, n) => acc + n, -loan);
      const d = { t, y, m, net, deflator, balances: { ...balances }, loan };
      if (!fi && net >= FI_TARGET * deflator) fi = d;
      return d;
    }
    const rows = [point(0, start.y, start.m)];
    for (let t = 1; t <= 360; t++) {
      const i = start.i + t, y = start.y + Math.floor((start.m + t) / 12), m = (start.m + t) % 12;
      for (const { key } of CLASSES) balances[key] *= monthly[key];
      balances.company += ASSUME.retained;
      if (m === 3) {
        const dividend = Math.min(ASSUME.dividend, Math.max(0, balances.company) * .5);
        balances.company -= dividend;
        balances.cash += dividend * .8;
      }
      const wind = Math.min(balances.p2p, 1500);
      balances.p2p -= wind;
      balances.cash += wind;
      const pay = kind === "part" && i >= CASES.part.incomeFrom.i ? CASES.part.incomeFrom.factor : 1;
      // The T12 income also contains a refund and bonus. Only the salary portion changes with work hours.
      const income = a.income * (1 - salaryShare + salaryShare * pay * (1 + a.salary) ** (t / 12));
      const spend = a.spending * (1 + a.inflation) ** (t / 12) * (1 + (CASES[kind].spendUp || 0));
      const principal = Math.min(AMORT, loan);
      loan -= principal;
      for (const [key, share] of Object.entries(ASSUME.alloc)) balances[key] += (income - spend - principal) * share;
      for (const event of ASSUME.events) if (event.i === i) {
        balances.cash += event.cash;
        balances.physical += event.physical;
      }
      const d = point(t, y, m);
      if (m === 11 && y <= 2040 && y > start.y) rows.push(d);
    }
    return { rows, fi };
  }
  const value = (d, n = d.net) => real ? n / d.deflator : n;
  const compactAmount = (n) => (n / 1e6).toFixed(2) + "M";
  function inspect(index, clientY) {
    active = index;
    const base = years[index], scenario = paths.part.rows[index];
    const tip = tooltip.reset(monthName(base), real ? "Real" : "Nominal", money(value(base)));
    Floor.tipRows(tip, [["80% pay", money(value(scenario))], ["Downside", money(value(paths.low.rows[index]))], ["Upside", money(value(paths.high.rows[index]))]]);
    tooltip.show(centers[index], clientY);
  }
  function renderChart() {
    tooltip.hide();
    const { svg, width, height } = plotFrame(host);
    const left = width < 500 ? 35 : 48, right = width - 14, top = 24, bottom = height - 29;
    const all = Object.values(paths).flatMap((path) => path.rows.map((d) => value(d)));
    const raw = Math.max(...all) / 4, power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= raw) * power;
    const upper = Math.ceil(Math.max(...all) / step) * step;
    const lower = Math.min(0, Math.floor(Math.min(...all) / step) * step);
    const y = (n) => bottom - (n - lower) / (upper - lower) * (bottom - top);
    const dx = (right - left - 18) / (years.length - 1);
    centers = years.map((_, i) => left + 9 + i * dx);
    const coords = (kind) => paths[kind].rows.map((d, i) => centers[i] + "," + y(value(d)));
    for (let n = lower; n <= upper; n += step) {
      hairline(svg, left, y(n), right, y(n), n ? "grid-line" : "zero-line");
      plotLabel(svg, left - 7, y(n) + 4, n ? (n / 1e6) + "M" : "0", "end");
    }
    svgMark(svg, "polygon", { points: coords("high").concat(coords("low").reverse()).join(" "), class: "range-fill" });
    for (const kind of ["high", "low"]) svgMark(svg, "polyline", { points: coords(kind).join(" "), class: "scenario-edge" });
    years.forEach((d, i) => {
      const w = Math.min(16, dx * .38);
      let stack = 0;
      for (const { key } of CLASSES) {
        const next = stack + Math.max(0, value(d, d.balances[key]));
        topBar(svg, centers[i] - w / 2, y(next), w, y(stack) - y(next), { fill: Floor.palette[key], opacity: i ? ".42" : ".78" });
        stack = next;
      }
      if (width > 650 ? i === 0 || d.y % 2 === 0 : i === 0 || d.y % 5 === 0)
        plotLabel(svg, centers[i], height - 5, String(d.y));
    });
    const targets = years.map((d) => FI_TARGET * (real ? 1 : d.deflator));
    if (targets.every((n) => n < upper && n > lower)) {
      svgMark(svg, "polyline", { points: targets.map((n, i) => centers[i] + "," + y(n)).join(" "),
        fill: "none", stroke: "#8e8e8e", "stroke-dasharray": "2 5" });
      plotLabel(svg, centers[0], y(targets[0]) - 6, "FI · " + targets[0] / 1e6 + "M", "start");
    }
    for (const [kind, cls] of [["base", "baseline-path"], ["part", "case-path"]]) {
      svgMark(svg, "polyline", { points: coords(kind).join(" "), class: cls });
      const final = paths[kind].rows.at(-1);
      svgMark(svg, "circle", { cx: centers.at(-1), cy: y(value(final)), r: 3.2, class: cls + " endpoint" });
    }
    years.forEach((_, i) => {
      const hit = svgMark(svg, "rect", { x: Math.max(left, centers[i] - dx / 2), y: 0, width: i === years.length - 1 ? dx / 2 + 8 : dx, height, class: "hit" });
      for (const e of ["pointermove", "click"]) hit.addEventListener(e, (event) => inspect(i, event.clientY));
    });
  }
  function update() {
    paths = Object.fromEntries(["base", "part", "low", "high"].map((k) => [k, simulate(k)]));
    years = paths.base.rows;
    for (const [k, id] of [["base", "base-fi"], ["part", "case-fi"]]) {
      $("#" + id).textContent = paths[k].fi ? monthName(paths[k].fi) : "> 2056";
    }
    $("#projection-unit").textContent = real ? "SEK · Oct 2026 prices" : "SEK · nominal";
    const base = value(years.at(-1)), part = value(paths.part.rows.at(-1));
    const rail = $("#endpoints");
    rail.replaceChildren();
    for (const [label, n] of [["Baseline", base], ["80% pay", part], ["Difference", part - base]]) {
      const pair = el("div", "", null, rail);
      el("dt", "", label, pair);
      el("dd", "number", compactAmount(n).replace("-", "−"), pair).title = money(n);
    }
    renderChart();
  }
  Floor.bindSegments("[data-unit]", (button) => { real = button.dataset.unit === "real"; update(); });
  $("#reset").addEventListener("click", () => {
    Object.assign(assumptions, defaults);
    for (const key of fields.keys()) fill(key);
    update();
  });
  update();
  new ResizeObserver(renderChart).observe(host);
})();
