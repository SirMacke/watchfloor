"use strict";

(() => {
  const {
    palette, fmt, money, signed, percent, el, plotFrame, svgMark, topBar, plotLabel, hairline, bindSegments,
  } = Floor;

  // Demo Konsult AB monthly books from design/src/company.html. All totals are derived.
  const REVENUE = [36100, 38400, 41900, 45200, 60800, 58100, 66300, 23700, 57400, 71900, 78300, 68000];
  const COSTS = [0, 47300, 46100, 48400, 48900, 47200, 51800, 30600, 45300, 47900, 49200, 46300];
  const LIABILITIES = [41200, 44300, 42800, 46100, 51700, 49600, 54900, 38200, 48700, 55800, 57900, 53600];
  const EQUIPMENT = [30000, 28000, 26000, 60000, 58000, 56000, 54000, 52000, 50000, 48000, 46000, 44000];
  const SAVINGS = [0, 0, 0, 0, 0, 0, 50000, 50000, 50000, 50000, 100000, 100000];
  const CAPITAL = 25000, LOSSES = -67000;
  const round100 = (value) => Math.round(value / 100) * 100;
  const BOOKS = [];
  for (let m = 0; m < REVENUE.length; m++) {
    const revenue = REVENUE[m], costs = COSTS[m], result = m ? revenue - costs : 0;
    const ytd = (BOOKS[m - 1]?.ytd ?? 0) + result;
    const contributions = m >= 3 ? 170000 : 100000;
    const equity = CAPITAL + contributions + LOSSES + ytd;
    const liabilities = LIABILITIES[m], payables = round100(liabilities * .35), tax = round100(liabilities * .38);
    const assets = equity + liabilities, equipment = EQUIPMENT[m], receivables = round100(revenue * .7) + 6200;
    const cash = assets - equipment - receivables, savings = SAVINGS[m];
    const personnel = round100(costs * .62), depreciation = m ? 2000 : 0;
    BOOKS.push({
      revenue, costs, result, ytd, contributions, equity, liabilities, payables, tax, assets, equipment, receivables, cash, savings,
      accruals: liabilities - payables - tax, bank: cash - savings, personnel, depreciation, external: costs - personnel - depreciation,
    });
  }
  const BOOK_CLOSE = BOOKS.at(-1);
  const MONTH_BOOKS = BOOKS.slice(1);
  const bridgePlot = $("#bridge"), profitPlot = $("#profit");
  let bridgeRange = "year";
  let statement = "balance";
  const disclosures = new Set();

  const STATEMENTS = {
    balance: [
      ["Fixed assets", (b) => b.equipment],
      ["Receivables", (b) => b.receivables],
      ["Cash & bank", (b) => b.cash, [["Operating account", (b) => b.bank], ["Savings account", (b) => b.savings]]],
      ["Total assets", (b) => b.assets, null, true],
      ["Book equity", (b) => b.equity, [
        ["Share capital", () => CAPITAL],
        ["Contributions", (b) => b.contributions],
        ["Prior losses", () => LOSSES],
        ["Result YTD", (b) => b.ytd],
      ]],
      ["Liabilities", (b) => b.liabilities, [["Payables", (b) => b.payables], ["Tax & fees", (b) => b.tax], ["Accrued costs", (b) => b.accruals]]],
      ["Equity & liabilities", (b) => b.equity + b.liabilities, null, true],
    ],
    profit: [
      ["Revenue", (b) => b.revenue],
      ["Expenses", (b) => -b.costs, [
        ["Personnel", (b) => -b.personnel],
        ["External costs", (b) => -b.external],
        ["Depreciation", (b) => -b.depreciation],
      ]],
      ["Net result", (b) => b.result, null, true],
      ["Result YTD", (b) => b.ytd, null, true],
    ],
  };

  function valueLabel(value, width) {
    return width < 470 && value !== 0
      ? (value / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 }) + "K"
      : fmt(value);
  }

  function renderBridge() {
    const { svg, width, height } = plotFrame(bridgePlot);
    if (!width || !height) return;
    const final = ["Closing", BOOK_CLOSE.equity, "total"];
    const steps = bridgeRange === "year"
      ? [["Opening", BOOKS[0].equity, "total"], ["Paid in", 70000], ["Result", BOOK_CLOSE.ytd], ["Dividends", 0], final]
      : [["Capital", CAPITAL], ["Paid in", BOOK_CLOSE.contributions], ["Losses", LOSSES], ["Result", BOOK_CLOSE.ytd], ["Dividends", 0], final];
    svg.setAttribute("aria-label", "Equity bridge, " + steps.map(([label, value]) => label + " " + money(value)).join(", "));
    const bottom = height - 23, top = 22;
    const y = (value) => bottom - value / BOOK_CLOSE.equity * (bottom - top);
    const slot = width / steps.length, barWidth = Math.min(24, slot * .46);
    hairline(svg, 0, bottom + .5, width, bottom + .5, "zero-line");
    let running = 0;
    steps.forEach(([label, value, type], index) => {
      const start = type === "total" ? 0 : running, end = start + value;
      const x = slot * (index + .5), highest = y(Math.max(start, end));
      const left = x - barWidth / 2;
      if (index) hairline(svg, left - slot + barWidth, y(running), left, y(running), "zero-line");
      const fill = type === "total" ? palette.company : value < 0 ? "#777777" : "#b5b5b5";
      const bar = topBar(svg, left, highest - (value ? 0 : 1), barWidth, Math.max(2, Math.abs(y(start) - y(end))), { fill });
      svgMark(bar, "title", {}, label + " · " + money(value));
      plotLabel(svg, x, highest - 6, (type !== "total" && value > 0 ? "+" : "") + valueLabel(value, width), "middle", "plot-name");
      plotLabel(svg, x, height - 5, label);
      running = end;
    });
  }

  function renderProfit() {
    const { svg, width, height } = plotFrame(profitPlot);
    if (!width || !height) return;
    const summary = MONTH_BOOKS.map((b, i) => MON[i] + " " + money(b.result));
    svg.setAttribute("aria-label", "Monthly net result, " + summary.join(", "));
    const left = 39, right = width - 2, top = 10, bottom = height - 23;
    const y = (value) => top + (80000 - value) * (bottom - top) / 140000;
    const slot = (right - left) / MONTH_BOOKS.length, barWidth = Math.min(24, slot * .66);
    for (const guide of [-60000, -30000, 0, 30000, 60000]) {
      const yy = Math.round(y(guide)) + .5;
      hairline(svg, left, yy, right, yy, guide ? "grid-line" : "zero-line");
      plotLabel(svg, left - 5, yy + 4, guide ? fmt(guide / 1000) + "K" : "0", "end");
    }
    MONTH_BOOKS.forEach((b, i) => {
      const x = left + (i + .5) * slot, barLeft = x - barWidth / 2;
      const group = svgMark(svg, "g", {});
      svgMark(group, "title", {}, [MON[i], "Revenue " + money(b.revenue), "Costs " + money(b.costs), "Result " + money(b.result)].join(" · "));
      topBar(group, barLeft, y(b.revenue), barWidth, y(0) - y(b.revenue) - 1, { fill: palette.company });
      svgMark(group, "rect", { x: barLeft, y: y(0) + 1, width: barWidth, height: y(-b.costs) - y(0) - 1, fill: "#767676" });
      hairline(group, barLeft - 2, y(b.result), barLeft + barWidth + 2, y(b.result), "result-line");
      if (width > 475 || i % 2 === 0) plotLabel(svg, x, height - 5, MON[i]);
    });
  }

  function renderStatement() {
    const table = $("#statement");
    table.replaceChildren();
    table.setAttribute("aria-label", statement === "balance" ? "Monthly balance sheet in SEK" : "Monthly profit and loss in SEK");
    const headers = table.createTHead().insertRow();
    for (const title of ["2026", ...MON.slice(0, MONTH_BOOKS.length)]) {
      el("th", "", title, headers).scope = "col";
    }
    const body = table.createTBody();
    function insertRow([label, value, children, total], indent = false) {
      const row = body.insertRow();
      row.classList.toggle("total-row", !!total);
      row.classList.toggle("sub-row", indent);
      const title = el("th", "", children ? null : label, row);
      title.scope = "row";
      for (const month of MONTH_BOOKS) row.insertCell().textContent = fmt(value(month));
      if (!children) return;
      const id = statement + "-" + label.toLowerCase().replaceAll(/[^a-z]+/g, "-");
      const button = el("button", "disclosure", label, title);
      button.type = "button";
      button.id = id;
      button.setAttribute("aria-expanded", String(disclosures.has(id)));
      button.addEventListener("click", () => {
        if (disclosures.has(id)) disclosures.delete(id);
        else disclosures.add(id);
        renderStatement();
        document.getElementById(id).focus();
      });
      if (disclosures.has(id)) children.forEach((child) => insertRow(child, true));
    }
    STATEMENTS[statement].forEach((row) => insertRow(row));
  }

  if (BOOK_CLOSE.equity !== KONSULT_EQUITY) throw new Error("Company books diverge from the demo persona");
  $("#book-equity").textContent = fmt(BOOK_CLOSE.equity);
  $("#company-profit").textContent = signed(BOOK_CLOSE.ytd);
  $("#net-share").textContent = percent(BOOK_CLOSE.equity / LATEST.net, 1);

  bindSegments("[data-bridge]", (button) => {
    bridgeRange = button.dataset.bridge;
    renderBridge();
  });
  bindSegments("[data-book]", (button) => {
    statement = button.dataset.book;
    renderStatement();
  });
  new ResizeObserver(renderBridge).observe(bridgePlot);
  new ResizeObserver(renderProfit).observe(profitPlot);
  renderBridge();
  renderProfit();
  renderStatement();
})();
