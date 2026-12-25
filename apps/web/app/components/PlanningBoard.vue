<script setup lang="ts">
import type { PlanningInputs, PlanningResponse } from '#shared/types/dashboard'
import type { ProjectionCase, ProjectionPath } from '~/utils/projection'

/**
 * The Planning page. It starts from the latest closed month, or from the month in progress when months are still
 * waiting to be closed (said on the page as "not closed"). `pages/planning.vue` shows the empty state while
 * there are no accounts.
 */
const props = defineProps<{ plan: PlanningResponse }>()
const plan = computed(() => props.plan)
type Paths = Record<ProjectionCase, ProjectionPath>

type InputKey = keyof PlanningInputs
const defaults = computed<PlanningInputs>(() => ({
  ...plan.value.defaults, income: Number(plan.value.defaults.income), spending: Number(plan.value.defaults.spending),
}))
const assumptions = reactive<PlanningInputs>({ ...defaults.value })
const UNITS = [{ value: 'real' as const, label: 'Real' }, { value: 'nominal' as const, label: 'Nominal' }]
const unit = ref<'real' | 'nominal'>('real')
const real = computed(() => unit.value === 'real')

const groups = computed(() => [
  { title: 'Cash flow', unit: plan.value.flowOpen ? '12M average · not closed' : '12M average', fields: [
    { key: 'income' as InputKey, title: 'Income', unit: instanceCurrency() + '/mo', rate: false },
    { key: 'spending' as InputKey, title: 'Spending', unit: instanceCurrency() + '/mo', rate: false },
  ] },
  { title: 'Growth', unit: 'Annual', fields: [
    { key: 'inflation' as InputKey, title: 'Inflation', unit: '%', rate: true },
    { key: 'salary' as InputKey, title: 'Salary growth', unit: '%', rate: true },
  ] },
  { title: 'Returns', unit: 'Annual · nominal', fields: plan.value.classes.map(asset =>
    ({ key: asset.key as InputKey, title: asset.label, unit: '%', rate: true, swatch: `var(--${asset.key})` })) },
])
const shown = (key: InputKey, rate: boolean) => rate ? (assumptions[key] * 100).toFixed(1) : String(Math.round(assumptions[key]))
// Text in each box. Kept apart from the assumptions so a half-typed number is not reformatted.
const drafts = reactive<Record<string, string>>({})
function fill() {
  for (const group of groups.value) for (const field of group.fields) drafts[field.key] = shown(field.key, field.rate)
}
fill()
function edit(key: InputKey, rate: boolean, event: Event) {
  const input = event.target as HTMLInputElement
  drafts[key] = input.value
  if (input.value === '' || !input.validity.valid) return
  assumptions[key] = input.valueAsNumber / (rate ? 100 : 1)
}
function reset() {
  Object.assign(assumptions, defaults.value)
  fill()
}

// The projection runs on the server. Edited inputs are sent after a short pause; the chart keeps
// the last answer until the next one arrives, and an input the server rejects changes nothing.
const query = ref<Partial<PlanningInputs>>({})
const { data: projection } = await useFetch<Paths>('/api/planning/projection', { key: 'planning-projection', query, dedupe: 'cancel' })
if (!projection.value) throw createError({ statusCode: 503, statusMessage: 'Projection unavailable', fatal: true })
const paths = shallowRef<Paths>(projection.value)
watch(projection, (next) => { if (next) paths.value = next })
let pause: ReturnType<typeof setTimeout> | undefined
watch(assumptions, () => {
  clearTimeout(pause)
  pause = setTimeout(() => {
    const changed = Object.entries(assumptions).filter(([key, value]) => value !== defaults.value[key as InputKey])
    query.value = Object.fromEntries(changed)
  }, 160)
})
onBeforeUnmount(() => clearTimeout(pause))
// Without spending there is no target to reach; without a part-time scenario there is no second case.
const hasTarget = computed(() => Number(plan.value.target) > 0)
const hasCase = computed(() => plan.value.partTime.factor !== 1)
const reached = (kind: ProjectionCase) => {
  if (!hasTarget.value) return '—'
  const point = paths.value[kind].independence
  return point ? monthName(point) : '> ' + (plan.value.opening.year + 30)
}
const openingLabel = computed(() => monthName(plan.value.opening))
const provisional = computed(() => plan.value.opening.state !== 'closed')
const projectionUnit = computed(() => real.value ? `${instanceCurrency()} · ${openingLabel.value} prices` : instanceCurrency() + ' · nominal')
const endpoints = computed(() => {
  const worth = (kind: ProjectionCase) => {
    const last = paths.value[kind].rows.at(-1)!
    return real.value ? last.net / last.deflator : last.net
  }
  const base = worth('base'), part = worth('part')
  const cases: [string, number][] = hasCase.value ? [['Baseline', base], [plan.value.partTime.label, part], ['Difference', part - base]] : [['Baseline', base]]
  return cases.map(([label, value]) => ({
    label: label as string, text: (Number(value) / 1e6).toFixed(2).replace('-', '−') + 'M', exact: money(Number(value)),
  }))
})
</script>

<template>
  <main class="frame detail workspace">
    <header class="detail-head">
      <h1>Planning</h1>
      <SegmentBar v-model="unit" :options="UNITS" label="Projection units" />
    </header>
    <div class="plan-grid">
      <section class="tile forecast" aria-labelledby="fi-title">
        <h2 id="fi-title" class="label">Financial independence<span v-if="provisional" class="provisional-tag">Provisional</span></h2>
        <div class="fi-pair">
          <div><p class="number fi-value">{{ reached('base') }}</p><span class="key-item"><i class="base-line" />Baseline</span></div>
          <div v-if="hasCase"><p class="number case-value">{{ reached('part') }}</p><span class="key-item"><i class="case-line" />{{ plan.partTime.caption }}</span></div>
        </div>
        <p v-if="!hasTarget" class="provisional-note">
          <b>No spending figures yet.</b> The target is 25 years of spending, so it needs bank transactions:
          <NuxtLink class="quiet-link" to="/entry/import">Import a statement</NuxtLink> or type your monthly spending under Assumptions.
        </p>
        <p v-if="provisional" class="provisional-note">
          <b>Starts from {{ openingLabel }} as it stands today, not closed.</b> The starting figures can still change.
          Closing the month locks them. <NuxtLink class="quiet-link" to="/entry/close">Close a month</NuxtLink>
        </p>
        <div class="section-line rule"><h2>Projection</h2><span class="micro mono">{{ projectionUnit }}</span></div>
        <ProjectionChart :paths="paths" :classes="plan.classes" :real="real" :target="Number(plan.target)"
          :case-label="hasCase ? plan.partTime.label : undefined" label="Projected net worth. Use arrow keys for yearly details." />
        <div class="chart-caption">
          <span class="key-item"><i class="band-key" />Downside – upside</span>
          <span class="micro mono">{{ plan.opening.year }} – {{ plan.horizonYear }}</span>
        </div>
        <div class="section-line rule"><h2>{{ plan.horizonYear }}</h2><span class="micro mono">Net worth · {{ instanceCurrency() }}</span></div>
        <dl class="endpoints">
          <div v-for="point in endpoints" :key="point.label"><dt>{{ point.label }}</dt><dd class="number" :title="point.exact">{{ point.text }}</dd></div>
        </dl>
      </section>
      <section class="assumptions" aria-labelledby="assumptions-title">
        <div class="section-line"><h2 id="assumptions-title">Assumptions</h2><button type="button" class="quiet-link" @click="reset">Reset</button></div>
        <p v-if="plan.builtIn" class="micro assumptions-note">Standard starting figures. Change any of them to see the effect; nothing here is saved.</p>
        <div>
          <div v-for="group in groups" :key="group.title" class="input-group">
            <div class="section-line"><h3>{{ group.title }}</h3><span class="micro mono">{{ group.unit }}</span></div>
            <label v-for="field in group.fields" :key="field.key" class="input-row">
              <span class="input-label">
                <i v-if="'swatch' in field" class="swatch" :style="{ '--swatch': field.swatch }" />{{ field.title }}
              </span>
              <span class="numeric-control">
                <!-- Amounts get the number pad. A rate can be negative, and the pad has no minus sign. -->
                <input :id="'input-' + field.key" class="mono" type="number" :inputmode="field.rate ? undefined : 'numeric'" :aria-label="`${field.title} (${field.unit})`"
                  :min="field.rate ? -50 : 0" :max="field.rate ? 50 : 500000" :step="field.rate ? .1 : 1"
                  :value="drafts[field.key]" @input="edit(field.key, field.rate, $event)"
                  @blur="drafts[field.key] = shown(field.key, field.rate)">
                <span class="micro mono">{{ field.unit }}</span>
              </span>
            </label>
          </div>
        </div>
      </section>
    </div>
    <footer class="page-foot">
      <span>{{ provisional ? 'Starts from' : 'Starts from the close of' }} <b>{{ openingLabel }}</b><template v-if="provisional"> · not closed</template></span>
      <NuxtLink to="/cashflow">Cash flow <b>{{ plan.flowPeriod[0] }} – {{ plan.flowPeriod[1] }} ↗</b></NuxtLink>
    </footer>
  </main>
</template>
