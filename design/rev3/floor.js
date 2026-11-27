"use strict";

const FLOOR = document.documentElement;
const PAGE = document.body.dataset.page;
const QUERY = new URLSearchParams(location.search);
const WALL = PAGE === "overview" && QUERY.has("wall");
FLOOR.toggleAttribute("data-wall", WALL);

const SNAPSHOT = "2026-11-27T14:32:00+01:00";
const PALETTE = Object.fromEntries(
  CLASSES.map(({ key }) => [key, getComputedStyle(FLOOR).getPropertyValue("--" + key).trim()])
);
const AMOUNT = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 });
const fmt = (value) => AMOUNT.format(value);
const money = (value) => fmt(value) + " SEK";
const signed = (value) => (value > 0 ? "+" : "") + fmt(value);
const monthKey = (d) => d.y + "-" + String(d.m + 1).padStart(2, "0");

function svgMark(parent, tag, attrs, label) {
  const mark = sv(tag, attrs, parent);
  if (label !== undefined) mark.textContent = label;
  return mark;
}

function plotFrame(host) {
  const svg = host.querySelector("svg");
  const width = host.clientWidth, height = host.clientHeight;
  svg.setAttribute("viewBox", [0, 0, width, height].join(" "));
  svg.replaceChildren();
  return { svg, width, height };
}

function topBar(parent, x, y, width, height, attributes) {
  const bottom = y + height;
  const right = x + width;
  const r = Math.min(4, width / 2, height);
  const d = [
    "M", x, bottom, "V", y + r,
    "Q", x, y, x + r, y, "H", right - r,
    "Q", right, y, right, y + r, "V", bottom, "Z",
  ].join(" ");
  return svgMark(parent, "path", { d, ...attributes });
}

function plotLabel(svg, x, y, label, anchor = "middle", cls = "") {
  return svgMark(svg, "text", { x, y, class: "axis-label " + cls, "text-anchor": anchor }, label);
}

function hairline(svg, x1, y1, x2, y2, cls) {
  return svgMark(svg, "line", { x1, y1, x2, y2, class: cls, "stroke-width": 1 });
}

function setupHeader() {
  const brandMark = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'
    + '<rect x="2" y="13" width="5" height="8" rx="1.3"/><rect x="9.5" y="8" width="5" height="13" rx="1.3"/>'
    + '<rect x="17" y="3" width="5" height="18" rx="1.3"/></svg>Watchfloor';
  const wallIcon = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">'
    + '<rect x="2.5" y="3" width="15" height="10.5" rx="1.6"/><path d="M10 13.5v3m-3 0h6"/></svg>';
  const top = el("div", "frame", null, $("#topbar"));
  const brand = el(WALL ? "span" : "a", "brand", null, top);
  brand.innerHTML = brandMark;
  if (!WALL) {
    brand.href = "overview.html";
    const nav = el("nav", "segments nav", null, top);
    nav.setAttribute("aria-label", "Views");
    for (const [page, title] of [["overview", "Overview"], ["company", "Company"]]) {
      const link = el("a", "", title, nav);
      link.href = page + ".html";
      if (page === PAGE) link.setAttribute("aria-current", "page");
    }
  }
  const meta = el("div", "header-meta", null, top);
  const demo = el("span", "demo", "Demo", meta);
  demo.title = "Synthetic data";
  const clock = el("time", "clock mono", null, meta);
  const dial = el("b", "", null, clock);
  const zone = el("small", "", null, clock);

  if (!WALL) {
    const button = el("button", "icon-button", null, meta);
    button.type = "button";
    button.title = "Wall mode (W)";
    button.setAttribute("aria-label", "Wall mode");
    button.innerHTML = wallIcon;
    button.addEventListener("click", () => location.assign("overview.html?wall"));
  }

  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Stockholm", hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23", timeZoneName: "shortOffset",
  });
  function tick() {
    const now = new Date();
    const parts = Object.fromEntries(formatter.formatToParts(now).map(({ type, value }) => [type, value]));
    dial.textContent = [parts.hour, parts.minute, parts.second].join(":");
    zone.textContent = parts.timeZoneName === "GMT+2" ? "CEST" : "CET";
    clock.dateTime = now.toISOString();
  }
  tick();
  setInterval(tick, 1000);

  for (const stamp of document.querySelectorAll("[data-snapshot]")) {
    stamp.dateTime = SNAPSHOT;
    stamp.textContent = "27 Nov 2026 · 14:32 CET";
  }
}

setupHeader();

document.addEventListener("keydown", (event) => {
  if (event.key.toLowerCase() !== "w" || event.altKey || event.ctrlKey || event.metaKey
    || event.target.closest("input, select, textarea, [contenteditable]")) return;
  location.assign(WALL ? "overview.html" : "overview.html?wall");
});
