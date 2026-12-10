// pnpm test:a11y: runs the same flows as test:browser (read from
// package.json, so the two lists can't drift), then prints one merged
// accessibility report even if a flow failed.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const run = (args) => spawnSync(process.execPath, args, { stdio: 'inherit' }).status ?? 1
const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts
run(['test/a11y-report.mjs', '--clear'])
let failed = 0
for (const step of scripts['test:browser'].split('&&')) {
  const [command, ...args] = step.trim().split(/\s+/)
  if (command !== 'node') throw new Error(`Unexpected test:browser step: ${step}`)
  if (run(args) !== 0) {
    failed = 1
    break
  }
}
run(['test/a11y-report.mjs'])
process.exit(failed)
