// Checks and captures the Overview drill-down, the account pages stacked by holding and the readable
// addresses, at 1440 and 390 px. Works on the synthetic demo seed only.
// Usage: start the demo (`pnpm demo`), then
//   BASE_URL=http://127.0.0.1:3000 node test/drilldown-captures.mjs
// OUT overrides the output folder (default test/screenshots/, gitignored). Exits 1 when a check fails.
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3000'
const out = process.env.OUT ?? fileURLToPath(new URL('./screenshots/', import.meta.url))
await mkdir(out, { recursive: true })

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const failures = []
const expect = (name, actual, wanted) => {
  const pass = typeof wanted === 'function' ? wanted(actual) : actual === wanted
  if (!pass) throw new Error(`${name}: got ${JSON.stringify(actual)}${typeof wanted === 'function' ? '' : ', wanted ' + JSON.stringify(wanted)}`)
}

for (const [width, height] of [[1440, 900], [390, 844]]) {
  const phone = width < 500
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', timezoneId: 'Europe/Stockholm',
    deviceScaleFactor: 1, hasTouch: phone, isMobile: phone })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  const shot = async (name, fullPage = phone) => {
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${out}drilldown-${name}-${width}.png`, fullPage })
  }
  const go = async (path) => { await page.goto(base + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(400) }
  const step = async (name, fn) => {
    try {
      const note = await fn()
      console.log('ok  ', name, width, note === undefined ? '' : JSON.stringify(note))
    } catch (error) {
      failures.push(`${name}-${width}`)
      console.log('FAIL', name, width, String(error).slice(0, 400))
    }
  }
  const query = () => new URL(page.url()).searchParams
  // The chart follows the address a moment after it changes, so let it settle before reading what is drawn.
  const shownClasses = async () => {
    await page.waitForTimeout(250)
    return page.locator('.wealth-plot .class-segment').evaluateAll(nodes => [...new Set(nodes.map(node => node.dataset.class))].sort())
  }
  const fits = async () => expect('no sideways scroll', await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), over => over <= 0)
  /** Centre of a class segment in a column about `at` of the way through the history. */
  const segment = async (key, at = .7) => {
    const boxes = await page.locator(`.wealth-plot .class-segment[data-class="${key}"]`).evaluateAll(nodes => nodes.map((node) => {
      const box = node.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, height: box.height }
    }))
    return boxes[Math.floor(boxes.length * at)]
  }

  await step('segment', async () => {
    await go('/')
    await fits()
    expect('all classes at first', (await shownClasses()).length, count => count > 3)
    const target = await segment('broker')
    if (phone) {
      // A tap shows the month; a second tap on the same class shows it alone.
      await page.touchscreen.tap(target.x, target.y)
      await page.waitForTimeout(200)
      expect('first tap keeps all classes', query().get('class'), null)
      expect('the tooltip says how', await page.locator('.wealth-plot .tooltip-hint').innerText(), 'Tap again to show only Brokerage')
      await shot('tap', false)
      await page.touchscreen.tap(target.x, target.y)
    } else {
      await page.mouse.move(target.x, target.y)
      await page.waitForTimeout(150)
      expect('aimed class', await page.locator('.wealth-plot').getAttribute('data-aim'), 'broker')
      expect('pointer cursor', await page.locator('.wealth-plot .hit').first().evaluate(node => getComputedStyle(node).cursor), 'pointer')
      expect('the tooltip says how', await page.locator('.wealth-plot .tooltip-hint').innerText(), 'Click to show only Brokerage')
      await shot('hover', false)
      await page.mouse.click(target.x, target.y)
    }
    await page.waitForFunction(() => new URL(location.href).searchParams.get('class') === 'brokerage')
    expect('only brokerage is drawn', await shownClasses(), list => list.join() === 'broker')
    expect('heading', (await page.locator('.isolated-head h2').innerText()).trim(), text => text.startsWith('Brokerage'))
    expect('link to the class page', await page.locator('.isolated-link').getAttribute('href'), '/assets/brokerage')
    expect('change table marks it', await page.locator('.change-table tr.is-focus th').innerText(), text => text.trim() === 'Brokerage')
    await fits()
    await page.mouse.move(2, 2)
    await shot('isolated')
    await page.goBack()
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('class'))
    expect('Back shows all classes', (await shownClasses()).length, count => count > 3)
  })

  await step('legends', async () => {
    await go('/')
    if (phone) {
      // On a touch screen the change table is read only (its rows are too close for a finger); the allocation picks.
      expect('no buttons in the change table', await page.locator('.change-table .class-pick').count(), 0)
    } else {
      await page.locator('.change-table .class-pick', { hasText: 'Crypto' }).click()
      await page.waitForFunction(() => new URL(location.href).searchParams.get('class') === 'crypto')
      expect('change-table row isolates', await shownClasses(), list => list.join() === 'crypto')
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !new URL(location.href).searchParams.has('class'))
    }
    const entry = page.locator('.allocation-legend .class-pick', { hasText: 'Cash' })
    await entry.click()
    await page.waitForFunction(() => new URL(location.href).searchParams.get('class') === 'cash')
    expect('allocation entry isolates', await shownClasses(), list => list.join() === 'cash')
    await entry.click()
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('class'))
    await page.locator('.allocation-legend .class-pick', { hasText: 'Physical' }).click()
    await page.locator('.back-all').click()
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('class'))
    expect('the button goes back', (await shownClasses()).length, count => count > 3)
  })

  if (!phone) {
    await step('keyboard', async () => {
      await go('/')
      await page.locator('.wealth-plot').focus()
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('ArrowUp')
      const aimed = await page.locator('.wealth-plot').getAttribute('data-aim')
      expect('arrow keys aim at a class', aimed, key => Boolean(key))
      await shot('keyboard', false)
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => new URL(location.href).searchParams.has('class'))
      expect('Enter isolates it', await shownClasses(), list => list.join() === aimed)
      // The first Escape closes the month detail, the second goes back to all classes.
      await page.keyboard.press('Escape')
      expect('still isolated', query().has('class'), true)
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !new URL(location.href).searchParams.has('class'))
      // The class names are buttons in tab order.
      await page.locator('.change-table .class-pick').first().focus()
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => new URL(location.href).searchParams.has('class'))
      return { aimed, picked: query().get('class') }
    })
  }

  await step('address', async () => {
    await go('/?class=physical&range=12&forecast=0')
    expect('a link opens isolated', await shownClasses(), list => list.join() === 'physical')
    await page.locator('.ranges button', { hasText: /^All$/ }).click()
    await page.waitForFunction(() => new URL(location.href).searchParams.get('range') === 'all')
    expect('the class survives a range change', query().get('class'), 'physical')
    await shot('isolated-all')
    await go('/?class=nonsense')
    expect('an unknown class shows everything', (await shownClasses()).length, count => count > 3)
  })

  // The class shown alone is stacked by its accounts; an account's segment, or its name under the chart, opens its page.
  await step('split', async () => {
    await go('/?class=brokerage')
    const drawn = async () => page.locator('.wealth-plot .class-segment[data-account]').evaluateAll(nodes => [...new Set(nodes.map(node => node.dataset.account))])
    /** On an account's page, once it is drawn: the address changes before the Overview gives way to it. */
    const opened = async (slug) => {
      await page.waitForURL('**/accounts/' + slug)
      await page.locator('main.detail').waitFor()
    }
    /** Back on the Overview with the class still shown alone, once its accounts are drawn again. */
    const returned = async (id) => {
      await page.goBack()
      await page.waitForFunction(wanted => new URL(location.href).searchParams.get('class') === wanted, id)
      await page.locator('.wealth-plot .class-segment[data-account]').first().waitFor({ state: 'attached' })
    }
    /** A month's column: how many segments it has, and where it ends above the baseline of the plot. */
    const column = async month => page.locator(`.wealth-plot .class-segment[data-month="${month}"]`).evaluateAll((nodes) => {
      const boxes = nodes.map(node => node.getBoundingClientRect())
      return { parts: nodes.length, height: Math.max(...boxes.map(box => box.bottom)) - Math.min(...boxes.map(box => box.top)) }
    })
    expect('stacked by account', await drawn(), list => ['ISK', 'KF', 'USD portfolio'].every(name => list.includes(name)))
    expect('still one class', await shownClasses(), list => list.join() === 'broker')
    const key = await page.locator('.account-key-item').evaluateAll(nodes => nodes.map(node => [node.querySelector('span').innerText.trim(), node.getAttribute('href')]))
    expect('the key links to the accounts', key.map(([, href]) => href).join(), '/accounts/demo-broker-isk,/accounts/demo-broker-kf,/accounts/social-trading-usd-portfolio')
    // Until the accounts arrive the class is one column a month, and a column keeps its height when it is split.
    await go('/?class=cash')
    await page.route('**/api/assets/*/history', async (route) => {
      await new Promise(resolve => setTimeout(resolve, 1500))
      await route.continue()
    })
    await page.locator('.allocation-legend .class-pick', { hasText: 'Brokerage' }).click()
    await page.waitForFunction(() => new URL(location.href).searchParams.get('class') === 'brokerage')
    await page.waitForTimeout(400)
    const single = await column('2026-10')
    expect('one column a month while the accounts load', single.parts, 1)
    await page.locator('.wealth-plot .class-segment[data-account]').first().waitFor({ state: 'attached' })
    await page.unroute('**/api/assets/*/history')
    await page.waitForTimeout(300)
    const stacked = await column('2026-10')
    expect('three accounts that month', stacked.parts, 3)
    expect('the column keeps its height', Math.abs(stacked.height - single.height), gap => gap < 1.5)
    await fits()
    await shot('split')
    const at = async (account, share = .7) => {
      const boxes = await page.locator(`.wealth-plot .class-segment[data-account="${account}"]`).evaluateAll(nodes => nodes.map((node) => {
        const box = node.getBoundingClientRect()
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }))
      return boxes[Math.floor(boxes.length * share)]
    }
    const target = await at('KF')
    if (phone) {
      await page.touchscreen.tap(target.x, target.y)
      await page.waitForTimeout(200)
      expect('first tap stays', new URL(page.url()).pathname, '/')
      expect('the tooltip says how', await page.locator('.wealth-plot .tooltip-hint').innerText(), 'Tap again to open KF')
    } else {
      await page.mouse.move(target.x, target.y)
      await page.waitForTimeout(150)
      expect('the tooltip says how', await page.locator('.wealth-plot .tooltip-hint').innerText(), 'Click to open KF')
    }
    // The month's accounts, largest first.
    const rows = await page.locator('.wealth-plot .tooltip dl').first().evaluate(list => [...list.querySelectorAll('dt')].map((term, index) => [term.innerText.trim(), Number(list.querySelectorAll('dd')[index].innerText.replace(/[^0-9]/g, ''))]))
    expect('accounts in the tooltip', rows.map(([name]) => name).join(), 'ISK,KF,USD portfolio')
    expect('largest first', rows.map(([, value]) => value), list => list.every((value, index) => !index || value <= list[index - 1]))
    await shot('split-tip', false)
    if (phone) await page.touchscreen.tap(target.x, target.y)
    else await page.mouse.click(target.x, target.y)
    await opened('demo-broker-kf')
    await returned('brokerage')
    expect('Back returns to the split', await drawn(), list => list.includes('KF'))
    // Accounts that held nothing in the months on screen are left out; the whole history brings back the closed ones.
    await page.locator('.ranges button', { hasText: /^All$/ }).click()
    await page.waitForFunction(() => new URL(location.href).searchParams.get('range') === 'all')
    expect('closed accounts in the whole history', await page.locator('.account-key-item').count(), 5)
    await fits()
    await shot('split-all')
    await page.locator('.account-key-item', { hasText: 'ISK' }).click()
    await opened('demo-broker-isk')
    await returned('brokerage')
    await page.locator('.back-all').click()
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('class'))
    expect('all classes again', (await shownClasses()).length, count => count > 3)
    expect('no account segments', (await drawn()).length, 0)
    // Companies: the two companies.
    await go('/?class=companies')
    expect('companies split', await drawn(), list => list.join() === 'Exempel Holding AB,Demo Konsult AB')
    await fits()
    await shot('split-companies')
    if (!phone) {
      // Up and down walk the accounts of the month; Enter opens the one aimed at. Escape still goes back.
      await page.locator('.wealth-plot').focus()
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowUp')
      expect('arrow keys aim at an account', await page.locator('.wealth-plot .tooltip-hint').innerText(), 'Click to open Exempel Holding AB')
      await page.keyboard.press('Enter')
      await opened('exempel-holding-ab')
      await returned('companies')
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !new URL(location.href).searchParams.has('class'))
    }
    return key.map(([name]) => name)
  })

  for (const [name, path, check] of [
    ['account-isk', '/accounts/demo-broker-isk', async () => {
      expect('split by holding', await page.locator('.holding-chart-head .series-key span').count(), count => count >= 6)
      const key = await page.locator('.holding-chart-head .series-key span').evaluateAll(nodes => nodes.map(node => [node.innerText.trim(), getComputedStyle(node.querySelector('.swatch')).backgroundColor]))
      const table = await page.locator('.broker-holdings tbody th').evaluateAll(nodes => nodes.map(node => [node.childNodes[1]?.textContent?.trim() ?? node.innerText.trim(), node.querySelector('.swatch') ? getComputedStyle(node.querySelector('.swatch')).backgroundColor : null]))
      for (const [label, color] of key) {
        const row = table.find(([holding]) => holding === label)
        if (row) expect('table colour of ' + label, row[1], color)
      }
      return key.map(([label]) => label)
    }],
    ['account-isk-all', '/accounts/demo-broker-isk', async () => {
      await page.locator('.ranges button', { hasText: /^All$/ }).click()
      await page.waitForTimeout(200)
      expect('months without holdings are named', await page.locator('.holding-chart-head .series-key').innerText(), text => text.includes('Total only'))
      // The ISK's cash balance is on record: the rest of its value is cash, and nothing is left to explain.
      const rows = await page.locator('.broker-holdings tbody tr.is-rest th').evaluateAll(nodes => nodes.map(node => node.innerText.trim()))
      expect('cash from a balance on record', rows.join(), 'Cash')
      expect('no note', await page.locator('.holdings-note').count(), 0)
      expect('prices of the day', await page.locator('.broker-holdings .statement-head .label').innerText(), text => /^At prices from Nov 2026/i.test(text))
    }],
    ['account-kf', '/accounts/demo-broker-kf', async () => {
      // Holdings rebuilt from trades, no cash balance: the rest of the value is never called cash, and the prices are dated.
      const rows = await page.locator('.broker-holdings tbody th').evaluateAll(nodes => nodes.map(node => node.innerText.trim()))
      expect('only holdings in the body', rows.length, 2)
      expect('no cash row', rows.some(row => row === 'Cash'), false)
      // The rest of the value is a step under the holdings, named for what it holds (D-0036).
      const remainder = page.locator('.broker-holdings tfoot .remainder-row')
      expect('the rest is named, and not cash', (await remainder.locator('th').innerText()).replace(/\s+/g, ' ').trim(), text => text.startsWith('Price change and cash'))
      expect('as a signed step', (await remainder.locator('td').nth(2).innerText()).trim(), text => /^\+[\d\s]+$/.test(text))
      expect('explained on the row', await remainder.getAttribute('title'), text => text.includes('beyond the holdings'))
      expect('above the total', await page.locator('.broker-holdings tfoot tr').last().locator('th').innerText(), 'Total')
      expect('the prices are dated', await page.locator('.broker-holdings .statement-head .label').innerText(), text => /^At last trade prices, Aug.Oct 2026/i.test(text))
      expect('the chart names it too', await page.locator('.holding-chart-head .series-key').innerText(), text => text.includes('Price change and cash') && text.includes('Total only') && !text.includes('Cash'))
      expect('as an outline, in the key and in the columns', [await page.locator('.holding-chart-head .swatch-hollow').count(), await page.locator('.detail-plot .column-hollow').count()], ([key, columns]) => key === 1 && columns >= 5)
      if (!phone) expect('a stale price carries its day', await page.locator('.position-priced').allInnerTexts(), list => list.join() === '14 Aug,9 Oct')
    }],
    ['account-total-only', '/accounts/social-trading-usd-portfolio', async () => {
      expect('empty state', await page.locator('.holdings-empty-title').innerText(), 'No holdings recorded')
      expect('one series', await page.locator('.holding-chart-head h3').innerText(), 'History')
      expect('no holdings in the key', await page.locator('.holding-chart-head .series-key span:not(.state-key)').count(), 0)
    }],
    ['account-exchange', '/accounts/demo-exchange-spot-staking', async () => page.locator('.summary-chart .series-key').innerText()],
    ['account-wallet', '/accounts/cold-wallet-btc', async () => page.locator('.summary-chart .series-key').innerText()],
    ['class-brokerage', '/assets/brokerage', async () => {
      expect('breadcrumb', await page.locator('.breadcrumb a').evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))), list => list.join() === '/accounts')
      expect('account links', await page.locator('.class-row[href]').evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))), list => list.length > 1 && list.every(href => /^\/accounts\/[a-z0-9-]+$/.test(href)))
    }],
    ['class-crypto', '/assets/crypto', async () => {}],
  ]) {
    await step(name, async () => {
      await go(path)
      const note = await check()
      await fits()
      await shot(name, true)
      return note
    })
  }

  await step('old-addresses', async () => {
    const seen = {}
    for (const [old, now] of [['/accounts/acc_isk', '/accounts/demo-broker-isk'], ['/accounts/brokerage', '/assets/brokerage'],
      ['/accounts/bank', '/assets/cash'], ['/assets', '/accounts']]) {
      const response = await page.request.get(base + old, { maxRedirects: 0 })
      expect(old + ' status', response.status(), 301)
      expect(old + ' target', new URL(response.headers().location, base).pathname, now)
      await go(old)
      expect(old + ' lands on', new URL(page.url()).pathname, now)
      seen[old] = now
    }
    await go('/accounts/demo-broker-isk')
    expect('breadcrumb to the class', await page.locator('.breadcrumb a').evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))), list => list.join() === '/accounts,/assets/brokerage')
    expect('entry link names the slug', await page.locator('.detail-actions a').first().getAttribute('href'), '/entry/value?account=demo-broker-isk')
    return seen
  })

  await step('no-errors', async () => expect('console errors', errors, list => list.length === 0))
  await context.close()
}
await browser.close()
if (failures.length) { console.error('Failed:', failures.join(', ')); process.exit(1) }
