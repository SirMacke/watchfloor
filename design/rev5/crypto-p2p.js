"use strict";

(() => {
  const { fmt, money, signed, percent, el, palette, plotFrame, svgMark, hairline, topBar, plotLabel } = Floor;
  const quote = (symbol) => Number(REFERENCE.find(([name]) => name === symbol + "/SEK")[1].replaceAll(" ", ""));
  const sum = (values) => values.reduce((total, value) => total + value, 0);

  // Both charts use the same month hit targets, focus cursor and reduced-motion shell.
  function monthlyChart(series, keys, tick) {
    const host = $("#monthly");
    let cursor, selected, center;
    const tooltip = Floor.chartTooltip(host, {
      onDismiss() { cursor?.setAttribute("visibility", "hidden"); selected = null; },
      onNavigate(key) {
        const index = selected ?? series.length - 1;
        const next = { Home: 0, End: series.length - 1, ArrowLeft: index - 1, ArrowRight: index + 1 }[key];
        show(Math.max(0, Math.min(series.length - 1, next)));
      },
    });
    function show(index, clientY) {
      selected = index;
      const { month, values } = series[index];
      cursor.setAttribute("x", center(index) - Number(cursor.getAttribute("width")) / 2);
      cursor.setAttribute("visibility", "visible");
      const tip = tooltip.reset(monthName(month, true), month.state === "open" ? "Open" : "", money(sum(values)));
      if (keys.length > 1) Floor.tipRows(tip, keys.map(([label], i) => [label, money(values[i])]));
      tooltip.show(center(index), clientY);
    }
    function render() {
      tooltip.hide();
      const { svg, width, height } = plotFrame(host);
      const top = 12, bottom = height - 24, left = 37, right = width - 2;
      const ceiling = Math.ceil(Math.max(...series.map(({ values }) => sum(values))) / tick) * tick;
      const y = (value) => bottom - value / ceiling * (bottom - top);
      const slot = (right - left) / series.length, bar = Math.min(24, slot * .73);
      center = (i) => left + (i + .5) * slot;
      cursor = svgMark(svg, "rect", { class: "cursor", width: slot, height: bottom, visibility: "hidden" });
      for (let value = 0; value <= ceiling; value += tick) {
        const at = y(value);
        const label = value >= 1e6 ? value / 1e6 + "M" : value >= 1e3 ? value / 1e3 + "K" : fmt(value);
        hairline(svg, left, at, right, at, value ? "grid-line" : "zero-line");
        plotLabel(svg, left - 5, at + 4, label, "end");
      }
      let previousLabel = -Infinity;
      series.forEach(({ month, values }, i) => {
        const x = center(i);
        let start = 0;
        values.forEach((value, j) => {
          const end = start + value, h = y(start) - y(end);
          const fill = keys[j][1];
          if (j === values.length - 1) topBar(svg, x - bar / 2, y(end), bar, h, { fill });
          else svgMark(svg, "rect", { x: x - bar / 2, y: y(end) + 1, width: bar, height: Math.max(0, h - 1), fill });
          start = end;
        });
        const oneYear = series.length <= 12;
        const showLabel = oneYear ? width > 555 || i === 0 || i % 2 === 1 && i > 1 : month.m === 0;
        if (showLabel && x - previousLabel > (oneYear ? 23 : 34)) {
          const label = oneYear ? MON[month.m] : String(month.y);
          plotLabel(svg, x, height - 5, label);
          previousLabel = x;
        }
        const hit = svgMark(svg, "rect", { class: "hit", "data-month": Floor.monthKey(month), x: x - slot / 2, y: 0, width: slot, height });
        hit.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") show(i, e.clientY); });
        hit.addEventListener("click", (e) => show(i, e.clientY));
      });
    }
    host.addEventListener("focus", () => show(series.length - 1));
    new ResizeObserver(render).observe(host);
    render();
    return (newSeries) => { series = newSeries; render(); };
  }

  function cryptoPage() {
    const total = LATEST.v.crypto;
    const [[exchangeName, exchangeShare], [, btcWalletShare], [, ethWalletShare]] = ACCOUNTS.crypto;
    const exchange = Math.round(total * exchangeShare);
    const bitcoinWallet = Math.round(total * btcWalletShare), evmWallet = Math.round(total * ethWalletShare);
    const bitcoin = Math.round(total * .72);
    const coins = [
      { symbol: "BTC", name: "Bitcoin", price: quote("BTC"), average: 536000, value: bitcoin, wallet: bitcoinWallet, custody: "BTC address" },
      { symbol: "ETH", name: "Ether", price: quote("ETH"), average: 21100, value: total - bitcoin, wallet: evmWallet, custody: "EVM wallet" },
    ];
    const units = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 8 });
    const gain = (coin) => Math.round(coin.value * (1 - coin.average / coin.price));
    $("#value").textContent = fmt(total);
    $("#gain").textContent = signed(sum(coins.map(gain))) + " SEK";

    for (const coin of coins) {
      const row = $("#holdings").insertRow();
      const heading = el("th", "", null, row);
      heading.scope = "row";
      const button = el("button", "disclosure coin-sym", null, heading);
      button.type = "button";
      button.setAttribute("aria-expanded", "false");
      el("i", "swatch " + coin.symbol.toLowerCase(), null, button);
      el("span", "", coin.symbol, button);
      el("span", "coin-name", coin.name, heading);
      const figures = [units.format(coin.value / coin.price), fmt(coin.price), fmt(coin.value),
        percent(coin.value / total), fmt(coin.average), signed(gain(coin))];
      figures.forEach((value) => row.insertCell().textContent = value);
      row.lastElementChild.className = "gain";
      const breakdown = [[exchangeName, coin.value - coin.wallet], [coin.custody, coin.wallet]].map(([name, value]) => {
        const detail = $("#holdings").insertRow();
        detail.className = "sub-row";
        detail.hidden = true;
        el("th", "", name, detail).scope = "row";
        for (const figure of [units.format(value / coin.price), fmt(coin.price), fmt(value), percent(value / total), "—", "—"]) {
          detail.insertCell().textContent = figure;
        }
        return detail;
      });
      button.addEventListener("click", () => {
        const expand = button.getAttribute("aria-expanded") === "false";
        button.setAttribute("aria-expanded", String(expand));
        breakdown.forEach((detail) => detail.hidden = !expand);
      });
    }
    const icons = {
      exchange: "M3 8h16m-5-5 5 5-5 5M21 16H5m5-5-5 5 5 5",
      btc: "M6 6h8a3.2 3.2 0 0 1 0 6H8m1-6v13m-3 0h9a3.5 3.5 0 0 0 0-7M10 3v3m4-3v3m-4 13v3m4-3v3",
      evm: "m12 2 7 10-7 4-7-4 7-10Zm-7 13 7 7 7-7",
    };
    const custody = [
      [exchangeName, "Exchange · Spot", exchange, "exchange"],
      ["BTC address", "Cold wallet · Read on-chain", bitcoinWallet, "btc"],
      ["EVM wallet", "Cold wallet · Read on-chain", evmWallet, "evm"],
    ];
    for (const [name, channel, amount, icon] of custody) {
      const row = el("li", "", null, $("#locations"));
      const glyph = svgMark(row, "svg", { class: "ident", viewBox: "0 0 24 24", "aria-hidden": "true" });
      svgMark(glyph, "path", { d: icons[icon], fill: "none", stroke: "currentColor", "stroke-width": 1.4, "stroke-linecap": "round", "stroke-linejoin": "round" });
      const label = el("div", "entry-label", null, row);
      el("b", "", name, label);
      el("small", "", channel, label);
      const price = el("div", "entry-price", null, row);
      el("span", "", fmt(amount), price);
      const freshness = el("small", "fresh ok", null, price);
      el("i", "lamp", null, freshness);
      freshness.append("OK · 4 min");
    }
    const movements = [
      ["26 Nov", "Transfer", "Exchange → BTC address", "0.012 BTC"],
      ["18 Nov", "Buy", "Exchange · 2 500 SEK", "+0.0026 BTC"],
      ["09 Nov", "Transfer", "EVM wallet → Exchange", "0.40 ETH"],
    ];
    for (const [day, type, route, quantity] of movements) {
      const row = el("li", "", null, $("#movements"));
      el("span", "day", day, row);
      const label = el("div", "entry-label", null, row);
      el("b", "", type, label);
      el("small", "", route, label);
      el("span", "entry-price", quantity, row);
    }
    // Allocate each fixture month between the two coins; the final split matches the holdings.
    const history = DATA.map((month) => {
      const share = .72 + .055 * Math.sin((month.i - LATEST.i) / 7);
      const btc = Math.round(month.v.crypto * share);
      return { month, values: [btc, month.v.crypto - btc] };
    });
    const render = monthlyChart(history.slice(-36), [["BTC", palette.crypto], ["ETH", "var(--eth-coin)"]], 500000);
    Floor.bindSegments("[data-range]", (button) => render(history.slice(-Number(button.dataset.range))));
  }

  function p2pPage() {
    // Synthetic statement and separate impairment schedule. Claim 07 was written off in July 2023.
    const fx = quote("EUR");
    const balances = [
      ["Uninvested cash", 4590, 250],
      ["Principal", 63000, 2250],
      ["Impairment", -3700, 0],
    ];
    const toSEK = ([, sek, eur]) => Math.round(sek + eur * fx);
    const net = ["Book value", sum(balances.map((r) => r[1])), sum(balances.map((r) => r[2]))];
    if (toSEK(net) !== LATEST.v.p2p) throw new Error("Loan book differs from the overview");
    $("#value").textContent = fmt(toSEK(net));
    $("#liquid").textContent = money(toSEK(balances[0]));
    $("#fx").textContent = "EUR/SEK " + fx.toFixed(3);
    for (const row of [...balances, net]) {
      const tr = $("#balances").insertRow();
      if (row === net) tr.className = "total-row";
      el("th", "", row[0], tr).scope = "row";
      for (const value of [row[1], row[2], toSEK(row)]) tr.insertCell().textContent = fmt(value);
    }
    const late = 5900, inDefault = 3700;
    const performing = toSEK(balances[1]) - late - inDefault;
    $("#overdue").textContent = money(late + inDefault);
    const bands = [["≤3 months", 28800], ["3–6 months", 25600], ["6–12 months", 17200], [">12 months", performing - 71600]];
    for (const [label, amount] of bands) {
      const row = el("div", "", null, $("#maturity"));
      el("dt", "", label, row);
      const entry = el("dd", "maturity-amount", null, row);
      const bar = el("i", "bar", null, entry);
      bar.style.setProperty("--length", percent(amount / bands[0][1], 2));
      el("span", "", fmt(amount), entry);
    }
    const states = [["Performing", performing, "var(--p2p)"], ["Late", late, "var(--stale)"], ["Default", inDefault, "var(--action)"]];
    for (const [label, amount, color] of states) {
      const bar = el("i", "", null, $("#status-bar"));
      bar.style.setProperty("--swatch", color);
      bar.style.flexGrow = amount;
      const row = el("div", "", null, $("#statuses"));
      const name = el("dt", "", null, row);
      el("i", "swatch", null, name).style.setProperty("--swatch", color);
      name.append(label);
      el("dd", "", fmt(amount), row);
    }
    const writtenOff = 9500, recovered = 2300;
    $("#recovered-cash").textContent = fmt(recovered);
    const events = [
      ["2023-07", "Jul 2023", "Default", fmt(writtenOff), "var(--action)"],
      ["2026-10", "Oct 2026", "Recovered · cash", signed(recovered), "var(--positive)"],
      ["2026-11", "Nov 2026", "Unrecovered · written off", fmt(writtenOff - recovered), "var(--quiet)"],
    ];
    for (const [date, when, label, figure, color] of events) {
      const row = el("li", "", null, $("#recovery"));
      el("time", "", when, row).dateTime = date;
      el("b", "event", label, row).style.setProperty("--mark", color);
      el("span", "amount", figure, row);
    }
    const interest = DATA.slice(-12).map((month) => ({
      month, values: [Math.round(DATA[month.i - 1].v.p2p * .0065)],
    }));
    $("#interest-total").textContent = money(sum(interest.map((entry) => entry.values[0])));
    monthlyChart(interest, [["Interest", palette.p2p]], 250);
  }

  if (document.body.dataset.page === "account-crypto") cryptoPage();
  else p2pPage();
})();
