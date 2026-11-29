<script setup lang="ts">
import type { EntryAccount, EntryContext, ReportingClass } from '#shared/types/write'

useHead({ title: 'Accounts · Data' })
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
// `?new` opens the dialog, also when the link is followed from this page.
watch(() => route.query.new, (flag) => { if (flag !== undefined) dialog.value?.open(null) })
onMounted(() => { if (route.query.new !== undefined) dialog.value?.open(null) })
async function onSaved(id: string) {
  await refresh()
  saved.value = id
}
</script>

<template>
  <main class="frame detail workspace entry">
    <EntryHead title="Accounts" help="Everything you own or owe is an account: a bank account, a broker, a wallet, a company, a loan. Click one to change it or to close it." />
    <section class="tile entry-panel entry-register entry-narrow" aria-label="Accounts">
      <div class="entry-line">
        <span class="micro mono">{{ context.accounts.length }} accounts</span>
        <div class="actions">
          <EntryNote :tone="saved ? 'ok' : null" :text="saved ? 'Saved' : null" />
          <button type="button" class="primary" @click="dialog?.open(null)"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" /></svg>New account</button>
        </div>
      </div>
      <table v-if="context.accounts.length" class="entry-table">
        <thead>
          <tr><th scope="col">Account</th><th scope="col">Owner</th><th scope="col">Bank or provider</th><th scope="col">Value is entered as</th><th scope="col">Currency</th><th scope="col">Opened</th></tr>
        </thead>
        <tbody>
          <tr v-for="account in context.accounts" :key="account.id" class="clickable" :class="{ closed: account.closedOn }" tabindex="0"
            :aria-label="'Edit ' + account.name" @click="dialog?.open(account)" @keydown.enter="dialog?.open(account)">
            <td><i class="swatch-dot" :style="{ '--swatch': `var(--${SWATCH[account.reportingClass]})` }" aria-hidden="true" />{{ account.name }}</td>
            <td class="muted">{{ holder(account.holderId) }}</td>
            <td class="muted">{{ account.institution }}</td>
            <td class="muted">{{ account.mode === 'total' ? 'One total' : 'Each holding' }}</td>
            <td class="muted mono">{{ account.pockets.map(p => p.currency).join(' ') || '—' }}</td>
            <td class="muted mono">{{ account.closedOn ? 'Closed ' + account.closedOn : account.openedOn }}</td>
          </tr>
        </tbody>
      </table>
      <EmptyState v-else title="No accounts yet" text="An account is anything with a value: a bank account, a broker, a wallet, a company or a loan."
        :actions="[{ label: 'Add account', to: '/entry/accounts?new' }]" />
    </section>
    <AccountDialog ref="dialog" :context="context" @saved="onSaved" />
  </main>
</template>
