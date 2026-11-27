"use strict";

(() => {
  const { el, money } = Floor;
  const method = {
    "Demo Bank": "PSD2", "Demo Broker": "API", "Social trading": "Import", "Demo Exchange": "API",
    "Cold wallets": "API", "Demo P2P": "Import", "Company books": "API", "FX & prices": "API",
    "Physical assets": "Manual", "Student loan": "Import",
  };
  const sources = SOURCES.map((s) => ({ ...s, method: method[s.name] }));
  const sourceOf = (key, name) => {
    switch (key) {
      case "cash": return "Demo Bank";
      case "broker": return name.startsWith("Demo Broker") ? "Demo Broker" : "Social trading";
      case "company": return "Company books";
      case "p2p": return "Demo P2P";
      case "physical": return "Physical assets";
      case "crypto": return name.startsWith("Cold wallet") ? "Cold wallets" : "Demo Exchange";
    }
  };
  const accounts = Object.entries(ACCOUNTS).flatMap(([key, list]) => list.map(([name, share]) => ({
    name, short: name.replace(/^Demo Bank · |^Demo Broker · /, "").replace("Cold wallet · ", "Wallet · "),
    source: sourceOf(key, name), balance: LATEST.v[key] * share,
  })));
  accounts.push({ name: "Student loan", short: "Student loan", source: "Student loan", balance: -LATEST.loan });
  const byName = (name) => sources.find((s) => s.name === name);
  const reconciled = new Set(accounts.filter((a) => byName(a.source).st === "ok").map((a) => a.name));
  const states = { closed: "Closed", backfill: "Backfilled", unknown: "Unknown", incomplete: "Incomplete" };
  const statusLabel = { ok: "OK", stale: "Stale", action: "Action", manual: "Manual" };
  const yearPicker = $("#coverage-year");
  const dialog = $("#source-dialog");
  dialog.setAttribute("aria-labelledby", "dialog-title");
  let monthClosed = false;

  function sourceDialog(source) {
    const content = $("#dialog-content");
    content.replaceChildren();
    $("#dialog-title").textContent = source.name;
    const meta = el("p", "dialog-meta", null, content);
    el("i", "lamp " + source.st, null, meta);
    meta.append(source.method + " · " + statusLabel[source.st] + " · " + source.age);
    el("p", "dialog-description", source.why || source.sub, content);
    const linked = accounts.filter((a) => a.source === source.name);
    for (const a of linked) {
      const row = el("div", "dialog-row", null, content);
      el("span", "", a.short, row);
      el("b", "mono", money(a.balance), row);
    }
    const action = source.st === "action" ? "Simulate login" : source.st === "stale" ? "Import demo statement" : null;
    if (action) {
      const btn = el("button", "action-button dialog-action", action, content);
      btn.addEventListener("click", () => {
        source.st = "ok";
        source.age = "Now";
        source.why = null;
        renderSources();
        dialog.close();
      });
    }
    dialog.showModal();
  }
  function renderSources() {
    const body = $("#sources");
    body.replaceChildren();
    for (const s of sources) {
      const tr = el("tr", "", null, body);
      const th = el("th", "", null, tr);
      th.scope = "row";
      const source = el("div", "source-name", null, th);
      const lamp = el("i", "lamp " + s.st, null, source);
      lamp.title = statusLabel[s.st];
      lamp.setAttribute("role", "img");
      lamp.setAttribute("aria-label", statusLabel[s.st]);
      el("span", "", s.name, source);
      el("td", "method", s.method, tr);
      el("td", "mono", s.age, tr);
      const action = s.st === "action" ? "Log in" : s.st === "stale" ? "Import" : "Review";
      const button = el("button", "source-action " + s.st, action, el("td", "", null, tr));
      button.setAttribute("aria-label", action + " · " + s.name);
      button.addEventListener("click", () => sourceDialog(s));
    }
    $("#source-legend").replaceChildren();
    for (const [key, label] of Object.entries(statusLabel)) {
      const li = el("li", "status-item " + key, null, $("#source-legend"));
      el("i", "lamp", null, li);
      el("span", "", sources.filter((s) => s.st === key).length + " " + label, li);
    }
  }
  function statusAt(account, month) {
    if (!month) return "unknown";
    if (month.gap?.who === account.name) return month.state;
    return month.i <= 18 ? "backfill" : "closed";
  }
  function renderCoverage() {
    const year = Number(yearPicker.value), ytd = year === LATEST.y, current = LATEST.m;
    const months = Array.from({ length: ytd ? current + 1 : 12 }, (_, m) => DATA.find((d) => d.y === year && d.m === m));
    const head = $("#months"), body = $("#accounts");
    head.replaceChildren();
    body.replaceChildren();
    const tr = el("tr", "", null, head);
    el("th", "", "Account", tr).scope = "col";
    months.forEach((_, m) => { el("th", ytd && m === current ? "current-month" : "", MON[m], tr).scope = "col"; });
    for (const account of accounts) {
      const row = el("tr", "", null, body);
      const header = el("th", "", account.short, row);
      header.scope = "row";
      header.title = account.name;
      months.forEach((d, m) => {
        const cell = el("td", "", null, row);
        if (ytd && m === current && !monthClosed) {
          const box = el("input", "reconcile", null, cell);
          box.type = "checkbox";
          box.checked = reconciled.has(account.name);
          box.setAttribute("aria-label", "Reconcile " + account.name);
          box.addEventListener("change", () => {
            const s = byName(account.source);
            if (box.checked && ["action", "stale"].includes(s.st)) {
              box.checked = false;
              sourceDialog(s);
              return;
            }
            box.checked ? reconciled.add(account.name) : reconciled.delete(account.name);
            updateCount();
          });
        } else {
          const status = statusAt(account, d);
          const mark = el("i", "coverage-mark " + status, null, cell);
          const label = account.name + " · " + MON[m] + " " + year + " · " + states[status];
          mark.setAttribute("aria-label", label);
          mark.setAttribute("role", "img");
          cell.title = label;
        }
      });
    }
    updateCount();
  }
  function updateCount() {
    const count = $("#close-count");
    count.textContent = reconciled.size;
    el("small", "", " / " + accounts.length, count);
    const track = $("#close-track");
    track.replaceChildren();
    accounts.forEach((a) => el("i", reconciled.has(a.name) ? "done" : "", null, track));
    $("#close-month").disabled = monthClosed || reconciled.size !== accounts.length;
    if (monthClosed) {
      const state = $("#month-state");
      state.className = "status-item ok";
      state.replaceChildren();
      el("i", "lamp", null, state);
      state.append("Closed");
      $("#close-month").textContent = "Closed · rev 1";
    }
  }
  for (let year = LATEST.y; year >= FIRST.y; year--) el("option", "", String(year), yearPicker).value = year;
  for (const [key, label] of Object.entries(states)) {
    const li = el("li", "", null, $("#map-key"));
    el("i", "coverage-mark " + key, null, li);
    li.append(label);
  }
  yearPicker.addEventListener("change", renderCoverage);
  $("#close-month").addEventListener("click", () => {
    if (reconciled.size !== accounts.length) return;
    monthClosed = true;
    renderCoverage();
  });
  renderSources();
  renderCoverage();
})();
