// Merges the browser flows' accessibility results (eds-a11y-*.json in the
// system temp folder) into one report, grouped by rule and then page.
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ORDER = ['critical', 'serious', 'moderate', 'minor']
const files = readdirSync(tmpdir()).filter((name) => /^eds-a11y-.+\.json$/.test(name))
// --clear: forget earlier runs before the flows start.
if (process.argv.includes('--clear')) {
  for (const name of files) rmSync(join(tmpdir(), name))
  process.exit(0)
}
if (!files.length) {
  console.log('No accessibility results found: run the browser flows first.')
  process.exit(0)
}
let states = 0
const findings = []
for (const name of files) {
  const data = JSON.parse(readFileSync(join(tmpdir(), name), 'utf8'))
  states += data.states
  findings.push(...data.findings)
}
const errors = findings.filter((f) => f.error)
const rules = new Map()
for (const f of findings.filter((f) => !f.error)) {
  const rule = rules.get(f.id) ?? { id: f.id, impact: f.impact, help: f.help, helpUrl: f.helpUrl, bestPractice: f.bestPractice, nodes: 0, pages: new Map() }
  rule.nodes += f.nodes.length
  const where = `${f.role} ${f.page}${f.dialog ? ` [dialog: ${f.dialog}]` : ''}${f.width === 'phone' ? ' (phone)' : ''}`
  const page = rule.pages.get(where) ?? { light: 0, dark: 0, examples: new Set() }
  page[f.theme] += f.nodes.length
  for (const node of f.nodes.slice(0, 2)) page.examples.add(node.target)
  rule.pages.set(where, page)
  rules.set(f.id, rule)
}
const sorted = [...rules.values()].sort(
  (a, b) => ORDER.indexOf(a.impact) - ORDER.indexOf(b.impact) || b.nodes - a.nodes,
)
const lines = [
  '# Accessibility report (axe-core)',
  '',
  `${states} page states scanned, each in light and dark mode, across ${files.length} flow runs.`,
  '',
  '| Impact | Rule | What it checks | Elements | Page states |',
  '| --- | --- | --- | --- | --- |',
  ...sorted.map((r) => `| ${r.impact}${r.bestPractice ? ' (best practice)' : ''} | ${r.id} | ${r.help} | ${r.nodes} | ${r.pages.size} |`),
  '',
]
for (const r of sorted) {
  lines.push(`## ${r.id} (${r.impact}${r.bestPractice ? ', best practice' : ''}): ${r.nodes} elements`, '', r.help, r.helpUrl, '')
  for (const [where, page] of [...r.pages].sort((a, b) => b[1].light + b[1].dark - a[1].light - a[1].dark))
    lines.push(`- ${where}: light ${page.light}, dark ${page.dark}. e.g. \`${[...page.examples].slice(0, 2).join('`, `')}\``)
  lines.push('')
}
if (errors.length) lines.push(`## Scan errors: ${errors.length}`, '', ...errors.map((e) => `- ${e.role} ${e.page}: ${e.error}`), '')
const file = join(tmpdir(), 'eds-a11y-report.md')
writeFileSync(file, lines.join('\n'))
console.log(lines.slice(0, sorted.length + 7).join('\n'))
console.log(`\nFull report: ${file}`)
