"use strict";

(() => {
  const { el, fmt, money, percent, plotFrame, plotLabel, svgMark, hairline, topBar, monthKey } = Floor;
  const tags = {
    motorcycle: { label: "Motorcycle", category: "Transport", entries: { "2026-05": 23800, "2026-06": 12400, "2026-09": 5900 } },
    holiday: { label: "Holiday 2025", category: "Leisure", entries: { "2025-04": 8400, "2025-07": 14700, "2025-08": 9800 } },
  };
  const closed = DATA.slice(PREV.i - 11, PREV.i + 1);
  const host = $("#flow-chart");
  const picker = $("#tag");
  const categories = [
    ["Housing", .4], ["Groceries", .19], ["Leisure", .16], ["Transport", .09], ["Other", .12], ["Health", .04],
  ];
  let rows, active = -1, centers;
  const tooltip = Floor.chartTooltip(host, { onNavigate(key) {
    const i = active < 0 ? rows.length - 1 : active;
    inspect(key === "Home" ? 0 : key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, i + (key === "ArrowLeft" ? -1 : 1))));
  } });
  const amount = (d, tag) => tag?.entries[monthKey(d)] ?? 0;
  const rate = (f) => f.income > 0 ? percent((f.income - f.spend) / f.income, 1) : "—";
  function inspect(index, clientY) {
    active = index;
    const d = rows[index], tag = tags[picker.value], incomplete = d.i === 38;
    const tip = tooltip.reset(monthName(d, true), incomplete ? "Incomplete" : "Closed", incomplete ? "—" : rate(d.flow) + " saved");
    const details = [["Net salary", money(d.flow.salary)]];
    if (d.flow.other) details.push([d.m === 5 ? "Tax refund" : "Bonus", money(d.flow.other)]);
    details.push(["Spending", incomplete ? "Incomplete" : money(d.flow.spend)], ["Loan principal", money(d.flow.amort)]);
    if (amount(d, tag)) details.push([tag.label, money(amount(d, tag))]);
    Floor.tipRows(tip, details);
    tooltip.show(centers[index], clientY);
  }
  function renderChart() {
    tooltip.hide();
    const tag = tags[picker.value];
    rows = picker.value === "holiday" ? DATA.slice(PREV.i - 23, PREV.i - 11) : closed;
    const { svg, width, height } = plotFrame(host);
    const left = width < 500 ? 31 : 43, right = width - 6, bottom = height - 24, top = 13;
    const slot = (right - left) / rows.length, bar = Math.min(24, slot * .32), gap = Math.min(5, slot * .10);
    const y = (v) => bottom - v / 60000 * (bottom - top);
    centers = rows.map((_, i) => left + (i + .5) * slot);
    const defs = svgMark(svg, "defs", {});
    const pattern = svgMark(defs, "pattern", { id: "flow-hatch", patternUnits: "userSpaceOnUse", width: 5, height: 5 });
    svgMark(pattern, "path", { d: "M-1 1L1 -1M0 5L5 0M4 6L6 4", stroke: "#ddd", "stroke-width": 1.2 });
    for (const v of [0, 15000, 30000, 45000, 60000]) {
      hairline(svg, left, y(v), right, y(v), v ? "grid-line" : "zero-line");
      plotLabel(svg, left - 8, y(v) + 4, v ? v / 1000 + "K" : "0", "end");
    }
    rows.forEach((d, i) => {
      const cx = centers[i], spendX = cx + gap / 2, spendY = y(d.flow.spend), cost = amount(d, tag);
      topBar(svg, cx - gap / 2 - bar, y(d.flow.income), bar, bottom - y(d.flow.income), { class: "income-bar" });
      // Feb 2025 lacks the card feed; an unknown amount gets a gap, never a short spending column.
      if (d.i === 38) plotLabel(svg, spendX + bar / 2, bottom - 8, "?");
      else {
        topBar(svg, spendX, spendY, bar, bottom - spendY, { class: "spend-bar" });
        if (cost) svgMark(svg, "rect", { x: spendX, y: spendY, width: bar, height: y(0) - y(cost), fill: "url(#flow-hatch)", "data-tagged-cost": cost });
      }
      if (width > 490 || i % 2 === 0) plotLabel(svg, cx, height - 4, MON[d.m]);
      const hit = svgMark(svg, "rect", { x: cx - slot / 2, y: 0, width: slot, height: bottom + 1, class: "hit" });
      for (const event of ["pointermove", "click"]) hit.addEventListener(event, (e) => inspect(i, e.clientY));
    });
    $("#chart-window").textContent = monthName(rows[0]) + " – " + monthName(rows.at(-1));
    const sum = $("#tag-sum");
    sum.replaceChildren();
    if (tag) {
      el("i", "hatch", null, sum);
      el("span", "", tag.label, sum);
      el("b", "mono", money(Object.values(tag.entries).reduce((a,b) => a+b, 0)), sum);
    }
  }
  const shares = categories.map(([name, weight]) => {
    const monthly = closed.reduce((sum, d) => {
      const allocated = Object.values(tags).reduce((n, tag) => n + amount(d, tag), 0);
      const matched = Object.values(tags).filter((tag) => tag.category === name).reduce((n, tag) => n + amount(d, tag), 0);
      return sum + (d.flow.spend - allocated) * weight + matched;
    }, 0) / closed.length;
    return { name, monthly };
  }).sort((a,b) => b.monthly - a.monthly);
  for (const { name, monthly } of shares) {
    const row = el("div", "category-row", null, $("#categories"));
    el("span", "", name, row);
    const track = el("span", "category-track", null, row);
    el("i", "", null, track).style.width = monthly / shares[0].monthly * 100 + "%";
    el("b", "mono", fmt(monthly), row);
  }
  $("#rate").textContent = percent(T12.rate, 1);
  for (const [id, value] of [["income", T12.income], ["spending", T12.spend], ["saved", T12.saved]]) {
    const dd = $("#" + id);
    el("strong", "number", fmt(value), dd);
    el("small", "micro mono", "SEK / month", dd);
  }
  picker.addEventListener("change", () => { active = -1; renderChart(); });
  new ResizeObserver(renderChart).observe(host);
})();
