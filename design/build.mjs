// Builds the self-contained design mockups: design/src/<page>.html + shared base → design/mockup-<page>.html
// Usage: node design/build.mjs
// Each page source is plain HTML with four include markers:
//   /*@base.css*/   <!--@icons-->   <!--@topbar-->   <!--@mnav-->   /*@base.js*/
// The output files have no local dependencies (only the IBM Plex web font, with system fallbacks).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), src = join(here, "src");
const read = (f) => readFileSync(join(src, f), "utf8").replace(/\r\n/g, "\n");
const css = read("base.css"), js = read("base.js");
const [icons, topbar, mnav] = read("shell.html").split("<!--@split-->").map((s) => s.trim());
const PAGES = ["overview", "account", "company", "cashflow", "planning"];
const NOTE = (p) => `<!--
  GENERATED FILE. Edit design/src/${p}.html (page) or design/src/base.css, base.js, shell.html (shared),
  then run: node design/build.mjs
  ALL DATA IS SYNTHETIC: generated in the script below from a fixed seed. No real person, account,
  institution or balance is represented.
-->`;

for (const p of PAGES) {
  if (!existsSync(join(src, p + ".html"))) { console.warn(`skip ${p}: no source`); continue; }
  let html = read(p + ".html");
  const put = (marker, text) => {
    if (!html.includes(marker)) throw new Error(`${p}.html: missing marker ${marker}`);
    html = html.split(marker).join(text);                 // split/join: no "$" replacement patterns
  };
  put("/*@base.css*/", css); put("<!--@icons-->", icons); put("<!--@topbar-->", topbar);
  put("<!--@mnav-->", mnav); put("/*@base.js*/", js); put("<!--@generated-->", NOTE(p));
  writeFileSync(join(here, `mockup-${p}.html`), html);
  console.log(`mockup-${p}.html  ${(html.length / 1024).toFixed(0)} kB`);
}
