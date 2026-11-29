<script setup lang="ts">
/** The importer guides (`docs/importers/`), readable inside the app: `/help/import` is the overview, `/help/import/avanza` one provider. */
const route = useRoute()
const slug = computed(() => String(route.params.guide || 'README'))
const current = computed(() => guide(slug.value))
if (!current.value) throw createError({ statusCode: 404, statusMessage: 'No such guide', fatal: true })
const overview = computed(() => slug.value === 'README')
// The title is the page heading; the importer's internal id is for contributors, not for this screen.
const html = computed(() => renderGuide(current.value!.markdown.replace(/^# .+\n/, '').replace(/^Format id `[^`]+`\. ?/m, '')))
const short = (title: string) => title.replace(/ \(.+\)$/, '')
useHead({ title: () => overview.value ? 'Import guides' : short(current.value!.title) + ' · Import guide' })
</script>

<template>
  <main class="frame detail workspace entry guide-page">
    <header class="detail-head">
      <div>
        <Breadcrumb :trail="[{ label: 'Data', to: '/data' }, { label: 'Import file', to: '/entry/import' }, ...(overview ? [] : [{ label: 'Guides', to: '/help/import' }])]" />
        <h1>{{ overview ? 'Import guides' : current!.title }}</h1>
      </div>
      <NuxtLink class="pill pill-main" to="/entry/import">
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" /></svg>Import file
      </NuxtLink>
    </header>
    <div class="guide-layout">
      <!-- The text is the repository's own Markdown, escaped and rendered by `renderGuide`. -->
      <article class="tile guide-text" v-html="html" />
      <nav class="guide-list" aria-label="Guides">
        <h2>Guides</h2>
        <NuxtLink to="/help/import" :aria-current="overview ? 'page' : undefined">How an import works</NuxtLink>
        <NuxtLink v-for="item in PROVIDER_GUIDES" :key="item.slug" :to="'/help/import/' + item.slug" :aria-current="item.slug === slug ? 'page' : undefined">
          {{ short(item.title) }}
        </NuxtLink>
      </nav>
    </div>
  </main>
</template>
