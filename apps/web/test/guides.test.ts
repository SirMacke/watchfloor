import { describe, expect, it } from 'vitest'
import { NAMED_FORMATS, NAMED_FORMAT_INFO } from '@watchfloor/importers'
import { GUIDES, PROVIDER_GUIDES, guide, guideFor, renderGuide } from '../app/utils/guides'

// The importer guides of docs/importers are bundled into the app and shown under /help/import.
describe('importer guides', () => {
  it('bundles the overview and one guide per file', () => {
    expect(guide('README')?.title).toBe('Importer guides')
    expect(PROVIDER_GUIDES.map(item => item.slug)).toEqual(expect.arrayContaining(['avanza', 'generic-csv', 'sie4', 'wise']))
    expect(GUIDES).toHaveLength(PROVIDER_GUIDES.length + 1)
  })

  it('has a guide for every provider the import screen recognises', () => {
    for (const id of NAMED_FORMATS) {
      const institution = NAMED_FORMAT_INFO[id].institution
      expect(guideFor(institution)?.slug, institution).toBeTruthy()
    }
  })

  it('renders the Markdown subset the guides use, escaped', () => {
    const html = renderGuide([
      '## Export', '', 'In the app: **Menu → Export** as `CSV`,', 'then *wait*. <script>alert(1)</script>', '',
      '- One', '  continued', '- Two [Wise](wise.md) and [how](README.md)', '', '1. First', '2. Second', '',
      '| Source | Guide |', '|---|---|', '| Any bank | [Generic CSV](generic-csv.md) |', '',
      'See [the site](https://example.test/a) or [write one](../contributing-importers.md).',
    ].join('\n'))
    expect(html).toContain('<h2>Export</h2>')
    expect(html).toContain('<p>In the app: <strong>Menu → Export</strong> as <code>CSV</code>, then <em>wait</em>. &lt;script&gt;alert(1)&lt;/script&gt;</p>')
    expect(html).toContain('<ul><li>One continued</li><li>Two <a href="/help/import/wise">Wise</a> and <a href="/help/import">how</a></li></ul>')
    expect(html).toContain('<ol><li>First</li><li>Second</li></ol>')
    expect(html).toContain('<th scope="col">Source</th>')
    expect(html).toContain('<td><a href="/help/import/generic-csv">Generic CSV</a></td>')
    // Outside links open in a new tab; other repository files are named, not linked.
    expect(html).toContain('<a href="https://example.test/a" rel="noreferrer noopener" target="_blank">the site</a>')
    expect(html).toContain('or write one.')
    expect(html).not.toContain('<script>')
  })

  it('keeps internal terms out of the guides, which are shown inside the app', () => {
    for (const item of GUIDES) expect(item.markdown, item.slug).not.toMatch(/\banchor|\bobservation|\bpocket|reconstruct/i)
  })
})
