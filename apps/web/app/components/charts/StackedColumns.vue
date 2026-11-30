<script setup lang="ts">
import type { AssetClass, AssetClassInfo, ClassHistory, Milestone, MonthState, SpendingTag, WealthMonth } from '#shared/types/dashboard'

/**
 * Net worth over time as columns stacked by asset class, on a labelled value grid. Optional layers: the
 * forecast after a "Today" line with its downside-to-upside band, milestone flags, the cost of a spending
 * tag as hatched caps, and a strip under the baseline for closed months. Debt is deducted at the base so
 * the silhouette is net worth.
 *
 * The columns always fill the width: a short range gets wide columns, and a range too long for one column
 * per month is drawn from quarter-, half-year- or year-ends instead.
 *
 * Drill-down: a class segment can be picked (click; or arrow up and down to a class, then Enter), which emits
 * `pick`. With `only` set the chart shows that class alone, at its own value and on its own scale; the layers
 * that describe net worth (the forecast band, the cost of a tag) are left out. Picking it again asks to go back.
 *
 * With `accounts` as well, each column of that class is stacked by the accounts in it, at the same height. The
 * detail lists the month's accounts, largest first, and picking an account's segment emits `open` with the
 * address of its page. The forecast stays one segment: it is planned per class, not per account.
 */
const props = withDefaults(defineProps<{
  history: WealthMonth[]
  /** Projected months; empty hides the forecast. */
  forecast?: WealthMonth[]
  /** Net worth per forecast month in the upside and downside scenarios. */
  upside?: number[]
  downside?: number[]
  classes: AssetClassInfo[]
  milestones: Milestone[]
  tag?: SpendingTag | null
  /** Show this class alone. */
  only?: AssetClass | null
  /** The months of the class shown alone, split by account. Used when it is the split of `only`. */
  accounts?: ClassHistory | null
  stateTrack?: boolean
  label: string
}>(), { forecast: () => [], upside: () => [], downside: () => [], tag: null, only: null, accounts: null, stateTrack: true })
const emit = defineEmits<{ pick: [key: AssetClass]; open: [href: string] }>()

interface Column {
  key: string
  year: number
  month: number
  state: MonthState
  net: number
  debt: number
  assets: Record<AssetClass, number>
  gap?: WealthMonth['gap']
  projected: boolean
  /** Months after the last actual month. */
  step: number
}
/** The word for a month's detail. A month that is not closed takes its word from `monthMarks` (`statusOf`). */
const STATUS: Record<MonthState, string> = {
  open: '', closed: 'Closed', backfill: 'Backfilled', unknown: 'Partial', incomplete: 'Incomplete', plan: 'Forecast',
}
const STRIDE_NAME: Record<number, string> = { 3: 'Quarter-end values', 6: 'Half-year values', 12: 'Year-end values' }
const toColumn = (d: WealthMonth, projected: boolean, step: number): Column => ({
  key: monthKey(d), year: d.year, month: d.month, state: d.state, net: Number(d.net), debt: Number(d.debt),
  assets: Object.fromEntries(Object.entries(d.assets).map(([key, value]) => [key, Number(value)])) as Column['assets'],
  gap: d.gap, projected, step,
})

const { host, width, height, ready, viewBox, selected, anchor, select, hit, dismiss, fromTouch, listeners } = usePlot({
  count: () => series.value.length,
  center: index => layout.value.x(index),
  start: () => past.value - 1,
  // A finger walking the months reads them; it aims at no class until it taps one.
  scrubbed: () => {
    onFlag.value = false
    touched.value = true
    aimed.value = null
  },
})
const compactPlot = computed(() => width.value < 520)

/** Months per column: the smallest step that leaves each column a readable width. */
const stride = computed(() => {
  const room = Math.max(1, width.value - 50), slot = compactPlot.value ? 6.5 : 10
  const months = props.history.length + props.forecast.length
  return [1, 3, 6, 12].find(step => months / step * slot <= room) ?? 12
})
const series = computed(() => {
  const step = stride.value
  // The latest actual month and the last projected one are always drawn, whatever the step.
  const keep = (d: WealthMonth, index: number, all: WealthMonth[]) => step === 1 || index === all.length - 1 || d.month % step === 0
  return [
    ...props.history.filter(keep).map(d => toColumn(d, false, 0)),
    ...props.forecast.flatMap((d, index, all) => keep(d, index, all) ? [toColumn(d, true, index + 1)] : []),
  ]
})
const past = computed(() => series.value.filter(d => !d.projected).length)
const current = computed(() => series.value[past.value - 1])
const projected = computed(() => series.value.slice(past.value))
/**
 * A month that is not closed says so only next to closed months on screen; the month in progress says that
 * (D-0038). Where nothing is closed, a finished month carries no word.
 */
const monthWords = computed(() => monthMarks(series.value.slice(0, past.value), d => Math.abs(d.net) + d.debt))
const statusOf = (d: Column) => d.state === 'open' ? monthWords.value.status(d) : STATUS[d.state]
/** Index of the column that covers a month: the first one ending in or after it. */
const columnOf = (month: string) => series.value.findIndex(d => d.key >= month)
/** The month before a column's period starts, so `after < month <= key` picks what the column covers. */
const after = (index: number) => series.value[index - 1]?.key ?? ''

/** What a column stands for: net worth, or the value of the one class shown. */
const worth = (d: Column) => props.only ? d.assets[props.only] : d.net
// The cost of a tag is drawn on top of net worth; it has no place on a single class.
const tagEntries = computed(() => (props.only ? [] : props.tag?.entries ?? []).map(entry => ({ ...entry, cost: Number(entry.amount) })))
const tagStart = computed(() => tagEntries.value.length ? columnOf(tagEntries.value[0]!.month) : -1)
const tagTotal = computed(() => tagEntries.value.reduce((sum, entry) => sum + entry.cost, 0))
const costTo = (month: string) => tagEntries.value.reduce((sum, entry) => month >= entry.month ? sum + entry.cost : sum, 0)
const flags = computed(() => {
  const byColumn = new Map<number, Milestone[]>()
  for (const event of props.milestones) {
    const index = columnOf(event.month)
    // A flag before the first column belongs to none of them.
    if (index > 0 || (index === 0 && event.month === series.value[0]!.key)) byColumn.set(index, [...(byColumn.get(index) ?? []), event])
  }
  return byColumn
})

/** The class shown alone, split by account: its series and each month's value per series. */
const split = computed(() => {
  const data = props.only && props.accounts?.asset === props.only ? props.accounts : null
  return data && { series: data.series, months: new Map(data.history.map(month => [monthKey(month), month.values.map(Number)])) }
})
/** A segment is keyed by its class, or by the place of its account among the series. */
const ACCOUNT = 'account-'
const seriesOf = (key: string | null) => key?.startsWith(ACCOUNT) ? split.value?.series[Number(key.slice(ACCOUNT.length))] : undefined
/** What a click or Enter on a segment does: open the account's page, or show the class alone (or all again). */
function choose(key: string) {
  const href = seriesOf(key)?.href
  if (href) emit('open', href)
  else if (!split.value) emit('pick', key as AssetClass)
}
/** A segment that leads somewhere. Split by account, only the accounts do: not the forecast, nor a part without a page. */
const aimable = (key: string | null) => key && (split.value ? seriesOf(key)?.href : true) ? key : null

const onFlag = ref(false)
/** The segment under the pointer, or reached with the arrow keys: the one a click or Enter picks. */
const aimed = ref<string | null>(null)
const touched = ref(false)
watch([() => props.only, split], () => { aimed.value = null })
const hatch = 'tag-hatch'
const shade = (key: AssetClass, dimmed: boolean) => dimmed ? `color-mix(in srgb, var(--${key}) 54%, #171717)` : `var(--${key})`

const layout = computed(() => {
  const small = compactPlot.value
  const peak = Math.max(1, ...series.value.map(d => worth(d) + costTo(d.key)), ...(props.only ? [] : projected.value.map(d => props.upside[d.step - 1] ?? 0)))
  // A little headroom, so the tallest column and its flag never touch the top line.
  const scale = niceScale(peak * 1.04, small || height.value < 300 ? 4 : 5)
  const labels = scale.marks.map(mark => compact(mark))
  const left = Math.max(...labels.map(text => text.length)) * 7.3 + (small ? 8 : 12)
  const right = width.value - 5
  const top = small ? 26 : 36, bottom = height.value - 27
  const count = Math.max(1, series.value.length)
  const y = (value: number) => bottom - value * (bottom - top) / scale.ceiling
  const slot = (right - left) / count
  const barWidth = Math.max(1, Math.min(64, slot * (slot < 9 ? .8 : .74)))
  const x = (index: number) => left + (index + .5) * slot
  const todayX = Math.round(left + past.value * slot) + .5
  return { small, left, right, top, bottom, y, slot, barWidth, x, todayX, gap: barWidth < 7 ? 1 : 2,
    guides: scale.marks.map((mark, index) => ({ mark, y: crisp(y(mark)), label: labels[index]! })) }
})

const columns = computed(() => {
  const { x, y, barWidth, gap } = layout.value
  return series.value.map((d, index) => {
    const left = x(index) - barWidth / 2
    const tagCost = costTo(d.key)
    const total = worth(d)
    // Deduct debt from the first classes so the column height equals net worth. One class alone is shown whole.
    let debt = props.only ? 0 : d.debt
    // The class shown alone is stacked by its accounts where their values are known: not in the forecast.
    const byAccount = d.projected ? undefined : split.value?.months.get(d.key)
    const parts: (readonly [key: string, value: number, fill: string])[] = total <= 0 ? [] : byAccount
      ? byAccount.map((value, index) => [ACCOUNT + index, value, split.value!.series[index]!.color] as const).filter(([, value]) => value > 0)
      : props.classes.filter(({ key }) => !props.only || key === props.only).map(({ key }) => {
          const offset = Math.min(debt, d.assets[key])
          debt -= offset
          return [key, d.assets[key] - offset, shade(key, d.projected)] as const
        }).filter(([, value]) => value > 0)
    // The parts share the column's height in proportion: it stays the height of `total` whatever they add up to.
    const sum = parts.reduce((all, [, value]) => all + value, 0)
    const available = Math.max(0, y(0) - y(total) - gap * (parts.length - 1 + Number(tagCost > 0)))
    let bottom = y(0)
    const segments = parts.map(([key, value, fill], position) => {
      const segmentHeight = Math.max(0, available * value / sum)
      const top = bottom - segmentHeight
      bottom = top - gap
      return { key, x: left, y: top, height: segmentHeight, rounded: position === parts.length - 1, fill }
    })
    const cap = tagCost > 0 ? { path: topBar(left + .5, y(d.net + tagCost), Math.max(1, barWidth - 1), y(d.net) - y(d.net + tagCost)), cost: tagCost } : null
    const gapY = d.gap && (!props.only || d.gap.asset === props.only) ? y(total) + (tagCost ? 2 : 0) - 3 : null
    return { d, left, segments, cap, gapY }
  })
})

const scenario = computed(() => {
  const { x, y, todayX } = layout.value
  const start = [todayX, y(current.value?.net ?? 0)] as const
  const edge = (cases: number[]) => [start, ...projected.value.map((d, index) => [x(past.value + index), y(cases[d.step - 1] ?? 0)] as const)]
  const hi = edge(props.upside), lo = edge(props.downside)
  const last = projected.value.at(-1)
  const ends = last ? [y(props.upside[last.step - 1] ?? 0), y(props.downside[last.step - 1] ?? 0)] as const : null
  return {
    band: points(hi.concat(lo.slice().reverse())), edges: [points(hi), points(lo)],
    // The two edges are named where they end, when the zone is wide enough for the words and the band has opened up.
    names: ends && layout.value.right - todayX > 150 && ends[1] - ends[0] > 12 ? [
      { text: 'Upside', y: ends[0] - 6 },
      { text: 'Downside', y: ends[1] + 14 },
    ] : [],
  }
})

const markers = computed(() => {
  const { x, y } = layout.value
  // Boxes already holding text: the names of the forecast edges, then each flag name as it is placed.
  const taken = scenario.value.names.map(name => ({ left: layout.value.right - 76, right: layout.value.right, y: name.y + 19 }))
  const place = (cx: number, top: number, name: string) => {
    const textWidth = name.length * 7.4 + 9
    const labelLeft = Math.min(width.value - textWidth - 2, Math.max(layout.value.left, cx - textWidth / 2))
    const box = { left: labelLeft - 4, right: labelLeft + textWidth + 4, y: top }
    if (taken.some(other => box.left < other.right && other.left < box.right && Math.abs(other.y - box.y) < 20)) return null
    taken.push(box)
    return { name, textWidth, labelLeft }
  }
  const drawn = [...new Set([...flags.value.keys(), ...(tagStart.value >= 0 ? [tagStart.value] : [])])].map((index) => {
    const d = series.value[index]!
    const starts = index === tagStart.value
    const events = flags.value.get(index) ?? []
    const cx = x(index), top = y(worth(d) + costTo(d.key)) - 10
    const reach = starts ? 12 : 8, notch = starts ? 9 : 6
    return {
      index, x: cx, y: top, starts,
      path: ['M', cx, top + 2, 'V', top - 9, 'H', cx + reach, 'L', cx + notch, top - 5, 'L', cx + reach, top - 1, 'H', cx, 'Z'].join(' '),
      fill: events.every(event => event.planned) && events.length && !starts ? '#151515' : starts ? '#f3f3f3' : '#acacac',
      stroke: starts ? '#f3f3f3' : '#acacac',
      text: starts ? props.tag!.label : events.map(event => event.label).join(' · '),
      label: null as ReturnType<typeof place>,
    }
  })
  // Names: the selected tag first, then the flags nearest to today, as long as they do not collide.
  const tagged = drawn.find(marker => marker.starts)
  if (tagged && width.value >= 600) tagged.label = place(tagged.x, tagged.y, tagged.text)
  if (width.value >= 900) {
    const nearest = drawn.filter(marker => !marker.starts).sort((a, b) => Math.abs(a.index - past.value) - Math.abs(b.index - past.value))
    for (const marker of nearest.slice(0, 4)) marker.label = place(marker.x, marker.y, marker.text)
  }
  return drawn
})

const axis = computed(() => {
  const { x, left, right, slot, small } = layout.value
  const cols = series.value, step = stride.value
  const room = small ? 42 : 58
  const labels: { x: number; text: string; anchor: 'middle' | 'start' }[] = []
  const ticks: number[] = []
  // Months between labels: the densest calendar rhythm that leaves each label its room.
  const every = [1, 3, 6, 12, 24, 60, 120].find(months => months >= step && months / step * slot >= room) ?? 120
  if (step === 1 && every < 12) {
    cols.forEach((d, index) => {
      if ((d.month - 1) % every) return
      labels.push({ x: Math.min(right - 16, Math.max(left + 14, x(index))), anchor: 'middle',
        text: monthShort(d) + (d.month === 1 || !labels.length ? ' ’' + String(d.year).slice(2) : '') })
    })
  } else if (step === 12) {
    // One column per year: the year sits under its column.
    let previous = -Infinity
    cols.forEach((d, index) => {
      if (d.year % (every / 12) || x(index) - previous < room * .7) return
      previous = x(index)
      labels.push({ x: x(index), anchor: 'middle', text: String(d.year) })
    })
  } else {
    // Years start at a tick between December and January; the label follows the tick.
    let previous = -Infinity
    cols.forEach((d, index) => {
      if (!index || d.year === cols[index - 1]!.year) return
      const edge = left + index * slot
      ticks.push(crisp(edge))
      if (d.year % (every / 12) || edge - previous < room || edge + 34 > right) return
      previous = edge
      labels.push({ x: edge + 5, anchor: 'start', text: String(d.year) })
    })
    const first = labels[0]?.x ?? right
    if (cols.length && first - left > room + 6) labels.unshift({ x: left + 3, anchor: 'start', text: String(cols[0]!.year) })
  }
  return { labels, ticks }
})

/** Closed months as one strip under the baseline; months still open, or without evidence, leave it empty. */
const track = computed(() => {
  const { left, slot, bottom } = layout.value
  const runs: { key: string; state: MonthState; x: number; width: number; y: number }[] = []
  series.value.forEach((d, index) => {
    if (d.projected || d.state === 'unknown' || d.state === 'open') return
    const start = left + index * slot, last = runs.at(-1)
    if (last && last.state === d.state && Math.abs(last.x + last.width - start) < .01) last.width += slot
    else runs.push({ key: d.key, state: d.state, x: start, width: slot, y: bottom + 3 })
  })
  return runs.map(run => ({ ...run, x: run.x + .5, width: Math.max(1, run.width - 1) }))
})

const tip = computed(() => {
  const index = selected.value
  const d = index === null ? undefined : series.value[index]
  if (!d || index === null) return null
  const tag = props.tag
  const tagRows: (readonly [string, string])[] = []
  if (tag && tagStart.value >= 0 && index >= tagStart.value) {
    const cost = costTo(d.key)
    tagRows.push(['Cost to date', money(cost)], ['Without spend', money(d.net + cost)], ['Tag total', money(tagTotal.value)])
    for (const purchase of tagEntries.value.filter(entry => entry.month > after(index) && entry.month <= d.key)) tagRows.push([purchase.label, money(purchase.cost)])
    if (index === tagStart.value && current.value && tagEntries.value.at(-1)!.month > current.value.key) {
      tagRows.push(['Includes planned', money(tagTotal.value - costTo(current.value.key))])
    }
  }
  const only = props.only
  const gross = props.classes.reduce((total, asset) => total + d.assets[asset.key], 0)
  // The class shown alone, split by account: the month's accounts, largest first, each keyed with its colour.
  const held = d.projected ? undefined : split.value?.months.get(d.key)
  const accounts: (readonly [string, string, string?])[] = onFlag.value || !held ? [] : held
    .map((value, index) => ({ value, series: split.value!.series[index]! })).filter(row => row.value > 0)
    .sort((a, b) => b.value - a.value).map(row => [row.series.label, fmt(row.value), row.series.color] as const)
  // Rows read like the column: the top segment first, each keyed with its colour. Classes that hold nothing stay out.
  const values: (readonly [string, string, string?])[] = onFlag.value ? [] : only
    ? (d.assets[only] && gross > 0 ? [['Share of assets', percent(d.assets[only] / gross, 1)] as const] : [])
    : [
        ...props.classes.slice().reverse().flatMap((asset) => {
          const unknown = d.gap?.asset === asset.key && !d.assets[asset.key]
          return unknown || d.assets[asset.key] ? [[asset.label, unknown ? 'Unknown' : fmt(d.assets[asset.key]), shade(asset.key, d.projected)] as const] : []
        }),
        ...(d.debt ? [['Liabilities', fmt(-d.debt), 'outline'] as const] : []),
      ]
  const range: (readonly [string, string])[] = d.projected && !only
    ? [['Upside', money(props.upside[d.step - 1] ?? 0)], ['Downside', money(props.downside[d.step - 1] ?? 0)]]
    : []
  const notes = (flags.value.get(index) ?? []).filter(event => event.label !== tag?.label && !(tag && event.tagId === tag.id) && index !== tagStart.value)
  const aim = onFlag.value ? undefined : props.classes.find(asset => asset.key === aimed.value)
  const account = onFlag.value ? undefined : seriesOf(aimed.value)
  const again = touched.value ? 'Tap again' : 'Click'
  return {
    title: monthName(d, true), status: statusOf(d), value: money(worth(d)),
    tagName: tagRows.length ? tag!.label : '', tagRows, accounts, values, range, note: notes.map(event => event.label).join(' · '),
    gap: d.gap && (!only || d.gap.asset === only) ? d.gap.source + ' · ' + d.gap.reason : '',
    aim: account?.label ?? (only ? undefined : aim?.label),
    hint: account ? `${again} to open ${account.label}` : !aim ? '' : only ? `${again} to show all classes` : `${again} to show only ${aim.name}`,
  }
})

/** The segment of a column under the pointer, when it is one that leads somewhere. */
function segmentUnder(index: number, event: MouseEvent) {
  const box = host.value?.getBoundingClientRect()
  return box ? aimable(segmentAt(columns.value[index]?.segments ?? [], event.clientY - box.top)) : null
}
function inspect(index: number, flag: boolean) {
  const handlers = hit(index, flag)
  return {
    pointermove: (event: PointerEvent) => {
      onFlag.value = flag
      if (event.pointerType === 'touch') return
      touched.value = false
      aimed.value = flag ? null : segmentUnder(index, event)
      handlers.pointermove(event)
    },
    click: (event: MouseEvent) => {
      onFlag.value = flag
      const key = flag ? null : segmentUnder(index, event)
      // A mouse click picks the class at once. A tap first shows the month; a second tap on the class picks it.
      touched.value = fromTouch(event)
      const pick = key && (!touched.value || (selected.value === index && aimed.value === key))
      aimed.value = key
      handlers.click(event)
      if (pick) choose(key)
    },
  }
}
/** Arrow up and down walk the classes of the selected month (bottom of the stack first); Enter picks. */
function onKeydown(event: KeyboardEvent) {
  onFlag.value = false
  if (event.key === 'Escape') {
    // The first Escape closes the detail; only the next one is left for the page (back to all classes).
    if (selected.value !== null) event.stopPropagation()
    aimed.value = null
    return dismiss()
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    touched.value = false
    if (selected.value === null) select(past.value - 1)
    const keys = (columns.value[selected.value ?? 0]?.segments ?? []).flatMap(segment => aimable(segment.key) ?? [])
    const at = aimed.value ? keys.indexOf(aimed.value) : -1
    aimed.value = keys.length ? keys[Math.max(0, Math.min(keys.length - 1, at < 0 ? (event.key === 'ArrowUp' ? 0 : keys.length - 1) : at + (event.key === 'ArrowUp' ? 1 : -1)))]! : null
    return
  }
  if ((event.key === 'Enter' || event.key === ' ') && aimed.value && selected.value !== null) {
    event.preventDefault()
    return choose(aimed.value)
  }
  listeners.keydown(event)
  // A class stays aimed at only while the month it was found in still shows it.
  if (aimed.value && selected.value !== null && !columns.value[selected.value]?.segments.some(segment => segment.key === aimed.value)) aimed.value = null
}
function onLeave(event: PointerEvent) {
  if (event.pointerType !== 'touch') aimed.value = null
  listeners.pointerleave(event)
}
function onBlur() {
  aimed.value = null
  listeners.blur()
}
const tagFlag = computed(() => markers.value.find(marker => marker.starts))
/** The other segments step back while one is aimed at: the other classes, or the other accounts of the class. */
const faded = (key: string) => Boolean(aimed.value && (!props.only || split.value) && aimed.value !== key)
/** A segment is marked with the class it belongs to and, when it is an account's, with the account. */
const marks = (key: string) => ({ 'data-class': props.only ?? key, 'data-account': seriesOf(key)?.label })
</script>

<template>
  <div ref="host" class="plot wealth-plot" role="group" tabindex="0" :aria-label="label" :data-aim="aimed ?? undefined"
    @keydown="onKeydown" @pointerdown="listeners.pointerdown" @pointermove="listeners.pointermove" @pointerup="listeners.pointerup"
    @pointercancel="listeners.pointercancel" @pointerleave="onLeave" @blur="onBlur">
    <svg aria-hidden="true" :viewBox="viewBox">
      <template v-if="ready">
        <defs>
          <pattern :id="hatch" patternUnits="userSpaceOnUse" width="5" height="5">
            <rect width="5" height="5" fill="#191919" />
            <path d="M-1 1L1 -1 M0 5L5 0 M4 6L6 4" stroke="#d5d5d5" stroke-width="1" />
          </pattern>
        </defs>
        <rect v-if="projected.length" class="forecast-field" :x="layout.todayX" :y="layout.top - 8"
          :width="Math.max(0, layout.right - layout.todayX)" :height="layout.bottom - layout.top + 8" />
        <rect class="cursor" :width="layout.slot" :y="layout.top - 8" :height="layout.bottom - layout.top + 8"
          :x="selected === null ? 0 : layout.x(selected) - layout.slot / 2" :visibility="selected === null ? 'hidden' : 'visible'" />
        <template v-for="guide in layout.guides" :key="guide.mark">
          <line :x1="layout.left" :y1="guide.y" :x2="layout.right" :y2="guide.y" :class="guide.mark ? 'grid-line' : 'zero-line'" stroke-width="1" />
          <text class="axis-label" :x="layout.left - 7" :y="guide.y + 4" text-anchor="end">{{ guide.label }}</text>
        </template>
        <polygon v-if="projected.length && !only" class="scenario-band" :points="scenario.band" />

        <g v-for="column in columns" :key="column.d.key">
          <template v-for="segment in column.segments" :key="segment.key">
            <path v-if="segment.rounded" class="class-segment" :class="{ faded: faded(segment.key) }" :d="topBar(segment.x, segment.y, layout.barWidth, segment.height)"
              :fill="segment.fill" v-bind="marks(segment.key)" :data-month="column.d.key" />
            <rect v-else class="class-segment" :class="{ faded: faded(segment.key) }" :x="segment.x" :y="segment.y" :width="layout.barWidth" :height="segment.height"
              :fill="segment.fill" v-bind="marks(segment.key)" :data-month="column.d.key" />
          </template>
          <rect v-if="column.gapY !== null" :x="column.left" :y="column.gapY" :width="layout.barWidth" height="3" :fill="`url(#${hatch})`" />
          <path v-if="column.cap" class="tag-cap" :d="column.cap.path" :data-month="column.d.key" :data-cost="column.cap.cost" />
        </g>

        <template v-if="projected.length">
          <template v-if="!only">
            <polyline v-for="edge in scenario.edges" :key="edge" class="scenario-edge" :points="edge" />
            <text v-for="name in scenario.names" :key="name.text" class="axis-label" :x="layout.right - 5" :y="name.y" text-anchor="end">{{ name.text }}</text>
          </template>
          <line class="today-line" :x1="layout.todayX" :y1="layout.top - 8" :x2="layout.todayX" :y2="layout.bottom" stroke-width="1" />
          <text class="axis-label plot-name" :x="layout.todayX - 7" :y="layout.top - 14" text-anchor="end">Today</text>
          <text v-if="layout.right - layout.todayX > 70" class="axis-label plot-name" :x="layout.todayX + 7" :y="layout.top - 14" text-anchor="start">Forecast</text>
        </template>
        <text v-if="STRIDE_NAME[stride]" class="axis-label" :x="layout.left + 2" :y="layout.top - 14" text-anchor="start">{{ STRIDE_NAME[stride] }}</text>

        <g v-if="stateTrack" class="state-track">
          <rect v-for="mark in track" :key="mark.key" :class="'state-' + mark.state" :x="mark.x" :y="mark.y" :width="mark.width" height="2" rx="1" />
        </g>

        <g v-for="marker in markers" :key="marker.index">
          <line class="milestone-stem" :x1="marker.x" :y1="marker.y + 2" :x2="marker.x" :y2="marker.y + 10" stroke-width="1" />
          <path :d="marker.path" :fill="marker.fill" :stroke="marker.stroke" />
          <template v-if="marker.label">
            <rect class="flag-label-bg" :x="marker.label.labelLeft" :y="marker.y - 31" :width="marker.label.textWidth" height="17" rx="3" />
            <text class="axis-label" :class="{ 'plot-name': marker.starts }" :x="marker.label.labelLeft + marker.label.textWidth / 2" :y="marker.y - 19" text-anchor="middle">{{ marker.label.name }}</text>
          </template>
        </g>

        <line v-for="tick in axis.ticks" :key="tick" class="year-tick" :x1="tick" :y1="layout.bottom + 7" :x2="tick" :y2="height - 4" stroke-width="1" />
        <text v-for="tick in axis.labels" :key="tick.text + tick.x" class="axis-label" :x="tick.x" :y="height - 6" :text-anchor="tick.anchor">{{ tick.text }}</text>

        <rect v-for="(column, index) in columns" :key="'hit-' + column.d.key" class="hit" :data-month="column.d.key"
          :x="layout.x(index) - layout.slot / 2" y="0" :width="layout.slot" :height="height" v-on="inspect(index, false)" />
        <rect v-if="tagFlag" class="hit tag-flag" :x="tagFlag.x - 4" :y="tagFlag.y - 11" width="19" height="22"
          v-on="inspect(tagFlag.index, true)" />
      </template>
    </svg>
    <ChartTooltip :anchor="anchor" :title="tip?.title" :status="tip?.status" :value="tip?.value">
      <template v-if="tip">
        <div v-if="tip.tagRows.length" class="tooltip-note">
          <strong>{{ tip.tagName }}</strong>
          <TipRows :rows="tip.tagRows" />
        </div>
        <div v-if="tip.accounts.length" class="tooltip-note"><TipRows :rows="tip.accounts" :active="tip.aim" /></div>
        <div v-if="tip.values.length" class="tooltip-note"><TipRows :rows="tip.values" :active="tip.aim" /></div>
        <div v-if="tip.range.length" class="tooltip-note"><TipRows :rows="tip.range" /></div>
        <p v-if="tip.note" class="tooltip-note">{{ tip.note }}</p>
        <p v-if="tip.gap" class="tooltip-note">{{ tip.gap }}</p>
        <p v-if="tip.hint" class="tooltip-note tooltip-hint">{{ tip.hint }}</p>
      </template>
    </ChartTooltip>
  </div>
</template>
