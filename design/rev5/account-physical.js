"use strict";

(() => {
  const { el, fmt, money, monthKey, palette, percent, signed, svgMark, tipRows } = Floor;
  const { dateCell, history, secondaryNumber } = AccountDetail;

  // Synthetic sale evidence. GPU prices are per whole unit.
  const comps = [
    ["2026-11-02", "Demo Auction", 3600],
    ["2026-10-28", "Demo Classifieds", 3400],
    ["2026-10-24", "Demo Market", 3200],
  ];
  const median = comps.map(([, , price]) => price).sort((a, b) => a - b)[Math.floor(comps.length / 2)];
  // Cost and value describe the whole lot. The register reports the owner's share.
  const assets = [
    { name: "RTX 3070 rig", qty: 2, share: .5, bought: "2023-08-18", cost: 172000, value: 52000, method: "Straight-line" },
    { name: "RTX 3080 rig", qty: 1, share: .5, bought: "2024-02-09", cost: 172000, value: 12 * median + 8260, method: "Comps" },
    { name: "Camera kit", qty: 1, share: 1, bought: "2021-05-21", cost: 27000, value: 14500, method: "Manual" },
    { name: "Audio kit", qty: 1, share: 1, bought: "2021-08-12", cost: 14000, value: 5875, method: "Straight-line" },
    { name: "Resale stock", qty: 4, share: 1, bought: "2021-11-05", cost: 16000, value: 10595, method: "Manual" },
  ];
  const sold = { bought: assets[1].bought, retired: "2025-12-12", cost: 76000, share: .5 };
  const stolen = { bought: "2021-06-10", retired: "2026-04-09", cost: 8000, share: 1 };
  const proceeds = 41000, carrying = 38000, claim = 1200;
  const held = [...assets, sold, stolen];
  const costAt = (month) => held
    .filter(({ bought, retired }) => bought.slice(0, 7) <= month && (!retired || retired.slice(0, 7) > month))
    .reduce((sum, { cost, share }) => sum + cost * share, 0);
  const events = [
    { date: "2026-05-06", type: "Settled", item: "Insurance", amount: signed(claim), tone: "credit" },
    { date: "2026-04-17", type: "Claimed", item: "Insurance", amount: fmt(claim) },
    { date: stolen.retired, type: "Write-off", item: "Lens · Theft", amount: signed(-1600), tone: "loss" },
    { date: sold.retired, type: "Sold", item: "RTX 3080 rig", amount: fmt(proceeds), gain: proceeds - carrying },
    { date: assets[1].bought, type: "Bought", item: "RTX 3080 rigs ×2", amount: fmt(assets[1].cost * assets[1].share + sold.cost * sold.share) },
    { date: assets[0].bought, type: "Bought", item: "RTX 3070 rigs ×2", amount: fmt(assets[0].cost * assets[0].share) },
  ];
  const months = DATA.map((month) => ({
    ...month, value: month.v.physical, cost: costAt(monthKey(month)),
    events: events.filter(({ date }) => date.slice(0, 7) === monthKey(month)),
  }));

  const value = assets.reduce((sum, asset) => sum + asset.value * asset.share, 0);
  if (value !== LATEST.v.physical) throw new Error("Physical register diverges from Overview");
  document.getElementById("asset-value").textContent = fmt(value);
  secondaryNumber("asset-cost", fmt(months.at(-1).cost));

  const register = document.getElementById("register-rows");
  function registerCell(row, cls, label, value) {
    const cell = el("td", cls, null, row);
    cell.setAttribute("role", "cell");
    el("span", "field-label", label, cell).setAttribute("aria-hidden", "true");
    if (value != null) cell.append(String(value));
    return cell;
  }
  for (const asset of assets) {
    const { name, qty, share, bought, cost, method, value } = asset;
    const row = register.insertRow();
    row.setAttribute("role", "row");
    const label = el("th", "", name, row);
    label.scope = "row";
    label.setAttribute("role", "rowheader");
    registerCell(row, "qty", "Qty", qty);
    const ownership = registerCell(row, "share", "Share", percent(share));
    if (share < 1) ownership.title = "Co-owned with a partner";
    dateCell(registerCell(row, "bought", "Bought"), bought);
    registerCell(row, "owned-cost", "Cost", fmt(cost * share));
    const valuation = registerCell(row, "method text-cell", "Method", method === "Comps" ? null : method);
    if (method === "Comps") {
      const link = el("a", "evidence", method, valuation);
      link.href = "#comps";
      link.setAttribute("aria-label", "RTX 3080 resale comps");
    }
    registerCell(row, "", "Value", fmt(value * share));
  }

  const timeline = document.getElementById("event-list");
  for (const { date, type, item, amount, tone, gain } of events) {
    const row = el("li", "", null, timeline);
    dateCell(row, date);
    el("i", "event-point", null, row).setAttribute("aria-hidden", "true");
    const title = el("div", "", null, row);
    el("strong", "event-title", type, title);
    el("span", "event-item", item, title);
    const price = el("div", "event-amount", null, row);
    el("span", tone || "", amount, price);
    if (gain) {
      const realised = el("small", "credit", signed(gain) + " gain", price);
      realised.title = "Realised gain vs. " + money(carrying) + " carrying value";
    }
  }

  const evidence = document.getElementById("comps-rows");
  for (const [date, platform, price] of comps) {
    const row = evidence.insertRow();
    const stamp = el("th", "", null, row);
    stamp.scope = "row";
    dateCell(stamp, date);
    el("td", "text-cell", platform, row);
    row.insertCell().textContent = fmt(price);
  }
  const footer = document.getElementById("comps-median").insertRow();
  const medianLabel = el("th", "", "Median", footer);
  medianLabel.scope = "row";
  medianLabel.colSpan = 2;
  footer.insertCell().textContent = fmt(median);

  function draw({ svg, months, width, x, y, bottom }) {
    const values = months.map(({ value }, index) => [x(index), y(value)]);
    const line = "M " + values.map((point) => point.join(" ")).join(" L ");
    const area = line + " V " + bottom + " H " + x(0) + " Z";
    svgMark(svg, "path", { d: area, fill: palette.physical, opacity: .09 });
    const costs = months.map(({ cost }, index) => "H " + x(index) + " V " + y(cost));
    svgMark(svg, "path", {
      d: ["M", x(0), y(months[0].cost), ...costs.slice(1)].join(" "),
      fill: "none", stroke: "var(--muted)", "stroke-dasharray": "5 4", "stroke-width": 1.5,
    });
    svgMark(svg, "path", {
      d: line, fill: "none", stroke: palette.physical, "stroke-width": 2, "stroke-linejoin": "round",
    });
    months.forEach((month, index) => {
      if (!month.events.length && index !== months.length - 1) return;
      svgMark(svg, "circle", {
        cx: x(index), cy: y(month.value), r: width < 400 ? 2.5 : 3.5,
        fill: palette.physical, stroke: "var(--panel-solid)",
      });
    });
  }

  history(document.getElementById("account-history"), {
    data: months,
    guides: () => [0, 75000, 150000, 225000, 300000],
    draw,
    describe(tip, title, month) {
      const status = month.state === "open" ? "Open" : month.state === "backfill" ? "Backfill" : "Closed";
      const node = tip.reset(title, status, money(month.value));
      const details = [["Cost", money(month.cost)]];
      for (const event of month.events) details.push([event.type, event.amount + " SEK"]);
      tipRows(node, details);
    },
  });
})();
