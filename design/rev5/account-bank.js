"use strict";

(() => {
  const { el, fmt, money, palette, signed, svgMark, tipRows, topBar } = Floor;
  const { dateCell, history, secondaryNumber } = AccountDetail;
  const decimals = new Intl.NumberFormat("sv-SE", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  const rateFormat = new Intl.NumberFormat("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  const native = (currency, value) => currency === "SEK" ? fmt(value) : decimals.format(value);
  const referenceRate = (currency) => Number(REFERENCE.find(([label]) => label === currency + "/SEK")[1]);

  // Synthetic pockets for the Demo Bank roll-up. SEK carries the rounding residual.
  const pockets = [
    { currency: "SEK", fx: 1, color: palette.cash },
    { currency: "EUR", fx: referenceRate("EUR"), native: 8400.50, color: "#608d80" },
    { currency: "USD", fx: referenceRate("USD"), native: 2640.25, color: "#a8bfb7" },
  ];
  const inSek = (fx, amount) => Math.round(fx * amount);
  const foreignTotal = pockets.slice(1).reduce((sum, pocket) => sum + inSek(pocket.fx, pocket.native), 0);
  pockets[0].native = LATEST.v.cash - foreignTotal;
  for (const pocket of pockets) pocket.sek = inSek(pocket.fx, pocket.native);
  const total = pockets.reduce((sum, pocket) => sum + pocket.sek, 0);
  const fxByCurrency = Object.fromEntries(pockets.map(({ currency, fx }) => [currency, fx]));

  const months = DATA.map((month) => {
    const value = month.v.cash;
    if (month === LATEST) return { ...month, value, balances: pockets.map(({ sek }) => sek) };
    const eur = Math.round(value * (.19 + Math.sin(month.i / 6) * .025));
    const usd = Math.round(value * (.055 + Math.cos(month.i / 5) * .012));
    return { ...month, value, balances: [value - eur - usd, eur, usd] };
  });
  const interest = [740, 630, 681, 667, 694, 705, 748, 779, 807, 788, 601];
  const movements = [
    ["2026-11-18", "Groceries", "Card", "SEK", -684],
    ["2026-11-17", "Demo Broker · ISK", "Transfer", "SEK", -8500],
    ["2026-11-16", "Rail", "Card", "EUR", -54.90],
    ["2026-11-14", "Savings", "Interest", "SEK", interest.at(-1)],
    ["2026-11-13", "Demo Exchange", "Transfer", "USD", 320.50],
    ["2026-11-12", "Refund", "Credit", "SEK", 538],
  ];

  document.getElementById("bank-value").textContent = fmt(total);
  secondaryNumber("bank-interest", signed(interest.reduce((sum, entry) => sum + entry, 0)));
  const key = document.getElementById("pocket-key");
  const rows = document.getElementById("pocket-rows");
  for (const { currency, fx, native: amount, sek, color } of pockets) {
    const item = el("span", "", null, key);
    const swatch = el("i", "swatch", null, item);
    swatch.style.setProperty("--swatch", color);
    swatch.setAttribute("aria-hidden", "true");
    item.append(currency);

    const row = rows.insertRow();
    el("th", "", currency, row).scope = "row";
    row.insertCell().textContent = native(currency, amount);
    row.insertCell().textContent = rateFormat.format(fx);
    row.insertCell().textContent = fmt(sek);
  }
  const footer = document.getElementById("pocket-total").insertRow();
  const totalLabel = el("th", "", "Total", footer);
  totalLabel.scope = "row";
  totalLabel.colSpan = 3;
  footer.insertCell().textContent = fmt(total);

  const ledger = document.getElementById("movement-rows");
  for (const [date, name, type, currency, amount] of movements) {
    const row = ledger.insertRow();
    row.setAttribute("role", "row");
    const label = el("th", "", name, row);
    label.scope = "row";
    label.setAttribute("role", "rowheader");
    dateCell(el("td", "", null, row), date);
    const category = el("td", "text-cell movement-type", type, row);
    if (type === "Transfer") {
      category.dataset.transfer = "";
      category.title = "Own-account transfer";
    }
    el("td", "native", (amount > 0 ? "+" : "") + native(currency, amount) + " " + currency, row);
    el("td", "", signed(inSek(fxByCurrency[currency], amount)), row);
    for (const cell of [...row.cells].slice(1)) cell.setAttribute("role", "cell");
  }

  function draw({ svg, months, slot, x, y }) {
    const width = Math.min(24, slot * .72);
    months.forEach((month, index) => {
      const left = x(index) - width / 2;
      let running = 0;
      month.balances.forEach((balance, pocketIndex) => {
        const from = y(running);
        running += balance;
        const to = y(running), height = from - to;
        const fill = pockets[pocketIndex].color;
        if (pocketIndex === pockets.length - 1) topBar(svg, left, to, width, height, { fill });
        else svgMark(svg, "rect", { x: left, y: to + 1, width, height: height - 1, fill });
      });
    });
  }

  history(document.getElementById("account-history"), {
    data: months,
    guides: (count) => count === 12 ? [0, 125000, 250000, 375000, 500000] : [0, 150000, 300000, 450000, 600000],
    draw,
    describe(tip, title, month) {
      const node = tip.reset(title, month === months.at(-1) ? "Held" : "Closed", money(month.value));
      tipRows(node, pockets.map(({ currency }, index) => [currency, money(month.balances[index])]));
    },
  });
})();
