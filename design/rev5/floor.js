"use strict";

// Classic-script module for mockups that open directly from disk.
window.Floor = (() => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const STOCKHOLM = "Europe/Stockholm";
  const NAV = [
    ["overview", "Overview"],
    ["accounts", "Accounts"],
    ["cashflow", "Cash flow"],
    ["planning", "Planning"],
    ["data", "Data"],
  ];
  const tokens = getComputedStyle(document.documentElement);
  const palette = Object.freeze(Object.fromEntries(
    ["cash", "broker", "company", "p2p", "physical", "crypto"]
      .map((asset) => [asset, tokens.getPropertyValue("--" + asset).trim()])
  ));

  const amount = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 });
  const fmt = (value) => amount.format(value);
  const money = (value) => fmt(value) + " SEK";
  const signed = (value) => (value > 0 ? "+" : "") + fmt(value);
  const percent = (value, digits = 0, showSign = false) =>
    (value < 0 ? "−" : showSign ? "+" : "") + (Math.abs(value) * 100).toFixed(digits) + "%";
  const monthKey = ({ y, m }) => y + "-" + String(m + 1).padStart(2, "0");

  function el(tag, cls, label, parent) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (label != null) node.textContent = label;
    parent.append(node);
    return node;
  }

  function svgMark(parent, tag, attrs, label) {
    const mark = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) mark.setAttribute(name, value);
    if (label !== undefined) mark.textContent = label;
    parent.append(mark);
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

  function bindSegments(selector, onSelect) {
    const buttons = document.querySelectorAll(selector);
    for (const button of buttons) {
      button.addEventListener("click", () => {
        for (const candidate of buttons) candidate.setAttribute("aria-pressed", String(candidate === button));
        onSelect(button);
      });
    }
  }

  function tipRows(parent, rows) {
    const dl = el("dl", "mono", null, parent);
    for (const [label, value] of rows) {
      el("dt", "", label, dl);
      el("dd", "", value, dl);
    }
    return dl;
  }

  function chartTooltip(host, { onDismiss, onNavigate } = {}) {
    const node = host.querySelector(".tooltip");
    function hide() {
      node.hidden = true;
      onDismiss?.();
    }

    function reset(title, status, value) {
      node.replaceChildren();
      const heading = el("div", "tooltip-head", null, node);
      el("span", "", title, heading);
      if (status) el("span", "", status, heading);
      if (value != null) el("strong", "tooltip-value", value, node);
      return node;
    }

    function show(x, clientY, { above = false } = {}) {
      node.hidden = false;
      const box = host.getBoundingClientRect();
      const anchorX = box.left + x;
      const anchorY = clientY ?? box.top + 38;
      const left = anchorX > innerWidth / 2 ? anchorX - node.offsetWidth - 14 : anchorX + 14;
      const top = above ? anchorY - node.offsetHeight - 12 : anchorY - 22;
      node.style.left = Math.max(8, Math.min(left, innerWidth - node.offsetWidth - 8)) + "px";
      node.style.top = Math.max(8, Math.min(top, innerHeight - node.offsetHeight - 8)) + "px";
    }

    host.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "touch") hide();
    });
    host.addEventListener("blur", hide);
    host.addEventListener("keydown", (event) => {
      if (event.key === "Escape") hide();
      if (onNavigate && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        onNavigate(event.key);
      }
    });
    document.addEventListener("pointerdown", (event) => {
      if (!host.contains(event.target)) hide();
    });
    return { reset, show, hide };
  }

  function setupHeader(host) {
    const { page, nav: section = page } = document.body.dataset;
    const top = el("div", "frame", null, host);
    const brand = el("a", "brand", null, top);
    brand.href = "overview.html";
    const icon = svgMark(brand, "svg", { viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": true });
    for (const [x, y, height] of [[2, 13, 8], [9.5, 8, 13], [17, 3, 18]]) {
      svgMark(icon, "rect", { x, y, width: 5, height, rx: 1.3 });
    }
    brand.append("Watchfloor");

    const nav = el("nav", "nav", null, top);
    nav.setAttribute("aria-label", "Primary");
    for (const [id, title] of NAV) {
      const link = el("a", "", title, nav);
      link.href = id + ".html";
      if (id === section) link.setAttribute("aria-current", id === page ? "page" : "true");
    }

    const meta = el("div", "header-meta", null, top);
    el("span", "demo", "Demo", meta).title = "Synthetic data";
    const clock = el("time", "clock mono", null, meta);
    const dial = el("b", "", null, clock);
    const zone = el("small", "", null, clock);
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: STOCKHOLM, hour: "2-digit", minute: "2-digit", second: "2-digit",
      hourCycle: "h23", timeZoneName: "short",
    });
    function tick() {
      const now = new Date();
      const parts = formatter.formatToParts(now);
      dial.textContent = parts.filter(({ type }) => ["hour", "minute", "second"].includes(type))
        .map(({ value }) => value).join(":");
      zone.textContent = parts.find(({ type }) => type === "timeZoneName").value;
      clock.dateTime = now.toISOString();
    }
    tick();
    setInterval(tick, 1000);
  }

  function setupSnapshots() {
    const dateFormat = new Intl.DateTimeFormat("en-GB", {
      timeZone: STOCKHOLM, day: "numeric", month: "short", year: "numeric",
    });
    const timeFormat = new Intl.DateTimeFormat("en-GB", {
      timeZone: STOCKHOLM, hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short",
    });
    for (const stamp of document.querySelectorAll("time[data-snapshot][datetime]")) {
      const date = new Date(stamp.dateTime);
      if (Number.isFinite(date.getTime())) stamp.textContent = dateFormat.format(date) + " · " + timeFormat.format(date);
    }
  }

  function setupDots() {
    const field = el("div", "dot-field", null, document.body);
    field.setAttribute("aria-hidden", "true");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const period = 240_000;
    const interval = 500;
    let elapsed = 0, startedAt = null, timer;

    function paint(time) {
      const angle = (time % period) / period * 2 * Math.PI;
      const slow = Math.sin(angle), twice = Math.sin(2 * angle);
      const offsets = [[32 * slow, 18 * slow], [-30 * slow, 24 * twice], [20 * twice, -26 * slow]];
      offsets.forEach(([x, y], index) => {
        field.style.setProperty("--dot-x" + (index + 1), x.toFixed(2) + "px");
        field.style.setProperty("--dot-y" + (index + 1), y.toFixed(2) + "px");
      });
    }

    function sync() {
      if (startedAt !== null) {
        elapsed += performance.now() - startedAt;
        startedAt = null;
        clearInterval(timer);
      }
      if (motion.matches) {
        paint(0);
      } else if (!document.hidden) {
        startedAt = performance.now();
        paint(elapsed);
        timer = setInterval(() => paint(elapsed + performance.now() - startedAt), interval);
      }
    }

    document.addEventListener("visibilitychange", sync);
    motion.addEventListener("change", sync);
    sync();
  }

  const header = document.getElementById("topbar");
  if (header) setupHeader(header);
  setupSnapshots();
  setupDots();

  return Object.freeze({
    palette, fmt, money, signed, percent, monthKey, el,
    plotFrame, svgMark, topBar, plotLabel, hairline, bindSegments, chartTooltip, tipRows,
  });
})();
