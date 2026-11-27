<script setup lang="ts">
import type { EntryAccount, EntryContext, ReportingClass } from '#shared/types/write'

useHead({ title: 'Accounts · Entry' })
const { data, refresh } = await useFetch<EntryContext>('/api/entry/context', { key: 'entry-context' })
if (!data.value) throw createError({ statusCode: 503, statusMessage: 'Entry data unavailable', fatal: true })
const context = computed(() => data.value!)
const route = useRoute()
const dialog = ref<{ open: (account?: EntryAccount | null) => void } | null>(null)
const saved = ref<string | null>(null)

const SWATCH: Record<ReportingClass, string> = {
  cash: 'cash', broker: 'broker', company: 'company', p2p: 'p2p', physical: 'physical', crypto: 'crypto', liability: 'quiet',
}
const holder = (id: string) => context.value.entities.find(e => e.id === id)?.name ?? '—'
onMounted(() => { if (route.query.new !== undefined) dialog.value?.open(null) })
async function onSaved(id: string) {
  await refresh()
  saved.value = id
}
</script>

<template>
  <main class="frame detail workspace entry">
    <EntryHead title="Accounts" />
    <section class="tile entry-panel" aria-labelledby="accounts-title">
      <div class="entry-line">
        <h2 id="accounts-title">{{ context.accounts.length }} <span class="micro">accounts</span></h2>
        <div class="actions">
          <EntryNote :tone="saved ? 'ok' : null" :text="saved ? 'Saved' : null" />
          <button type="button" class="primary" @click="dialog?.open(null)">New</button>
        </div>
      </div>
      <table v-if="context.accounts.length" class="entry-table">
        <thead>
          <tr><th scope="col">Account</th><th scope="col">Holder</th><th scope="col">Institution</th><th scope="col">Mode</th><th scope="col">Currency</th><th scope="col">Opened</th></tr>
        </thead>
        <tbody>
          <tr v-for="account in context.accounts" :key="account.id" class="clickable" :class="{ closed: account.closedOn }" tabindex="0"
            :aria-label="'Edit ' + account.name" @click="dialog?.open(account)" @keydown.enter="dialog?.open(account)">
            <td><i class="swatch-dot" :style="{ '--swatch': `var(--${SWATCH[account.reportingClass]})` }" aria-hidden="true" />{{ account.name }}</td>
            <td class="muted">{{ holder(account.holderId) }}</td>
            <td class="muted">{{ account.institution }}</td>
            <td class="muted">{{ account.mode === 'total' ? 'Total' : 'Parts' }}</td>
            <td class="muted mono">{{ account.pockets.map(p => p.currency).join(' ') || '—' }}</td>
            <td class="muted mono">{{ account.closedOn ? 'Closed ' + account.closedOn : account.openedOn }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else class="micro">None yet</p>
    </section>
    <AccountDialog ref="dialog" :context="context" @saved="onSaved" />
  </main>
</template>
