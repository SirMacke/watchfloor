
/* ═══ Monolith shared: short names, tooltip rows, one column chart ═══════════
   The persona, model and formatters above are inlined unchanged from design/src/base.js. */
const SHORT = { cash: "Cash", broker: "Brokerage", company: "Companies", p2p: "P2P", physical: "Physical", crypto: "Crypto" };
const signed = (n) => (n < 0 ? MINUS : "+") + group(n);
const isPhone = () => matchMedia("(max-width: 700px)").matches;
const arrowEl = (n, parent) => el("span", "arr " + dir(n), arrow(n), parent);

const tipHead = (tip, title, tag) => { const h = el("div", "tip-h", null, tip); el("span", "", title, h); if (tag) el("span", "tag", tag, h); };
const tipValue = (tip, value, unit) => { const v = el("div", "tip-v", value, tip); if (unit) el("small", "", unit, v); return v; };
const tipRow = (tip, color, name, value, cls) => {
  const r = el("div", "tip-r" + (cls ? " " + cls : ""), null, tip), k = el("span", "k", null, r);
  if (color) k.style.background = color;
  el("span", "n", name, r); el("span", "v", value, r);
};
const tipNote = (tip, text, hollow) => { const n = el("div", "tip-n", null, tip); el("i", hollow ? "hollow" : "", null, n); el("span", "", text, n); };
function placeTip(host, tip, cx, off, py) {
  const W = host.clientWidth, H = host.clientHeight, tw = tip.offsetWidth, th = tip.offsetHeight;
  let left = cx + off; if (left + tw > W - 4) left = cx - off - tw; if (left < 4) left = 4;
  tip.style.left = left + "px"; tip.style.top = Math.max(4, Math.min(H - th - 4, py - th / 2)) + "px"; tip.classList.add("on");
}

function niceStep(max, target) {
  const raw = max / target, pow = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const k of [1, 2, 2.5, 5, 10]) if (raw <= k * pow) return k * pow;
  return 10 * pow;
}

/* Column chart. A datum is one time slot:
     { up: [[cls, value]…], down: [[cls, value]…], tick, proj, part, cap, mark: {planned}, major, minor }
   Options: band {lo, hi}, divider {index, label}, end {value, text}, tip(d, i, el), padL, padR, maxBar,
   minor, ticks, animate, pinned. One y-axis, always. */
function colChart(host, cfg) {
  const svg = host.querySelector("svg"), tip = host.querySelector(".tip");
  const W = host.clientWidth, H = host.clientHeight;
  if (!W || !H) return;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.replaceChildren();
  svg.classList.toggle("rise", !!cfg.animate);
  const data = cfg.data, n = data.length;
  const sum = (a) => a ? a.reduce((s, p) => s + Math.max(0, p[1]), 0) : 0;
  let maxUp = 0, maxDown = 0;
  for (const d of data) { maxUp = Math.max(maxUp, sum(d.up), d.tick || 0); maxDown = Math.max(maxDown, sum(d.down), -(d.tick || 0)); }
  if (cfg.band) for (const v of cfg.band.hi) if (v != null) maxUp = Math.max(maxUp, v);
  const hasMajor = data.some(d => d.major), showMinor = !!cfg.minor;
  const m = { l: cfg.padL == null ? 40 : cfg.padL, r: cfg.padR == null ? 8 : cfg.padR, t: cfg.padT == null ? 26 : cfg.padT, b: 8 + (showMinor ? 18 : 0) + (hasMajor ? 18 : 0) };
  const step = niceStep(maxUp, cfg.ticks || 4), top = Math.ceil(maxUp / step - 1e-9) * step;
  const mirrored = maxDown > top * 0.25;
  const bottom = maxDown === 0 ? 0 : mirrored ? Math.ceil(maxDown / step - 1e-9) * step : maxDown * 1.35;
  const pw = W - m.l - m.r, ph = H - m.t - m.b, yB = m.t + ph;
  const Y = (v) => m.t + (top - v) / (top + bottom) * ph;
  const slot = pw / n, bw = Math.max(2, Math.min(cfg.maxBar || 24, Math.round(slot * 0.68)));
  const X = (i) => m.l + slot * i + (slot - bw) / 2, CX = (i) => m.l + slot * (i + 0.5);
  const gap = bw < 5 ? 1.5 : 2, rad = Math.min(4, bw / 2.5);

  const hover = sv("rect", { class: "hoverband", x: 0, y: m.t - 14, width: slot, height: ph + 14, rx: 4 }, svg);
  for (let v = mirrored ? -bottom : 0; v <= top + 1e-9; v += step) {                 // grid + clean y ticks
    const y = Math.round(Y(v)) + 0.5, zero = Math.abs(v) < 1e-9;
    sv("line", { class: zero ? "axis" : "grid", x1: m.l, x2: W - m.r, y1: y, y2: y }, svg);
    sv("text", { x: m.l - 10, y, "text-anchor": "end", "dominant-baseline": "middle" }, svg).textContent = zero ? "0" : compact(Math.abs(v));
  }
  const minorY = yB + 19, majorY = yB + (showMinor ? 37 : 19);
  if (hasMajor) {                                                                    // one label per year, centred on its months
    let from = 0;
    const label = (a, b) => { if ((b - a) * slot >= 36) sv("text", { x: m.l + slot * (a + b) / 2, y: majorY, "text-anchor": "middle" }, svg).textContent = data[a].major; };
    data.forEach((d, i) => { if (i > 0 && d.major !== data[i - 1].major) { label(from, i); from = i; } });
    label(from, n);
  }

  const minorEvery = Math.max(1, Math.ceil(30 / slot)), cols = [], tops = [];
  data.forEach((d, i) => {
    const g = sv("g", { class: "col" + (d.proj ? " proj" : "") + (d.part ? " part" : "") }, svg);
    if (cfg.animate) g.style.setProperty("--d", Math.round(i / n * 420) + "ms");
    const x = X(i), upParts = (d.up || []).filter(p => p[1] > 0);
    let acc = 0;
    upParts.forEach(([key, v], j) => {
      const yb = Y(acc); acc += v; const isTop = j === upParts.length - 1;
      let yt = Y(acc) + (isTop ? 0 : gap); if (yb - yt < 1) yt = yb - 1;               // 2 px surface gap between segments
      if (isTop) {
        const r = Math.min(rad, yb - yt);
        sv("path", { class: "seg-" + key, d: `M${x} ${yb}V${yt + r}Q${x} ${yt} ${x + r} ${yt}H${x + bw - r}Q${x + bw} ${yt} ${x + bw} ${yt + r}V${yb}Z` }, g);
      } else sv("rect", { class: "seg-" + key, x, y: yt, width: bw, height: yb - yt }, g);
    });
    const topY = Y(acc); tops.push(topY);
    let dacc = 0; const downParts = (d.down || []).filter(p => p[1] > 0);
    downParts.forEach(([key, v], j) => {
      const yt = Y(-dacc) + (j === 0 ? 1.5 : gap); dacc += v; const isEnd = j === downParts.length - 1;
      let yb = Y(-dacc); if (yb - yt < 1) yb = yt + 1;
      if (isEnd) {
        const r = Math.min(rad, yb - yt);
        sv("path", { class: "seg-" + key, d: `M${x} ${yt}V${yb - r}Q${x} ${yb} ${x + r} ${yb}H${x + bw - r}Q${x + bw} ${yb} ${x + bw} ${yb - r}V${yt}Z` }, g);
      } else sv("rect", { class: "seg-" + key, x, y: yt, width: bw, height: yb - yt }, g);
    });
    if (d.cap) sv("rect", { class: "cap", x: x + 0.5, y: topY - gap - 5.5, width: bw - 1, height: 5, rx: 1.5 }, g);   // "more here, amount unknown"
    if (d.tick != null) {
      const ty = Y(d.tick);
      sv("rect", { class: "tick-ring", x: x - 3, y: ty - 3, width: bw + 6, height: 6 }, g);
      sv("rect", { class: "tick", x: x - 2, y: ty - 1, width: bw + 4, height: 2, rx: 1 }, g);
    }
    if (d.mark) {                                                                      // milestone: one tiny rounded square above its month
      const s = 5, my = topY - (d.cap ? 19 : 12);
      sv("rect", { class: "mk" + (d.mark.planned ? " planned" : ""), x: CX(i) - s / 2, y: my - s / 2, width: s, height: s, rx: 1.5 }, g);
    }
    if (showMinor && d.minor && (n - 1 - i) % minorEvery === 0) sv("text", { x: CX(i), y: minorY, "text-anchor": "middle" }, svg).textContent = d.minor;
    cols.push(g);
  });

  const bandIdx = cfg.band ? data.map((d, i) => i).filter(i => cfg.band.hi[i] != null) : [];
  if (bandIdx.length) {                                                              // scenario range: a pale ribbon over the projected columns
    const edge = (side) => bandIdx.map(i => `${CX(i).toFixed(1)} ${Y(cfg.band[side][i]).toFixed(1)}`);
    sv("path", { class: "sband", d: "M" + edge("hi").concat(edge("lo").reverse()).join("L") + "Z" }, svg);
  }
  if (bandIdx.length) for (const side of ["hi", "lo"])
    sv("path", { class: "sband-edge", d: "M" + bandIdx.map(i => `${CX(i).toFixed(1)} ${Y(cfg.band[side][i]).toFixed(1)}`).join("L") }, svg);
  if (cfg.divider) {
    const x = Math.round(m.l + slot * cfg.divider.index) + 0.5;
    sv("line", { class: "today", x1: x, x2: x, y1: m.t - 14, y2: yB }, svg);
    sv("text", { class: "today-l", x: x + 7, y: m.t - 6 }, svg).textContent = cfg.divider.label;
  }
  if (cfg.end) sv("text", { class: "end", x: W - m.r + 8, y: Y(cfg.end.value), "dominant-baseline": "middle" }, svg).textContent = cfg.end.text;

  data.forEach((d, i) => {                                                             // hit targets: the whole slot
    const r = sv("rect", { class: "hit", x: m.l + slot * i, y: m.t - 14, width: slot, height: H - m.t + 14 }, svg);
    r.addEventListener("pointerenter", (e) => activate(i, e));
    r.addEventListener("pointermove", (e) => activate(i, e));
  });

  const cc = host._cc = { n, active: null, pinned: cfg.pinned == null ? null : cfg.pinned };
  function activate(i, evt) {
    if (cc.active !== i) {
      cols.forEach((c, j) => c.classList.toggle("is-active", j === i));
      svg.classList.add("has-active"); hover.setAttribute("x", m.l + slot * i);
      tip.replaceChildren(); cfg.tip(data[i], i, tip); cc.active = i;
    }
    placeTip(host, tip, CX(i), slot / 2 + 12, evt ? evt.clientY - host.getBoundingClientRect().top : m.t + ph * 0.42);
  }
  function hide() { svg.classList.remove("has-active"); cols.forEach(c => c.classList.remove("is-active")); tip.classList.remove("on"); cc.active = null; }
  cc.activate = activate; cc.hide = hide;
  if (!host._wired) {
    host._wired = true;
    host.addEventListener("pointerleave", () => { host._cc.pinned = null; host._cc.hide(); });
    host.addEventListener("focus", () => { if (host._cc.active == null) host._cc.activate(host._cc.n - 1, null); });
    host.addEventListener("blur", () => { if (host._cc.pinned == null) host._cc.hide(); });
    host.addEventListener("keydown", (e) => {
      const c = host._cc, cur = c.active == null ? c.n - 1 : c.active;
      if (e.key === "Escape") { c.hide(); return; }
      const to = { ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: c.n - 1 }[e.key];
      if (to == null) return; e.preventDefault(); c.activate(Math.max(0, Math.min(c.n - 1, to)), null);
    });
  }
  if (cc.pinned != null && cc.pinned >= 0 && cc.pinned < n) activate(cc.pinned, null); else hide();
}
const hashFlags = () => location.hash.replace(/^#/, "").split(/[,&]/).filter(Boolean).map(t => t.split("="));
