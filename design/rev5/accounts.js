"use strict";

(() => {
  const { palette, el, fmt, money, signed, percent, monthKey, svgMark } = Floor;
  const $ = (selector) => document.querySelector(selector);
  const quote = (unit) => Number(REFERENCE.find(([name]) => name === unit + "/SEK")[1].replaceAll(" ", ""));
  const decimal = new Intl.NumberFormat("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const coins = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4 });

  function renderAccounts() {
    const registry = [
      ["cash", "cash", "Cash & savings", [
        ["Spending", "Demo Bank", "account-bank.html#pockets-title"],
        ["Savings", "Demo Bank", "account-bank.html#pockets-title"],
        ["EUR buffer", "Demo Bank", "account-bank.html#pockets-title", "EUR"],
      ]],
      ["broker", "brokerage", "Brokerage", [
        ["ISK", "Demo Broker", "account-broker.html"],
        ["KF", "Demo Broker"],
        ["USD portfolio", "Social trading", null, "USD"],
      ]],
      ["company", "companies", "Companies", [
        ["Exempel Holding AB", "Company books"],
        ["Demo Konsult AB", "Company books", "company.html"],
      ]],
      ["p2p", "p2p", "P2P", [["Loan book", "Demo P2P", "account-p2p.html"]]],
      ["physical", "physical", "Physical", [
        ["Mining rigs (3)", "Physical assets", "account-physical.html#register-title"],
        ["Camera & audio kit", "Physical assets", "account-physical.html#register-title"],
        ["Resale stock", "Physical assets", "account-physical.html#register-title"],
      ]],
      ["crypto", "crypto", "Crypto", [
        ["Spot & staking", "Demo Exchange", "account-crypto.html#locations-heading"],
        ["Cold wallet · BTC", "Cold wallets", "account-crypto.html#locations-heading", "BTC"],
        ["Cold wallet · ETH", "Cold wallets", "account-crypto.html#locations-heading", "ETH"],
      ]],
      ["loan", "liabilities", "Liabilities", [["Student loan", "Demo Lender", null, null, "Student loan"]]],
    ];
    const statusNames = { ok: "Fresh", stale: "Stale", action: "Action", manual: "Manual" };
    const sources = new Map(SOURCES.map((source) => [source.name, source]));

    function balances(key, month) {
      if (key === "loan") return [-month.loan];
      const total = month.v[key];
      const values = ACCOUNTS[key].map(([, now, close]) => Math.round(total * (month === LATEST ? now : close)));
      let remainder = values.length - 1;
      if (key === "broker") {
        values[0] = month.isk.value;
        remainder = 1;
        if (month.gap?.key === "broker") values[2] = null;
      }
      if (key === "company" && month === LATEST) {
        values[1] = KONSULT_EQUITY;
        remainder = 0;
      }
      values[remainder] += total - values.reduce((sum, value) => sum + value, 0);
      return values;
    }

    function sparkline(host, values) {
      const known = values.filter((value) => value !== null);
      const lo = Math.min(...known), hi = Math.max(...known);
      const title = "12-month value · Dec 2025–Nov 2026" + (known.length < values.length ? " · July FX missing" : "");
      const svg = svgMark(host, "svg", { class: "account-trend", viewBox: "0 0 94 20", role: "img", "aria-label": title });
      svgMark(svg, "title", {}, title);
      const point = (value, index) => [2 + index * 90 / (values.length - 1), hi === lo ? 10 : 16 - (value - lo) * 12 / (hi - lo)];
      const path = values.map((value, index) => value === null ? "" :
        (index === 0 || values[index - 1] === null ? "M" : "L") + point(value, index).join(" ")).join(" ");
      svgMark(svg, "path", { d: path, fill: "none", stroke: "currentColor", "stroke-width": 1.55, "stroke-linecap": "round", "stroke-linejoin": "round", "vector-effect": "non-scaling-stroke" });
      const [cx, cy] = point(values.at(-1), values.length - 1);
      svgMark(svg, "circle", { cx, cy, r: 1.7, fill: "currentColor" });
    }

    function appendRow(list, record, history) {
      const [name, institution, href, currency, sourceName = institution] = record;
      const amount = history.at(-1);
      const item = el("li", "", null, list);
      const row = el(href ? "a" : "div", "account-grid account-row", null, item);
      if (href) row.href = href;
      row.dataset.value = amount;
      el("span", "account-name", name, row);
      el("span", "account-institution", institution, row);
      const value = el("span", "mono account-value", fmt(amount), row);
      el("small", "account-unit", " SEK", value);
      if (currency) {
        const converted = amount / quote(currency);
        const native = currency === "BTC" || currency === "ETH" ? coins.format(converted) : fmt(converted);
        el("small", "account-native", native + " " + currency, value);
      }
      const share = el("span", "mono account-share", percent(amount / LATEST.total, 1), row);
      share.title = "Share of assets";
      sparkline(row, history);
      const { st, age } = sources.get(sourceName);
      const label = statusNames[st];
      const freshness = el("span", "account-status " + st, null, row);
      freshness.title = label + " · " + age;
      el("i", "lamp", null, freshness).setAttribute("aria-hidden", "true");
      el("span", "status-label", st === "ok" ? age : label, freshness);
      if (st !== "ok") el("span", "status-age", "· " + age, freshness);
      if (href) el("i", "account-arrow", null, row).setAttribute("aria-hidden", "true");
    }

    $("#assets-total").textContent = fmt(LATEST.total);
    for (const [key, id, label, records] of registry) {
      const group = el("section", "register-group", null, $("#account-groups"));
      group.id = id;
      group.style.setProperty("--swatch", palette[key] || "var(--quiet)");
      const header = el("div", "group-heading account-grid", null, group);
      const title = el("h2", "", null, header);
      title.id = id + "-title";
      group.setAttribute("aria-labelledby", title.id);
      el("i", "swatch", null, title).setAttribute("aria-hidden", "true");
      title.append(label);
      const balance = key === "loan" ? -LATEST.loan : LATEST.v[key];
      el("span", "group-total", fmt(balance), header).dataset.total = balance;
      el("span", "group-share", percent(balance / LATEST.total, 1), header).title = "Share of assets";
      const list = el("ul", "", null, group);
      const history = DATA.slice(-12).map((month) => balances(key, month));
      records.forEach((record, index) => appendRow(list, record, history.map((month) => month[index])));
    }
  }

  function renderBroker() {
    const { bindSegments, chartTooltip, hairline, plotFrame, plotLabel, tipRows, topBar } = Floor;
    const positions = [
      ["Global Index Fund A", "Fund", 1880, 312.48, .482],
      ["Nordic Index Fund", "Fund", 1557, 188.92, .315],
      ["Demo Industri AB", "Stock", 840, 246.50, .660],
      ["Nordtech AB", "Stock", 580, 298, -.083],
      ["Emerging Markets Fund", "Fund", 980, 141.07, .124],
      ["Exempel Fastigheter AB", "Stock", 1385, 87.35, .217],
      ["Demo Health Corp", "Stock", 170, 64.20, .359, "USD"],
      ["Short Bond Fund", "Fund", 655, 104.66, .031],
    ];
    const flows = [
      ["25 Nov", "Deposit", "Demo Bank · Savings", LATEST.isk.deposit],
      ["25 Nov", "Buy", "Global Index Fund A", -4400],
      ["25 Nov", "Buy", "Nordic Index Fund", -2200],
      ["18 Nov", "Dividend", "Demo Industri AB", 3150],
      ["27 Oct", "Deposit", "Demo Bank · Savings", PREV.isk.deposit],
    ];
    const value = LATEST.isk.value;
    $("#broker-value").textContent = fmt(value);
    const yearChange = value / YEAR_AGO.isk.value - 1;
    $("#broker-change").textContent = percent(yearChange, 1, true);
    $("#broker-change").dataset.direction = yearChange < 0 ? "down" : "up";

    function tableRow(body, name, cells) {
      const row = el("tr", "", null, body);
      el("th", "", name, row).scope = "row";
      cells.forEach((cell) => el("td", "", cell, row));
      return row;
    }

    const holdings = $("#broker-holdings tbody");
    let invested = 0;
    for (const [name, kind, units, price, change, currency] of positions) {
      const marketValue = units * price * (currency ? quote(currency) : 1);
      invested += marketValue;
      const row = tableRow(holdings, name, [fmt(units), decimal.format(price), fmt(marketValue), percent(marketValue / value, 1), percent(change, 1, true)]);
      el("small", "position-kind", kind, row.cells[0]);
      if (currency) el("small", "position-currency", currency, row.cells[2]);
      row.cells[3].className = "position-value";
      row.cells[5].className = "delta";
      row.cells[5].dataset.direction = change < 0 ? "down" : "up";
    }
    const cash = value - invested;
    tableRow(holdings, "Cash", ["—", "—", fmt(cash), percent(cash / value, 1), "—"]).cells[3].className = "position-value";
    tableRow($("#broker-holdings tfoot"), "Total", ["", "", fmt(value), "100%", ""]).className = "total-row";
    for (const [date, kind, detail, amount] of flows) {
      tableRow($("#broker-flows"), date, [kind, detail, signed(amount)]);
    }

    const year = DATA.filter(({ y }) => y === LATEST.y);
    const quarters = [0, 3, 6, 9].map((start) => {
      const opening = DATA[year[start].i - 1].isk.value;
      const deposits = year.slice(start, start + 3).reduce((sum, { isk }) => sum + isk.deposit, 0);
      return { opening, deposits };
    });
    quarters.forEach(({ opening, deposits }, i) => {
      tableRow($("#tax-quarters"), "Q" + (i + 1), [fmt(opening), fmt(deposits)]);
    });
    // One synthetic holder and one ISK. The shared allowance is applied to ISK first.
    const base = quarters.reduce((sum, { opening, deposits }) => sum + opening + deposits, 0) / 4;
    const allowance = 300_000, schablonRate = .0355, taxRate = .30;
    const estimate = Math.max(0, base - allowance) * schablonRate * taxRate;
    $("#tax-estimate").textContent = fmt(estimate);
    for (const [label, input] of [
      ["Schablon base", money(base)], ["Allowance", money(-allowance)],
      ["Rates", percent(schablonRate, 2) + " × " + percent(taxRate)],
    ]) {
      el("dt", "", label, $("#tax-inputs"));
      el("dd", "mono", input, $("#tax-inputs"));
    }

    const plot = $("#broker-history");
    const longMonth = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
    const shortMonth = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
    const asDate = ({ y, m }) => new Date(Date.UTC(y, m, 1));
    const status = (month) => month === LATEST ? "Open" : month.state === "backfill" ? "Backfill" : "Closed";
    let range = 36, series = [], active = null, centers = [], cursor;

    function showMonth(index, event) {
      const month = series[index];
      active = index;
      cursor.setAttribute("x", centers[index] - Number(cursor.getAttribute("width")) / 2);
      cursor.removeAttribute("visibility");
      const node = tooltip.reset(longMonth.format(asDate(month)), status(month), money(month.isk.value));
      tipRows(node, [["Deposits", money(month.isk.deposit)]]);
      tooltip.show(centers[index], event?.clientY);
    }

    const tooltip = chartTooltip(plot, {
      onDismiss() {
        active = null;
        cursor?.setAttribute("visibility", "hidden");
      },
      onNavigate(key) {
        if (!series.length) return;
        const from = active ?? series.length - 1;
        const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: series.length - 1 }[key];
        showMonth(Math.min(series.length - 1, Math.max(0, to)));
      },
    });

    function drawHistory() {
      const { svg, width, height } = plotFrame(plot);
      if (!width || !height) return;
      tooltip.hide();
      series = DATA.slice(-range);
      const left = 36, right = width - 4, top = 9, zero = height - 20;
      const slot = (right - left) / series.length;
      const barWidth = Math.min(24, slot * .73);
      const step = 500_000;
      const ceiling = Math.ceil(Math.max(...series.map((month) => month.isk.value)) / step) * step;
      const y = (amount) => zero - amount / ceiling * (zero - top);
      centers = series.map((_, i) => left + (i + .5) * slot);
      cursor = svgMark(svg, "rect", { class: "cursor", y: top, width: slot, height: zero - top, visibility: "hidden" });
      for (let mark = 0; mark <= ceiling; mark += step) {
        hairline(svg, left, y(mark), right, y(mark), mark ? "grid-line" : "zero-line");
        const label = mark >= 1e6 ? (mark / 1e6) + "M" : mark ? (mark / 1000) + "K" : "0";
        plotLabel(svg, left - 7, y(mark) + 4, label, "end");
      }
      series.forEach((month, i) => {
        const x = centers[i];
        const open = month === LATEST;
        const attrs = { fill: palette.broker, class: "broker-column", "data-month": monthKey(month) };
        if (open) Object.assign(attrs, { "fill-opacity": .35, stroke: palette.broker, "stroke-width": 1 });
        topBar(svg, x - barWidth / 2, y(month.isk.value), barWidth, zero - y(month.isk.value), attrs);
        const labelMonth = range === 12 ? i % 2 === 1 : month.m === 0 || (range === 36 && width >= 540 && month.m === 6);
        if (labelMonth) {
          const label = month.m === 0 && range !== 12 ? String(month.y) : shortMonth.format(asDate(month));
          plotLabel(svg, x, height - 5, label);
        }
        const hit = svgMark(svg, "rect", { class: "hit", x: left + i * slot, y: top, width: slot, height: zero - top });
        hit.addEventListener("pointerenter", (event) => { if (event.pointerType !== "touch") showMonth(i, event); });
        hit.addEventListener("click", (event) => showMonth(i, event));
      });
    }

    bindSegments("[data-broker-range]", (button) => {
      range = Number(button.dataset.brokerRange);
      drawHistory();
    });
    new ResizeObserver(drawHistory).observe(plot);
    drawHistory();
  }

  if (document.body.dataset.page === "accounts") renderAccounts();
  else renderBroker();
})();
