// Automated accessibility checks (axe-core) for the browser flows.
//
// Each flow calls `a11y.scan(evaluate)` once the page is ready (from its
// `until` helper). A state is scanned once: role + page (ids collapsed) +
// main heading + open dialog, in light and then dark mode. Results are
// grouped by rule and page and written to the system temp folder.
//
// Serious and critical violations fail the flow (best-practice rules are
// only reported). A11Y=0 turns scanning off for a quick local run.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const enabled = process.env.A11Y !== '0'
const FAILING = new Set(['serious', 'critical'])
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
const PUBLIC_PATHS = /^\/(login|setup|activate|reset-password|forgot-password|unsubscribe|privacy)/
let source

/** One state per page the flows reach; the same key is never scanned twice. */
const STATE = `(() => {
  const busy = !!document.querySelector('[aria-busy="true"], .skeleton-rows, .skeleton-panel, .skeleton-cards')
  const dialog = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')]
    .filter((el) => el.getClientRects().length)
    .map((el) => {
      const labelled = el.getAttribute('aria-labelledby')
      return (labelled && document.getElementById(labelled)?.textContent) || el.getAttribute('aria-label') || el.querySelector('h1,h2,h3')?.textContent || 'dialog'
    })[0] ?? ''
  // The visible form fields tell apart steps that share a page and heading,
  // e.g. the password and authentication-code steps of sign-in.
  const fields = [...document.querySelectorAll('input:not([type="hidden"]), textarea, select')]
    .filter((el) => el.getClientRects().length)
    .map((el) => el.getAttribute('aria-label') || el.labels?.[0]?.textContent?.trim() || el.placeholder || el.name || el.type)
    .slice(0, 6)
    .join(',')
  return {
    fields: fields.slice(0, 120),
    path: location.pathname,
    heading: document.querySelector('main h1, h1')?.textContent?.trim().slice(0, 60) ?? '',
    // Only for the report: what a page without a main heading shows.
    text: (document.querySelector('main') ?? document.querySelector('#root'))?.innerText?.replace(/\\s+/g, ' ').slice(0, 120) ?? '',
    dialog: dialog.trim().slice(0, 60),
    theme: document.documentElement.dataset.theme ?? 'light',
    width: innerWidth < 700 ? 'phone' : 'desktop',
    busy,
    // Code for a page may still be loading (the dev server compiles on
    // demand): wait until the main region shows more than its header, or a
    // dialog is open.
    ready: document.readyState === 'complete' &&
      ([...(document.querySelector('main')?.children ?? [])].some((el) => el.tagName !== 'HEADER' && el.innerText?.trim()) ||
        !!document.querySelector('[role="dialog"], dialog[open]')),
  }
})()`

const run = (theme) => `(async () => {
  const root = document.documentElement
  const original = root.dataset.theme
  const calm = document.createElement('style')
  calm.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}'
  document.head.append(calm)
  // From the top, so a sticky bar doesn't cover whatever the flow scrolled to.
  const scroll = [scrollX, scrollY]
  scrollTo(0, 0)
  root.dataset.theme = ${JSON.stringify(theme)}
  const options = { runOnly: { type: 'tag', values: ${JSON.stringify(TAGS)} }, resultTypes: ['violations'] }
  const toasts = document.querySelector('[data-sonner-toaster]')
  try {
    // Toasts are brief overlays: scan the page without them (so a toast that
    // happens to cover a button isn't reported as the button's fault), then
    // the toasts on their own.
    if (toasts) toasts.style.visibility = 'hidden'
    const page = await axe.run({ exclude: [['[data-sonner-toaster]']] }, options)
    if (toasts) toasts.style.visibility = ''
    const overlay = toasts?.querySelector('[data-sonner-toast]')
      ? await axe.run({ include: [['[data-sonner-toaster]']] }, options)
      : { violations: [] }
    return [...page.violations, ...overlay.violations].map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      helpUrl: v.helpUrl,
      bestPractice: v.tags.includes('best-practice') && !v.tags.some((t) => t.startsWith('wcag')),
      nodes: v.nodes.map((n) => ({
        target: n.target.join(' '),
        html: n.html.slice(0, 160),
        summary: n.failureSummary?.slice(0, 300),
        // e.g. what covers a button, or which colours clash
        related: [...n.any, ...n.all].flatMap((c) => c.relatedNodes.map((r) => r.html.slice(0, 120))).slice(0, 3),
      })),
    }))
  } finally {
    if (toasts) toasts.style.visibility = ''
    scrollTo(...scroll)
    if (original === undefined) delete root.dataset.theme
    else root.dataset.theme = original
    calm.remove()
  }
})()`

export function createA11y(flow, role) {
  const seen = new Set()
  const findings = []
  let scanning = false
  const roleLabel = (path) => (PUBLIC_PATHS.test(path) ? 'signed out' : role())
  const page = (path) =>
    path.replace(/\/\d+(?=\/|$)/g, '/:id').replace(/\/[0-9a-f-]{20,}(?=\/|$)/gi, '/:token')

  async function scan(evaluate) {
    if (!enabled || scanning || !evaluate) return
    scanning = true
    try {
      const state = await evaluate(STATE).catch(() => null)
      if (!state?.ready || state.busy) return
      const who = roleLabel(state.path)
      const where = page(state.path)
      const base = [who, where, state.heading, state.dialog, state.fields, state.width].join(' | ')
      if (seen.has(base)) return
      seen.add(base)
      const loaded = await evaluate('typeof window.axe === "object"').catch(() => false)
      if (!loaded) {
        source ??= readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
        await evaluate(source)
      }
      const found = []
      for (const theme of ['light', 'dark']) {
        const violations = await evaluate(run(theme)).catch((error) => {
          found.push({ flow, role: who, page: where, heading: state.heading, dialog: state.dialog, width: state.width, theme, error: String(error).slice(0, 300) })
          return []
        })
        for (const violation of violations)
          found.push({ flow, role: who, page: where, heading: state.heading, dialog: state.dialog, width: state.width, theme, ...violation, ...(violation.id === 'page-has-heading-one' ? { text: state.text } : {}) })
      }
      // The flow may have moved on while axe ran (a redirect, a closing
      // dialog): those results belong to no single state, so drop them and
      // let a later wait scan the state again.
      const after = await evaluate(STATE).catch(() => null)
      const same = after && !after.busy && ['path', 'heading', 'dialog', 'fields', 'width'].every((key) => after[key] === state[key])
      if (!same) {
        seen.delete(base)
        return
      }
      findings.push(...found)
    } finally {
      scanning = false
    }
  }

  /**
   * Writes this flow's findings and returns the serious and critical ones.
   * Throws on them (pass `{ check: false }` from a finally block so a test
   * failure isn't hidden).
   */
  let finished = false
  function finish({ check = true } = {}) {
    if (!enabled || finished) return []
    finished = true
    const file = join(tmpdir(), `eds-a11y-${flow}.json`)
    writeFileSync(file, JSON.stringify({ flow, states: seen.size, findings }, null, 2))
    const failing = findings.filter((f) => FAILING.has(f.impact) && !f.bestPractice)
    const byImpact = {}
    for (const f of findings) {
      const key = f.impact ?? 'error'
      byImpact[key] = (byImpact[key] ?? 0) + (f.nodes?.length ?? 1)
    }
    console.log(
      `A11Y ${flow}: ${seen.size} states scanned (light and dark); ${findings.length} rule hits ` +
        `${JSON.stringify(byImpact)}; report ${file}`,
    )
    if (check && failing.length)
      throw new Error(
        `Accessibility: ${failing.length} serious/critical findings in ${flow}:\n` +
          failing.map((f) => `  ${f.impact} ${f.id} on ${f.role} ${f.page}${f.dialog ? ` [${f.dialog}]` : ''} (${f.theme}): ${f.help}`).join('\n'),
      )
    return failing
  }

  return { scan, finish, enabled }
}
