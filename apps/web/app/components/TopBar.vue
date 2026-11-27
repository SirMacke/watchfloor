<script setup lang="ts">
import type { MetaResponse } from '#shared/types/dashboard'

const NAV = [
  { to: '/', label: 'Overview' },
  { to: '/accounts', label: 'Accounts' },
  { to: '/cashflow', label: 'Cash flow' },
  { to: '/planning', label: 'Planning' },
  { to: '/data', label: 'Data' },
]
const route = useRoute()
const { data: meta } = useFetch<MetaResponse>('/api/meta', { key: 'meta' })

// A detail page marks its section as current without claiming to be the page itself.
const current = (to: string) => route.path === to ? 'page'
  : to !== '/' && route.path.startsWith(to + '/') ? 'true' : undefined

const dial = ref('')
const zone = ref('')
const stamp = ref<string>()
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: meta.value?.timezone ?? 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23', timeZoneName: 'short',
  })
  const tick = () => {
    const now = new Date()
    const parts = formatter.formatToParts(now)
    dial.value = parts.filter(({ type }) => ['hour', 'minute', 'second'].includes(type)).map(({ value }) => value).join(':')
    zone.value = parts.find(({ type }) => type === 'timeZoneName')?.value ?? ''
    stamp.value = now.toISOString()
  }
  tick()
  timer = setInterval(tick, 1000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <header class="topbar">
    <div class="frame">
      <NuxtLink class="brand" to="/">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <rect x="2" y="13" width="5" height="8" rx="1.3" />
          <rect x="9.5" y="8" width="5" height="13" rx="1.3" />
          <rect x="17" y="3" width="5" height="18" rx="1.3" />
        </svg>Watchfloor
      </NuxtLink>
      <nav class="nav" aria-label="Primary">
        <NuxtLink v-for="item in NAV" :key="item.to" :to="item.to" :aria-current="current(item.to)">{{ item.label }}</NuxtLink>
      </nav>
      <div class="header-meta">
        <span v-if="meta?.demo" class="demo" title="Synthetic data">Demo</span>
        <time class="clock mono" :datetime="stamp"><b>{{ dial }}</b><small>{{ zone }}</small></time>
      </div>
    </div>
  </header>
</template>
