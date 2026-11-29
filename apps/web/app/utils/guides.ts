/**
 * The importer guides of `docs/importers/`, bundled with the app so the Import screen can show how to get a
 * file out of each bank or broker without leaving the instance. The Markdown files stay the single source;
 * this renders the small subset they use (headings, paragraphs, lists, tables, bold, emphasis, code, links).
 */
const FILES = import.meta.glob<string>('../../../../docs/importers/*.md', { query: '?raw', import: 'default', eager: true })

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Links between guides stay in the app; anything else in the repository is named, not linked. */
function link(label: string, target: string) {
  if (/^https?:\/\//.test(target)) return `<a href="${target}" rel="noreferrer noopener" target="_blank">${label}</a>`
  const guide = target.match(/^([A-Za-z0-9-]+)\.md$/)
  if (guide) return `<a href="/help/import${guide[1] === 'README' ? '' : '/' + guide[1]}">${label}</a>`
  return label
}
const inline = (text: string) => escape(text)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\*([^*]+)\*/g, '<em>$1</em>')
  .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label: string, target: string) => link(label, target))

export function renderGuide(markdown: string): string {
  const out: string[] = []
  const lines = markdown.replace(/\r/g, '').split('\n')
  let index = 0
  const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())
  while (index < lines.length) {
    const line = lines[index]!
    const heading = line.match(/^(#{1,3}) (.+)$/)
    const item = line.match(/^(?:- |\d+\. )(.*)$/)
    if (!line.trim()) { index++ } else if (heading) {
      const level = heading[1]!.length
      out.push(`<h${level}>${inline(heading[2]!)}</h${level}>`)
      index++
    } else if (line.startsWith('|')) {
      const rows: string[][] = []
      while (index < lines.length && lines[index]!.startsWith('|')) rows.push(cells(lines[index++]!))
      const body = rows.filter(row => !row.every(cell => /^-+$/.test(cell)))
      const [head, ...rest] = body
      out.push('<div class="guide-table"><table><thead><tr>' + (head ?? []).map(cell => `<th scope="col">${inline(cell)}</th>`).join('') + '</tr></thead><tbody>'
        + rest.map(row => '<tr>' + row.map(cell => `<td>${inline(cell)}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>')
    } else if (item) {
      const ordered = /^\d/.test(line)
      const items: string[] = []
      while (index < lines.length && /^(?:- |\d+\. )/.test(lines[index]!)) {
        let text = lines[index++]!.replace(/^(?:- |\d+\. )/, '')
        // Wrapped lines of an item are indented.
        while (index < lines.length && /^ {2,}\S/.test(lines[index]!)) text += ' ' + lines[index++]!.trim()
        items.push(`<li>${inline(text)}</li>`)
      }
      out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`)
    } else {
      let text = line
      index++
      while (index < lines.length && lines[index]!.trim() && !/^(#{1,3} |- |\d+\. |\|)/.test(lines[index]!)) text += ' ' + lines[index++]!.trim()
      out.push(`<p>${inline(text)}</p>`)
    }
  }
  return out.join('\n')
}

export interface Guide {
  /** File name without `.md`: `avanza`, `generic-csv`. */
  slug: string
  /** The guide's first heading. */
  title: string
  markdown: string
}

export const GUIDES: Guide[] = Object.entries(FILES).map(([path, markdown]) => ({
  slug: path.split('/').at(-1)!.replace(/\.md$/, ''),
  title: markdown.match(/^# (.+)$/m)?.[1] ?? path,
  markdown,
})).sort((a, b) => a.slug.localeCompare(b.slug))

export const guide = (slug: string) => GUIDES.find(item => item.slug === slug)
/** The guide of a provider by the name the import screen shows ("Avanza", "eToro", "Länsförsäkringar"); none when there is no such file. */
export const guideFor = (institution: string) =>
  guide(institution.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ''))
/** Provider guides: every guide except the overview. */
export const PROVIDER_GUIDES = GUIDES.filter(item => item.slug !== 'README')
