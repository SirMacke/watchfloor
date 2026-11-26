// Builds the two self-contained Monolith mockups: src/<page>.html + src/shared.css + src/shared.js
// + the synthetic persona and formatters from design/src/base.js (read-only, everything above its tooltip helpers).
// Usage: node design/variants/a-monolith/build.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), src = join(here, "src");
const read = (f) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const base = read(join(here, "..", "..", "src", "base.js")), cut = base.indexOf("const icon =");
if (cut < 0) throw new Error("design/src/base.js: cut marker not found");
const parts = { "/*@shared.css*/": read(join(src, "shared.css")), "/*@data.js*/": base.slice(0, cut), "/*@shared.js*/": read(join(src, "shared.js")) };
const NOTE = (p) => `<!--
  GENERATED FILE. Edit design/variants/a-monolith/src/${p}.html, shared.css or shared.js,
  then run: node design/variants/a-monolith/build.mjs
  ALL DATA IS SYNTHETIC: generated in the script below from a fixed seed. No real person, account,
  institution or balance is represented.
-->`;
for (const p of ["overview", "company"]) {
  let html = read(join(src, p + ".html"));
  const put = (marker, text) => { if (!html.includes(marker)) throw new Error(`${p}.html: missing marker ${marker}`); html = html.split(marker).join(text); };
  for (const k in parts) put(k, parts[k]);
  put("<!--@generated-->", NOTE(p));
  writeFileSync(join(here, p + ".html"), html);
  console.log(`${p}.html  ${(html.length / 1024).toFixed(0)} kB`);
}
