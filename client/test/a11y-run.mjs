import { spawnSync } from 'node:child_process'
import { runFlows } from './flows.mjs'

const run = (args) => spawnSync(process.execPath, args, { stdio: 'inherit' }).status ?? 1
run(['test/a11y-report.mjs', '--clear'])
const passed = runFlows()
run(['test/a11y-report.mjs'])
process.exit(passed ? 0 : 1)
