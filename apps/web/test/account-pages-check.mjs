// Checks the account pages of every kind (D-0037), by mouse at 1440 px and by touch at 390 px, on the synthetic
// demo seed:
//   - a section is on the page only when there is data for it: no table of zeros, no empty box, and no side
//     column that holds one small thing beside a blank;
//   - a chart marks a month only when that tells months apart, and its key and its months' details name what is
//     marked: on account pages, class pages, the Overview's drill-down and Cash flow (D-0038);
//   - a broker account's remainder reads as a step under the holdings, and its money in and out lists what moved;
//   - a P2P account followed by its value alone shows its value, interest and money in and out, and an account
//     with a loan book keeps the whole book, with a column for each currency it holds;
//   - a bank account's side column sums the account up.
// Usage: start the demo (`pnpm demo`), then
//   BASE_URL=http://127.0.0.1:3000 node test/account-pages-check.mjs
// UNCLOSED_URL (a second instance started with WATCHFLOOR_DEMO_CLOSES=0) also checks the charts of an instance
// where no month is closed, by mouse and by touch. OUT (a folder) saves a screenshot of each page. Exits 1 when a
// check fails.
import { mkdir } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const unclosed = process.env.UNCLOSED_URL
const out = process.env.OUT
if (out) await mkdir(out, { recursive: true })

let failed = 0
function check(name, actual, expected = true) {
  const ok = typeof expected === 'function' ? Boolean(expected(actual)) : actual === expected
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${JSON.stringify(actual)}`}`)
}
const flat = text => String(text).replace(/\s+/g, ' ').trim()

const PAGES = {
  social: '/accounts/social-trading-usd-portfolio', isk: '/accounts/demo-broker-isk', kf: '/accounts/demo-broker-kf', depot: '/accounts/demo-broker-share-depot',
  crowd: '/accounts/demo-crowd-business-loans', p2p: '/accounts/demo-p2p-loan-book', oldP2p: '/accounts/old-p2p-loan-book',
  savings: '/accounts/demo-bank-savings', spending: '/accounts/demo-bank-spending', buffer: '/accounts/demo-bank-eur-buffer',
  closedBank: '/accounts/old-bank-savings', loan: '/accounts/demo-lender-student-loan',
  wallet: '/accounts/cold-wallet-btc', exchange: '/accounts/demo-exchange-spot-staking',
  rigs: '/accounts/mining-rigs-3', camera: '/accounts/camera-audio-kit', company: '/accounts/demo-konsult-ab',
}

/** Runs in the page: tables and lists that say nothing, and how the page fills its width. */
function emptiness() {
  const visible = (el) => { const box = el.getBoundingClientRect(); return box.width > 0 && box.height > 0 }
  const nothing = text => /^(?:[+−-]?0(?:\.0+)?(?: ?[A-Z]{3})?|—|-|)$/.test(text.trim())
  const zeroTables = [...document.querySelectorAll('main table')].filter(visible).filter((table) => {
    const cells = [...table.querySelectorAll('tbody td')].filter(visible)
    return cells.length > 0 && cells.every(cell => nothing(cell.textContent))
  }).map(table => table.getAttribute('aria-labelledby') ?? table.className)
  const emptyLists = [...document.querySelectorAll('main :is(tbody, ul, ol, dl)')].filter(visible).filter(list => !list.children.length)
    .map(list => list.className || list.tagName)
  // A heading with nothing under it but air.
  const bareSections = [...document.querySelectorAll('main section')].filter(visible)
    .filter(section => !section.querySelector('table, ul, ol, dl, svg, p, .plot')).map(section => section.querySelector('h2')?.textContent ?? section.className)
  return { zeroTables, emptyLists, bareSections, overflow: document.documentElement.scrollWidth - innerWidth }
}

async function run(label, context, touch) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  const open = async (name) => {
    errors.length = 0
    await page.goto(base + PAGES[name], { waitUntil: 'networkidle' })
    await page.waitForTimeout(300)
    if (out) await page.screenshot({ path: `${out}/${name}-${label}.png`, fullPage: true })
  }
  const count = selector => page.locator(selector).count()
  const text = async selector => flat(await page.locator(selector).first().innerText())
  /** Points at the latest month of a chart, as a mouse or as a finger, and returns the month's detail. */
  const latestMonth = async (plot) => {
    const box = await page.locator(`${plot} .hit`).last().boundingBox()
    await page.locator(plot).first().scrollIntoViewIfNeeded()
    const at = await page.locator(`${plot} .hit`).last().boundingBox() ?? box
    if (touch) await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2)
    else await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
    const tip = page.locator(`${plot} .tooltip`)
    await tip.waitFor()
    return { text: flat(await tip.innerText()), docked: await tip.evaluate(node => node.classList.contains('is-docked')) }
  }

  // Every kind: nothing empty, nothing sideways, no errors.
  for (const name of Object.keys(PAGES)) {
    await open(name)
    const facts = await page.evaluate(emptiness)
    check(`${label} ${name}: no table of zeros`, facts.zeroTables.join(), '')
    check(`${label} ${name}: no empty list`, facts.emptyLists.join(), '')
    check(`${label} ${name}: no heading without content`, facts.bareSections.join(), '')
    check(`${label} ${name}: no sideways scroll`, facts.overflow <= 0)
    check(`${label} ${name}: no errors`, errors.join(' | ').slice(0, 200), '')
  }

  // 1. A broker account followed by its total, with no holdings.
  await open('social')
  check(`${label} social: the chart's key names the one column drawn apart`, await text('.broker-history .series-key'), 'Month in progress')
  check(`${label} social: and one column is drawn apart`, await count('.broker-history .plot g[data-provisional]'), 1)
  check(`${label} social: with a dashed outline`, await page.locator('.broker-history .column-provisional').first().evaluate(node => getComputedStyle(node).strokeDasharray !== 'none'))
  const detail = await latestMonth('.broker-history .plot')
  check(`${label} social: the month's detail says it is in progress`, detail.text, value => value.includes('In progress') && !value.includes('Not closed'))
  check(`${label} social: the detail is ${touch ? 'docked' : 'floating'}`, detail.docked, touch)
  const amounts = (await page.locator('.broker-flows tbody td:last-child').allInnerTexts()).map(flat)
  check(`${label} social: money in and out lists six rows, one day's dividends as one`, [amounts.length, await text('.broker-flows tbody tr:first-child')], ([rows, first]) => rows === 6 && first.includes('2 payments'))
  check(`${label} social: none of them a zero`, amounts.filter(value => /^[+−-]?0$/.test(value)), list => list.length === 0)
  check(`${label} social: and says how many rows moved nothing`, await text('.flows-omitted'), '1 entry on record has no amount and is not listed.')
  check(`${label} social: the last twelve months add up`, await text('.broker-year .money-steps'), value => /^Value 12 months ago [\d ]+ Growth \+[\d ]+ Value now [\d ]+$/.test(value))

  // 2. A broker account whose holdings do not explain all of its value.
  await open('kf')
  check(`${label} kf: the remainder is named for what it holds`, await text('.broker-holdings .remainder-row th'), value => value.startsWith('Price change and cash'))
  check(`${label} kf: the old name is gone`, (await page.locator('main').innerText()).includes('Not broken down'), false)
  check(`${label} kf: it is a quieter row than the holdings`, await page.evaluate(() => {
    const weight = selector => Number(getComputedStyle(document.querySelector(selector)).fontWeight)
    return weight('.broker-holdings .remainder-row th') < weight('.broker-holdings tbody th')
  }))
  check(`${label} kf: the key lists it as an outline, then the months known by their total`, await text('.broker-history .series-key'),
    value => /Price change and cash Total only Month in progress$/.test(value))
  check(`${label} kf: outlined in the columns`, await count('.broker-history .column-hollow'), value => value >= 5)
  await open('isk')
  check(`${label} isk: holdings and cash explain the value, so there is no remainder`, await count('.remainder-row, .column-hollow, .swatch-hollow'), 0)
  check(`${label} isk: the side tile sums up the year`, await text('.broker-year .money-steps'), value => /Paid in \+[\d ]+ Growth [+−][\d ]+ Value now/.test(value))
  await open('depot')
  check(`${label} depot: an emptied account has no side tile and no holdings to ask for`, await count('.broker-activity, .broker-holdings, .change'), 0)
  check(`${label} depot: its history is on screen`, await count('.broker-history .plot path'), value => value > 3)
  if (!touch) check(`${label} depot: and takes the width`, await page.evaluate(() => {
    const tile = document.querySelector('.broker-history').getBoundingClientRect(), frame = document.querySelector('main').getBoundingClientRect()
    return Math.abs(tile.width - frame.width) < 2
  }))

  // 3. P2P: with and without a loan book.
  await open('crowd')
  check(`${label} crowd: no loan-book section`, await count('#balances-heading, #maturity-heading, #status-heading, #recovery-heading, .balances, .ladder, .status-list, .timeline'), 0)
  check(`${label} crowd: the figure is the value`, await text('.summary-value h2'), 'Value')
  check(`${label} crowd: with interest and the day of the latest value under it`, await text('.summary-notes'), value => /^Interest · 12 months \+[\d ]+ SEK Latest value 26 Nov 26$/.test(value))
  check(`${label} crowd: the value history leads`, await text('.summary-chart h2'), 'History')
  check(`${label} crowd: then interest and money in and out`, (await page.locator('.book-grid h2').allInnerTexts()).map(flat).join(), 'Interest received,Money in and out')
  check(`${label} crowd: two deposits`, await count('.book-flows tbody tr'), 2)
  await open('p2p')
  check(`${label} crowd: the old recovery row is no money in or out`, (await page.locator('.book-flows').innerText()).includes('Reallocation'), false)
  check(`${label} p2p: the loan book is whole`, (await page.locator('.book-grid h2').allInnerTexts()).map(flat).join(), 'Balances,Maturity,Status,Recovery,Value history,Money in and out')
  check(`${label} p2p: interest leads`, await text('.summary-chart h2'), 'Interest received')
  check(`${label} p2p: book value with what is liquid and overdue`, await text('.summary-value'), value => /^Book value [\d ]+SEK Liquid · cash only [\d ]+ SEK Overdue · excluded [\d ]+ SEK$/.test(value))
  check(`${label} p2p: the balances have a column per currency the book holds, then the total`, (await page.locator('.balances thead th').allInnerTexts()).map(flat).join(), 'Balance,SEK,EUR,NOK,Total · SEK')
  check(`${label} p2p: each row has a figure per currency`, await page.locator('.balances tbody tr').evaluateAll(rows => rows.every(row => row.querySelectorAll('td').length === 4)))
  check(`${label} p2p: the head gives the rate of each other currency`, await text('.balances-rates'), value => /^EUR\/SEK \d+\.\d{3} · NOK\/SEK \d\.\d{3}$/.test(value))
  check(`${label} p2p: the table fits its box`, await page.locator('.balances').evaluate(table => table.closest('.statement-scroll').scrollWidth - table.closest('.statement-scroll').clientWidth), value => value <= 0)
  await open('oldP2p')
  check(`${label} old p2p: a closed account is its history and nothing else`, [await count('.book-grid section'), await count('.summary-chart .plot')], ([sections, plots]) => sections === 0 && plots === 1)

  // 4. Bank accounts: the side column sums the account up.
  await open('savings')
  const facts = flat(await page.locator('.account-facts').innerText())
  check(`${label} savings: the summary has accrued interest, the year, the statements and the latest value`, facts,
    value => /^Accrued interest ?paid 31 Dec [\d ]+ 12 months ago [\d ]+ Change since [+−][\d ]+ Statements Jan 2022 – Oct 2026 Latest value 26 Nov 26$/.test(value))
  check(`${label} savings: money in and out for twelve months and their sum`, [await count('.moved-table tbody tr'), await text('.moved-table tfoot th')], ([rows, foot]) => rows === 12 && foot === '12 months')
  check(`${label} savings: one currency needs no table per currency`, await count('.pockets-table'), 0)
  const shape = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect()
    const chart = box('.account-history'), summary = box('.account-summary'), moved = box('.account-moved'), list = box('.account-movements')
    return { beside: summary.left >= chart.right, filled: (moved.bottom - summary.top) / chart.height, order: [chart.top, summary.top, list.top, moved.top] }
  })
  if (touch) check(`${label} savings: in one column the summary comes before the transactions, the months after`, shape.order, order => order.every((y, index) => !index || y > order[index - 1]))
  else check(`${label} savings: the side column stands beside the chart and is at least as tall`, shape, value => value.beside && value.filled >= 1)
  await open('buffer')
  check(`${label} buffer: several currencies are listed, with their total`, [await count('.pockets-table tbody tr'), await text('.pockets-table tfoot th')], ([rows, foot]) => rows === 3 && foot === 'Total')
  check(`${label} buffer: the key names the currencies and the month in progress`, await text('.account-history .series-key'), 'SEK EUR USD Month in progress')
  await open('spending')
  check(`${label} spending: a month the statements miss is said`, await text('.account-facts .fact-warning'), '1 month missing')
  await open('loan')
  check(`${label} loan: the year is what was paid down`, flat(await page.locator('.account-facts').innerText()), value => /^Owed 12 months ago [\d ]+ Paid down since [\d ]+ Latest value/.test(value))
  check(`${label} loan: month by month`, (await page.locator('.moved-table thead th').allInnerTexts()).map(flat).join(), 'Month,Borrowed,Paid,Net')
  await open('closedBank')
  check(`${label} closed bank: no side column and no call for a statement`, await count('.account-rail, .account-movements'), 0)

  // 5. Crypto and physical: nothing shown that is not known.
  await open('wallet')
  check(`${label} wallet: no cost is claimed where no purchase is on record`, flat(await page.locator('main').innerText()), value => !/Unrealised|Avg\. cost/.test(value))
  check(`${label} wallet: no heading for transfers that are not on record`, await count('#movements-heading'), 0)
  await open('exchange')
  check(`${label} exchange: purchases are on record, so cost and result are shown`, await text('.summary-notes'), value => /^Unrealised [+−][\d ]+ SEK$/.test(value))
  await open('camera')
  check(`${label} camera: no comps without listings`, await count('#comps'), 0)
  await open('rigs')
  check(`${label} rigs: comps where an item is valued by them`, await count('#comps tbody tr'), 3)
  await page.close()
}

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm' })
await run('1440-mouse', desktop, false)
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm' })
await run('390-touch', phone, true)

// An instance where no month is closed: every month is equally provisional, so only the one in progress is marked,
// in the columns, in the key and in each month's detail. No chart says "Not closed" of every month (D-0038).
if (unclosed) {
  for (const [label, context, touch] of [['1440-mouse', desktop, false], ['390-touch', phone, true]]) {
    const page = await context.newPage()
    const go = async (path, name) => {
      await page.goto(unclosed + path, { waitUntil: 'networkidle' })
      await page.waitForTimeout(300)
      if (out && name) await page.screenshot({ path: `${out}/unclosed-${name}-${label}.png`, fullPage: true })
    }
    /** The detail of a month of a chart, counted back from the latest one. */
    const detailOf = async (plot, back) => {
      const hits = page.locator(`${plot} .hit`)
      const hit = hits.nth(await hits.count() - 1 - back)
      await page.locator(plot).first().scrollIntoViewIfNeeded()
      const at = await hit.boundingBox()
      if (touch) await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height * .6)
      else await page.mouse.move(at.x + at.width / 2, at.y + at.height * .6)
      const tip = page.locator(`${plot} .tooltip`).first()
      await tip.waitFor()
      return flat(await tip.innerText())
    }
    const unsaid = value => !/Not closed|\bOpen\b/.test(value)
    for (const [name, path, tile, plot] of [
      ['social', PAGES.social, '.broker-history', '.broker-history .plot'], ['savings', PAGES.savings, '.account-history', '.account-history .plot'],
      ['crowd', PAGES.crowd, '.summary-chart', '.summary-chart .plot'], ['p2p', PAGES.p2p, '.summary-chart', '.summary-chart .plot'],
      ['brokerage class', '/assets/brokerage', '.class-history', '.class-plot'], ['p2p class', '/assets/p2p', '.class-history', '.class-plot'],
      ['cash class', '/assets/cash', '.class-history', '.class-plot'],
    ]) {
      await go(path, name.replace(' ', '-'))
      check(`unclosed ${label} ${name}: one column is drawn apart, not all of them`, await page.locator(`${tile} .plot g[data-provisional]`).count(), 1)
      check(`unclosed ${label} ${name}: and the key says which`, flat(await page.locator(`${tile} .state-key`).innerText()), 'Month in progress')
      check(`unclosed ${label} ${name}: a finished month's detail does not say "Not closed"`, await detailOf(plot, 3), unsaid)
      check(`unclosed ${label} ${name}: the latest month's detail says it is in progress`, await detailOf(plot, 0), value => value.includes('In progress') && unsaid(value))
      check(`unclosed ${label} ${name}: the page says "Not closed" nowhere`, (await page.locator('main').innerText()).includes('Not closed'), false)
    }
    await go(PAGES.rigs)
    check(`unclosed ${label} rigs: a finished month's detail does not say "Not closed"`, await detailOf('.plot', 3), unsaid)

    // The Overview: all classes, and one class split by account.
    for (const [name, path] of [['overview', '/?range=12&forecast=0'], ['drill-down', '/?class=p2p&range=12&forecast=0']]) {
      await go(path, name)
      check(`unclosed ${label} ${name}: a finished month's detail has no word for its state`, await detailOf('.wealth-plot', 3), unsaid)
      check(`unclosed ${label} ${name}: the latest month's detail says it is in progress`, await detailOf('.wealth-plot', 0), value => value.includes('In progress') && unsaid(value))
    }

    // Cash flow holds finished months only: none is drawn apart, and one quiet line says the figures are provisional.
    await go('/cashflow', 'cashflow')
    check(`unclosed ${label} cashflow: no column is drawn apart`, await page.locator('.flow-chart .provisional').count(), 0)
    check(`unclosed ${label} cashflow: the key has no entry for months that are not closed`, flat(await page.locator('.flow-chart-head .series-key').innerText()), value => !/closed/i.test(value))
    const notes = (await page.locator('.flow-report .provisional-note').allInnerTexts()).map(flat)
    check(`unclosed ${label} cashflow: one quiet line says the figures are provisional`, notes[0], 'The figures are provisional until their months are closed. Close a month')
    check(`unclosed ${label} cashflow: it is not set in bold`, await page.locator('.flow-report .provisional-note').first().locator('b').count(), 0)
    check(`unclosed ${label} cashflow: the count of unclosed months is gone`, notes.join(' '), value => !/None of these|not closed yet/.test(value))
    check(`unclosed ${label} cashflow: a month's detail does not say "Not closed"`, await detailOf('.flow-chart', 3), unsaid)
    check(`unclosed ${label} cashflow: no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), value => value <= 0)
    await page.close()
  }
}

await browser.close()
console.log(failed ? `${failed} check(s) failed` : 'All checks passed')
process.exit(failed ? 1 : 0)
