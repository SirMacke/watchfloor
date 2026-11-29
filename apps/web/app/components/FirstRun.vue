<script setup lang="ts">
/**
 * First-run guide on an empty Overview: the three steps that put the first number on screen, in order.
 * The step to do now carries the filled action; finished steps are ticked; later steps only explain.
 */
const props = defineProps<{
  /** Accounts that exist so far. */
  accounts: number
}>()

const steps = computed(() => {
  const at = props.accounts ? 1 : 0
  return [
    {
      title: 'Add an account',
      text: 'A bank account, a broker, a wallet, a loan: anything with a value.',
      actions: [{ label: 'Add account', to: '/entry/accounts?new' }],
    },
    {
      title: 'Enter a value or import a file',
      text: 'Type a month-end balance, or drop an export from your bank or broker.',
      actions: [{ label: 'Enter value', to: '/entry/value' }, { label: 'Import file', to: '/entry/import' }],
    },
    {
      title: 'Close the month',
      text: 'Closing locks the month\'s figures. History and Planning build on closed months.',
      actions: [{ label: 'Month close', to: '/entry/close' }],
    },
  ].map((step, index) => ({ ...step, state: index < at ? 'done' as const : index === at ? 'now' as const : 'later' as const }))
})
</script>

<template>
  <p class="empty-title">Getting started</p>
  <p class="empty-text">Watchfloor shows what you own, month by month. Three steps put the first number on screen.</p>
  <ol class="first-steps" aria-label="First steps">
    <li v-for="(step, index) in steps" :key="step.title" :class="step.state" :aria-current="step.state === 'now' ? 'step' : undefined">
      <span class="first-number mono" aria-hidden="true">{{ step.state === 'done' ? '✓' : index + 1 }}</span>
      <div class="first-body">
        <h2>{{ step.title }}<span v-if="step.state === 'done'" class="sr"> (done)</span></h2>
        <p>{{ step.text }}</p>
        <div v-if="step.state === 'now'" class="empty-actions">
          <NuxtLink v-for="(action, at) in step.actions" :key="action.to" :to="action.to" class="pill" :class="{ 'pill-main': at === 0 }">
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" /></svg>{{ action.label }}
          </NuxtLink>
        </div>
      </div>
    </li>
  </ol>
</template>
