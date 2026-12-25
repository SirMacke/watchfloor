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
// Fetched once per page load by plugins/instance.ts.
const meta = useState<MetaResponse | null>('instance')

// A detail page marks its section as current without claiming to be the page itself.
// The entry screens belong to Data.
const current = (to: string) => route.path === to ? 'page'
  : to !== '/' && route.path.startsWith(to + '/') ? 'true'
    : to === '/data' && (route.path.startsWith('/entry/') || route.path.startsWith('/help/')) ? 'true' : undefined

/** What "+" adds: an account, a value, a file. Month close and tags add nothing and live under Data. */
const ADD = [
  { to: '/entry/accounts?new', label: 'Account' },
  { to: '/entry/value', label: 'Value' },
  { to: '/entry/import', label: 'Import' },
]
const adder = ref<HTMLElement | null>(null)
const adding = ref(false)
const items = () => [...adder.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []]
async function openMenu(focus: 'first' | 'last' | null = null) {
  adding.value = true
  await nextTick()
  if (focus) items().at(focus === 'first' ? 0 : -1)?.focus()
}
function closeMenu(restore = false) {
  if (!adding.value) return
  adding.value = false
  if (restore) adder.value?.querySelector('button')?.focus()
}
function onMenuKey(event: KeyboardEvent) {
  const list = items(), at = list.indexOf(document.activeElement as HTMLElement)
  const to = event.key === 'ArrowDown' ? (at + 1) % list.length : event.key === 'ArrowUp' ? (at - 1 + list.length) % list.length
    : event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1 : -1
  if (event.key === 'Escape') closeMenu(true)
  else if (event.key === 'Tab') closeMenu()
  else if (to >= 0) {
    event.preventDefault()
    list[to]?.focus()
  }
}
const onOutside = (event: PointerEvent) => { if (!adder.value?.contains(event.target as Node)) closeMenu() }
watch(() => route.fullPath, () => closeMenu())

const { moving, restore, toggle } = useBackdrop()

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
  restore()
  timer = setInterval(tick, 1000)
  document.addEventListener('pointerdown', onOutside)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  document.removeEventListener('pointerdown', onOutside)
})
</script>

<template>
  <header class="topbar">
    <div class="frame">
      <NuxtLink class="brand" to="/">
        <!-- design/logo/2-dots/mark.svg -->
        <svg viewBox="3 3 10 10" fill="currentColor" aria-hidden="true">
          <g opacity=".22">
            <rect x="3" y="3" width="2" height="2" rx=".5" />
            <rect x="7" y="3" width="2" height="2" rx=".5" />
            <rect x="3" y="7" width="2" height="2" rx=".5" />
          </g>
          <rect x="11" y="3" width="2" height="2" rx=".5" />
          <rect x="7" y="7" width="2" height="2" rx=".5" />
          <rect x="11" y="7" width="2" height="2" rx=".5" />
          <rect x="3" y="11" width="2" height="2" rx=".5" />
          <rect x="7" y="11" width="2" height="2" rx=".5" />
          <rect x="11" y="11" width="2" height="2" rx=".5" />
        </svg>Watchfloor
      </NuxtLink>
      <nav class="nav" aria-label="Primary">
        <NuxtLink v-for="item in NAV" :key="item.to" :to="item.to" :aria-current="current(item.to)">{{ item.label }}</NuxtLink>
      </nav>
      <div class="header-meta">
        <span v-if="meta?.demo" class="demo" title="Synthetic data">Demo</span>
        <div ref="adder" class="quick" @keydown="onMenuKey">
          <button type="button" class="quick-button" aria-label="Add" aria-haspopup="menu" aria-controls="quick-menu" :aria-expanded="adding"
            @click="adding ? closeMenu() : openMenu()" @keydown.down.prevent.stop="openMenu('first')" @keydown.up.prevent.stop="openMenu('last')">
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" /></svg>
          </button>
          <ul v-show="adding" id="quick-menu" class="quick-menu" role="menu" aria-label="Add">
            <li v-for="item in ADD" :key="item.to" role="none">
              <NuxtLink :to="item.to" role="menuitem" tabindex="-1" @click="closeMenu()">{{ item.label }}</NuxtLink>
            </li>
          </ul>
        </div>
        <button type="button" class="backdrop-toggle" :aria-pressed="moving ?? undefined" aria-label="Background motion"
          :title="moving ? 'The background moves slowly. Click to keep it still.' : 'The background is still. Click to let it move slowly.'" @click="toggle">
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <rect x="6" y="6" width="2.4" height="2.4" rx=".6" /><rect x="10.6" y="6" width="2.4" height="2.4" rx=".6" />
            <g class="trail" opacity=".45"><rect x="1.4" y="6" width="2.4" height="2.4" rx=".6" /><rect x="6" y="1.4" width="2.4" height="2.4" rx=".6" /><rect x="6" y="10.6" width="2.4" height="2.4" rx=".6" /></g>
          </svg>
        </button>
        <time class="clock mono" :datetime="stamp"><b>{{ dial }}</b><small>{{ zone }}</small></time>
      </div>
    </div>
  </header>
</template>
