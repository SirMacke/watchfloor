"use strict";

const TAGS = {
  motorcycle: {
    name: "Motorcycle",
    entries: [
      { month: "2026-05", label: "Licence", cost: 23800 },
      { month: "2026-06", label: "Helmet & gear", cost: 12400 },
      { month: "2026-09", label: "Protective gear", cost: 5900 },
      { month: "2027-05", label: "Motorcycle", cost: -ASSUME.events.find((event) => event.i === 65).cash },
    ],
  },
  holiday: {
    name: "Holiday 2025",
    entries: [
      { month: "2025-04", label: "Flights", cost: 8400 },
      { month: "2025-07", label: "Accommodation", cost: 14700 },
      { month: "2025-08", label: "Local spending", cost: 9800 },
    ],
  },
};
const CLASS_LABELS = {
  cash: "Cash", broker: "Brokerage", company: "Companies", p2p: "P2P", physical: "Physical", crypto: "Crypto",
};
const FORECAST = project(24);
const DOWNSIDE = project(24, "low");
const UPSIDE = project(24, "high");
const PERIODS = { 12: 6, 36: 12, 60: 24 };
const currentMonth = monthKey(LATEST);
const firstLicence = TAGS.motorcycle.entries[0].month;
const events = new Map(MILESTONES.filter((event) => event.label !== "Motorcycle licence").map((event) => [event.i, event]));
const statusName = { open: "Open", closed: "Closed", backfill: "Backfilled", unknown: "Partial", incomplete: "Incomplete", plan: "Forecast" };
const tagPicker = $("#spending-tag");
const plot = $("#wealth-plot");
const tip = plot.querySelector(".tooltip");
let range = innerWidth <= 620 ? 12 : 60;
let activeTag = WALL ? "" : QUERY.get("tag") || "";
if (!Object.hasOwn(TAGS, activeTag)) activeTag = "";
if (activeTag && !QUERY.has("range") && TAGS[activeTag].entries[0].month < monthKey(DATA.at(-range))) range = 36;
const requestedRange = Number(QUERY.get("range"));
if (!WALL && Object.hasOwn(PERIODS, requestedRange)) range = requestedRange;

function totalCost(tag) {
  return tag.entries.reduce((sum, entry) => sum + entry.cost, 0);
}

function cumulativeCost(tag, month) {
  return tag.entries.reduce((sum, entry) => month >= entry.month ? sum + entry.cost : sum, 0);
}

function displayFigures() {
  const liquid = CLASSES.filter((asset) => asset.liquid).reduce((sum, asset) => sum + LATEST.v[asset.key], 0);
  const improvement = LATEST.net - PREV.net;
  const yearGrowth = (LATEST.net - YEAR_AGO.net) / YEAR_AGO.net;
  const independence = fiMonth(project(240));
  const figures = [
    ["Liquid", (liquid / 1e6).toFixed(2) + "M", "SEK", pct(liquid / LATEST.total).replace(" %", "%") + " of assets", money(liquid)],
    ["November", (improvement < 0 ? "−" : "+") + (Math.abs(improvement) / 1e3).toFixed() + "K", "SEK",
      pctSigned(improvement / PREV.net).replace(" %", "%") + " MoM", signed(improvement) + " SEK"],
    ["Runway", (LATEST.v.cash / T12.spend).toFixed(1), "MO", (LATEST.v.cash / 1e3).toFixed() + "K SEK cash"],
    ["Independence", Math.round(LATEST.net / FI_TARGET * 100) + "%", "", independence.y + " projected"],
  ];
  $("#net").textContent = fmt(LATEST.net);
  $("#year-change").textContent = pctSigned(yearGrowth).replace(" %", "%");
  $("#year-change").dataset.direction = dir(yearGrowth);

  const aside = $("#metrics");
  for (const [label, value, unit, note, exact] of figures) {
    const tile = el("dl", "tile metric", null, aside);
    el("dt", "label", label, tile);
    const number = el("dd", "number", null, tile);
    el("span", "", value, number);
    if (unit) el("span", "unit", unit, number);
    if (exact && !WALL) number.title = exact;
    el("dd", "metric-note", note, tile);
  }

  for (const asset of CLASSES) {
    const bar = el("i", "", null, $("#allocation-bar"));
    const value = LATEST.v[asset.key], shareOfAssets = value / LATEST.total;
    bar.style.setProperty("--swatch", PALETTE[asset.key]);
    bar.style.flexGrow = shareOfAssets;
    const item = el("li", "", null, $("#allocation-legend"));
    const swatch = el("i", "swatch", null, item);
    swatch.style.setProperty("--swatch", PALETTE[asset.key]);
    swatch.setAttribute("aria-hidden", "true");
    const link = asset.key === "company" && !WALL;
    const label = el(link ? "a" : "span", "", CLASS_LABELS[asset.key], item);
    if (link) label.href = "company.html";
    if (!WALL) label.title = asset.name + " · " + money(value);
    el("span", "mono", share(shareOfAssets).replace(" %", "%"), item);
  }

  const healthy = SOURCES.filter((source) => source.st === "ok" || source.st === "manual");
  const stale = SOURCES.filter((source) => source.st === "stale");
  const action = SOURCES.filter((source) => source.st === "action");
  for (const [type, label, sources] of [["ok", "OK", healthy], ["stale", "Stale", stale], ["action", "Action", action]]) {
    const status = el("li", "status-item " + type, null, $("#statuses"));
    el("i", "lamp", null, status).setAttribute("aria-hidden", "true");
    el("b", "mono", String(sources.length), status);
    el("span", "", label, status);
    if (!WALL) status.title = sources.map((source) => source.name).join(", ");
  }
}

function drawFlag(svg, x, y, planned, tagged, name, width) {
  hairline(svg, x, y + 2, x, y + 10, "milestone-stem");
  svgMark(svg, "path", {
    d: ["M", x, y + 2, "V", y - 9, "H", x + (tagged ? 12 : 8), "L",
      x + (tagged ? 9 : 6), y - 5, "L", x + (tagged ? 12 : 8), y - 1, "H", x, "Z"].join(" "),
    fill: planned ? "#151515" : tagged ? "#f3f3f3" : "#acacac",
    stroke: tagged ? "#f3f3f3" : "#acacac",
  });
  if (name && width >= 600) {
    const textWidth = name.length * 7.4 + 9;
    const left = Math.min(width - textWidth - 2, Math.max(0, x - textWidth / 2));
    svgMark(svg, "rect", { x: left, y: y - 31, width: textWidth, height: 17, rx: 3, class: "flag-label-bg" });
    plotLabel(svg, left + textWidth / 2, y - 19, name, "middle", "plot-name");
  }
}

function drawStack(svg, d, left, barWidth, y, tagCost) {
  // Deduct debt from liquid classes at the base so the silhouette is net worth.
  let debt = d.loan;
  const parts = CLASSES.map(({ key }) => {
    const offset = Math.min(debt, d.v[key]);
    debt -= offset;
    return [key, d.v[key] - offset];
  }).filter(([, value]) => value > 0);
  const fullHeight = y(0) - y(d.net);
  const gaps = 2 * (parts.length - 1 + Number(tagCost > 0));
  const available = fullHeight - gaps;
  let bottom = y(0);
  parts.forEach(([key, value], index) => {
    const height = available * value / d.net;
    const top = bottom - height;
    const fill = d.proj ? "color-mix(in srgb, " + PALETTE[key] + " 54%, #171717)" : PALETTE[key];
    const attrs = { fill, class: "class-segment", "data-class": key, "data-month": monthKey(d) };
    if (index === parts.length - 1) topBar(svg, left, top, barWidth, height, attrs);
    else svgMark(svg, "rect", { x: left, y: top, width: barWidth, height, ...attrs });
    bottom = top - 2;
  });
  if (d.gap) {
    const top = y(d.net) + (tagCost ? 2 : 0);
    svgMark(svg, "rect", { x: left, y: top - 3, width: barWidth, height: 3, fill: "url(#tag-hatch)" });
  }
  if (tagCost > 0) {
    const tipY = y(d.net + tagCost);
    topBar(svg, left + .5, tipY, barWidth - 1, y(d.net) - tipY, {
      class: "tag-cap", "data-month": monthKey(d), "data-cost": tagCost,
    });
  }
}

let series = [], selected = null, layout;
function hideTip() {
  selected = null;
  tip.hidden = true;
  layout?.cursor?.setAttribute("visibility", "hidden");
}

function tipRows(parent, rows) {
  const dl = el("dl", "mono", null, parent);
  for (const [label, value] of rows) {
    el("dt", "", label, dl);
    el("dd", "", value, dl);
  }
}

function showMonth(index, clientY, onTagFlag = false) {
  if (WALL || !series.length) return;
  selected = index;
  const d = series[index], month = monthKey(d), tag = TAGS[activeTag];
  const x = layout.x(index);
  layout.cursor.setAttribute("x", x - layout.slot / 2);
  layout.cursor.setAttribute("visibility", "visible");
  tip.replaceChildren();
  const heading = el("div", "tooltip-head", null, tip);
  el("span", "", monthName(d, true), heading);
  el("span", "", statusName[d.state], heading);
  el("strong", "tooltip-value", money(d.net), tip);

  if (tag && month >= tag.entries[0].month) {
    const cost = cumulativeCost(tag, month);
    const block = el("div", "tooltip-note", null, tip);
    el("strong", "", tag.name, block);
    tipRows(block, [["Cost to date", money(cost)], ["Without spend", money(d.net + cost)], ["Tag total", money(totalCost(tag))]]);
    const purchase = tag.entries.find((entry) => entry.month === month);
    if (purchase) tipRows(block, [[purchase.label, money(purchase.cost)]]);
    if (month === tag.entries[0].month && tag.entries.at(-1).month > currentMonth) {
      const planned = totalCost(tag) - cumulativeCost(tag, currentMonth);
      tipRows(block, [["Includes planned", money(planned)]]);
    }
  }
  if (!onTagFlag) {
    const valuesBlock = el("div", "tooltip-note", null, tip);
    tipRows(valuesBlock, [
      ...CLASSES.map((asset) => [CLASS_LABELS[asset.key],
        d.gap?.key === asset.key && !d.v[asset.key] ? "Unknown" : fmt(d.v[asset.key])]),
      ["Student loan", fmt(-d.loan)],
    ]);
  }
  if (d.proj) {
    const scenarioBlock = el("div", "tooltip-note", null, tip);
    tipRows(scenarioBlock, [["Downside", money(DOWNSIDE[d.t - 1].net)], ["Upside", money(UPSIDE[d.t - 1].net)]]);
  }
  const event = month === firstLicence ? "Motorcycle licence" : events.get(d.i)?.label;
  if (event && event !== tag?.name && month !== tag?.entries[0].month) el("p", "tooltip-note", event, tip);
  if (d.gap) el("p", "tooltip-note", d.gap.who + " · " + d.gap.why, tip);

  tip.hidden = false;
  const box = plot.getBoundingClientRect();
  const anchor = box.left + x;
  const left = anchor > innerWidth / 2 ? anchor - tip.offsetWidth - 14 : anchor + 14;
  const top = onTagFlag ? clientY - tip.offsetHeight - 12 : (clientY ?? box.top + 38) - 22;
  tip.style.left = Math.max(8, Math.min(left, innerWidth - tip.offsetWidth - 8)) + "px";
  tip.style.top = Math.max(8, Math.min(top, innerHeight - tip.offsetHeight - 8)) + "px";
}

function renderChart() {
  hideTip();
  const { svg, width, height } = plotFrame(plot);
  if (!width || !height) return;
  const tag = TAGS[activeTag];
  const past = DATA.slice(-range);
  const future = FORECAST.slice(0, PERIODS[range]);
  series = past.concat(future);
  const compactPlot = width < 520;
  const left = WALL ? 43 : compactPlot ? 25 : 38, right = width - 5;
  const top = compactPlot ? 24 : 32, bottom = height - (WALL ? 29 : 23);
  const maxValue = Math.max(
    ...series.map((d) => d.net + (tag ? cumulativeCost(tag, monthKey(d)) : 0)),
    ...UPSIDE.slice(0, future.length).map((d) => d.net),
  );
  const ceiling = Math.ceil(maxValue / 500000) * 500000;
  const y = (value) => bottom - value * (bottom - top) / ceiling;
  const slot = (right - left) / series.length;
  const barWidth = Math.min(24, slot * (compactPlot ? .78 : .75));
  const x = (i) => left + (i + .5) * slot;
  const today = left + past.length * slot;
  const todayX = Math.round(today) + .5;
  const defs = svgMark(svg, "defs", {});
  const hatch = svgMark(defs, "pattern", { id: "tag-hatch", patternUnits: "userSpaceOnUse", width: 5, height: 5 });
  svgMark(hatch, "rect", { width: 5, height: 5, fill: "#191919" });
  svgMark(hatch, "path", { d: "M-1 1L1 -1 M0 5L5 0 M4 6L6 4", stroke: "#d5d5d5", "stroke-width": 1 });

  svgMark(svg, "rect", { x: todayX, y: top - 8, width: right - todayX, height: bottom - top + 8, fill: "#161616" });
  const cursor = svgMark(svg, "rect", {
    class: "cursor", width: slot, y: top - 8, height: bottom - top + 8, visibility: "hidden",
  });
  layout = { x, slot, cursor };

  for (let mark = 0; mark <= ceiling; mark += 2e6) {
    const yy = Math.round(y(mark)) + .5;
    hairline(svg, left, yy, right, yy, mark ? "grid-line" : "zero-line");
    plotLabel(svg, left - 6, yy + (WALL ? 5 : 4), mark ? mark / 1e6 + "M" : "0", "end");
  }
  const scenario = (cases) => [[todayX, y(LATEST.net)], ...future.map((_, i) => [x(past.length + i), y(cases[i].net)])];
  const hi = scenario(UPSIDE), lo = scenario(DOWNSIDE);
  const points = (pairs) => pairs.map((pair) => pair.join(",")).join(" ");
  svgMark(svg, "polygon", { points: points(hi.concat(lo.slice().reverse())), class: "scenario-band" });

  series.forEach((d, i) => {
    const month = monthKey(d);
    const cost = tag ? cumulativeCost(tag, month) : 0;
    drawStack(svg, d, x(i) - barWidth / 2, barWidth, y, cost);
  });

  for (const edge of [hi, lo]) svgMark(svg, "polyline", { points: points(edge), class: "scenario-edge" });
  hairline(svg, todayX, top - 8, todayX, bottom, "today-line");
  plotLabel(svg, todayX + 7, top - 13, "Today", "start", "plot-name");
  if (right - todayX > (compactPlot ? 100 : WALL ? 145 : 105)) {
    plotLabel(svg, right, top - 13, "Forecast", "end");
  }

  let flagPosition;
  series.forEach((d, i) => {
    const month = monthKey(d);
    const tagStart = tag && month === tag.entries[0].month;
    const milestone = events.get(d.i);
    if (tagStart || milestone || month === firstLicence) {
      const cost = tag ? cumulativeCost(tag, month) : 0;
      const flagY = y(d.net + cost) - 10;
      drawFlag(svg, x(i), flagY, milestone?.planned && !tagStart, tagStart, tagStart && tag.name, width);
      if (tagStart) flagPosition = { x: x(i), y: flagY, index: i };
    }
  });

  let previous = -Infinity;
  series.forEach((d, i) => {
    const eligible = range === 12 ? i === 0 || d.m % 3 === 0 : d.m === 0;
    if (!eligible) return;
    const position = Math.min(right - 13, Math.max(left + 10, x(i)));
    if (position - previous < (compactPlot ? 36 : WALL ? 65 : 51)) return;
    const label = range === 12 ? MON[d.m] + (i === 0 || d.m === 0 ? " ’" + String(d.y).slice(2) : "") : String(d.y);
    plotLabel(svg, position, height - 5, label);
    previous = position;
  });

  if (WALL) return;
  series.forEach((d, i) => {
    const hit = svgMark(svg, "rect", {
      class: "hit", "data-month": monthKey(d), x: x(i) - slot / 2, y: 0, width: slot, height,
    });
    hit.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "touch") showMonth(i, event.clientY);
    });
    hit.addEventListener("click", (event) => showMonth(i, event.clientY));
  });
  if (flagPosition) {
    const { x, y, index } = flagPosition;
    const flag = svgMark(svg, "rect", { class: "hit tag-flag", x: x - 4, y: y - 11, width: 19, height: 22 });
    flag.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "touch") showMonth(index, event.clientY, true);
    });
    flag.addEventListener("click", (event) => showMonth(index, event.clientY, true));
  }
}

function updateControls() {
  for (const button of document.querySelectorAll("[data-range]")) {
    button.setAttribute("aria-pressed", String(Number(button.dataset.range) === range));
  }
  tagPicker.value = activeTag;
  tagPicker.toggleAttribute("data-active", !!activeTag);
  const tag = TAGS[activeTag];
  $("#tag-key").hidden = !tag;
  if (tag) {
    $("#tag-name").textContent = tag.name;
    $("#tag-cost").textContent = money(totalCost(tag));
  }
}

function syncQuery() {
  const url = new URL(location.href);
  if (activeTag) url.searchParams.set("tag", activeTag);
  else url.searchParams.delete("tag");
  url.searchParams.set("range", range);
  history.replaceState(null, "", url);
}

function setControls() {
  if (WALL) {
    plot.removeAttribute("tabindex");
    plot.removeAttribute("role");
    plot.setAttribute("aria-label", "Monthly net worth in SEK");
    return;
  }
  for (const button of document.querySelectorAll("[data-range]")) {
    button.addEventListener("click", () => {
      range = Number(button.dataset.range);
      syncQuery();
      updateControls();
      renderChart();
    });
  }
  tagPicker.addEventListener("change", () => {
    activeTag = tagPicker.value;
    const tag = TAGS[activeTag];
    if (tag && tag.entries[0].month < monthKey(DATA.at(-range))) range = 36;
    syncQuery();
    updateControls();
    renderChart();
  });
  plot.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "touch") hideTip();
  });
  plot.addEventListener("blur", hideTip);
  plot.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideTip();
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const start = selected ?? range - 1;
    const step = event.key === "ArrowLeft" ? -1 : 1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? series.length - 1 : start + step;
    showMonth(Math.max(0, Math.min(series.length - 1, next)));
  });
  document.addEventListener("pointerdown", (event) => {
    if (!plot.contains(event.target)) hideTip();
  });
}

displayFigures();
setControls();
updateControls();
renderChart();
new ResizeObserver(renderChart).observe(plot);
