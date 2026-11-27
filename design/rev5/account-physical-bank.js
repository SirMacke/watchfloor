"use strict";

// Shared only by the Physical and Bank mockups.
window.AccountDetail = (() => {
  const { bindSegments, chartTooltip, el, hairline, plotFrame, plotLabel, svgMark } = Floor;
  const monthFormat = new Intl.DateTimeFormat("en-GB", {
    month: "long", year: "numeric", timeZone: "UTC",
  });
  const dateFormat = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "2-digit", timeZone: "UTC",
  });

  function dateCell(parent, date) {
    const stamp = el("time", "", dateFormat.format(new Date(date)), parent);
    stamp.dateTime = date;
  }

  function secondaryNumber(id, value) {
    const parent = document.getElementById(id);
    el("span", "", value, parent);
    el("span", "unit", "SEK", parent);
  }

  function history(host, { data, guides, draw, describe }) {
    let months = data.slice(-Number(document.querySelector("[data-months][aria-pressed=true]").dataset.months));
    let layout, cursor, selected = null;
    const tip = chartTooltip(host, {
      onDismiss: () => {
        selected = null;
        cursor?.setAttribute("visibility", "hidden");
      },
      onNavigate: (key) => {
        const last = months.length - 1;
        const next = {
          Home: 0, End: last,
          ArrowLeft: selected === null ? last : Math.max(0, selected - 1),
          ArrowRight: selected === null ? 0 : Math.min(last, selected + 1),
        };
        inspect(next[key]);
      },
    });

    function inspect(index, event) {
      selected = index;
      const month = months[index];
      const date = new Date(Date.UTC(month.y, month.m, 1));
      describe(tip, monthFormat.format(date), month);
      const x = layout.x(index);
      cursor.setAttribute("x1", x);
      cursor.setAttribute("x2", x);
      cursor.setAttribute("visibility", "visible");
      tip.show(x, event?.clientY, { above: event?.pointerType === "touch" });
    }

    function render() {
      const { svg, width, height } = plotFrame(host);
      if (!width || !height) return;
      tip.hide();
      const left = width < 400 ? 32 : 43, right = width - 6;
      const top = 8, bottom = height - 25;
      const slot = (right - left) / months.length;
      const x = (index) => left + (index + .5) * slot;
      const grid = guides(months.length);
      const y = (value) => bottom - value / grid.at(-1) * (bottom - top);
      layout = { svg, months, width, left, right, top, bottom, slot, x, y };

      for (const value of grid) {
        const yy = Math.round(y(value)) + .5;
        hairline(svg, left, yy, right, yy, value ? "grid-line" : "zero-line");
        plotLabel(svg, left - 6, yy + 4, value ? value / 1000 + "K" : "0", "end");
      }
      draw(layout);
      cursor = hairline(svg, 0, top, 0, bottom, "account-cursor");
      cursor.setAttribute("visibility", "hidden");

      months.forEach((month, index) => {
        if (months.length > 12 && month.m === 0) {
          plotLabel(svg, x(index), height - 7, month.y);
        } else if (months.length === 12 && (width >= 540 || index % 2 === 0 || index === 11)) {
          plotLabel(svg, x(index), height - 7, MON[month.m]);
        }
        const hit = svgMark(svg, "rect", {
          x: left + index * slot, y: top, width: slot, height: bottom - top,
          class: "hit", "data-month": Floor.monthKey(month),
        });
        hit.addEventListener("pointerenter", (event) => {
          if (event.pointerType !== "touch") inspect(index, event);
        });
        hit.addEventListener("pointerdown", (event) => inspect(index, event));
      });
    }

    bindSegments("[data-months]", (button) => {
      months = data.slice(-Number(button.dataset.months));
      render();
    });
    new ResizeObserver(render).observe(host);
    render();
  }

  return Object.freeze({ history, dateCell, secondaryNumber });
})();
