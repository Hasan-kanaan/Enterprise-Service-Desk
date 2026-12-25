import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

export const flows = [
  { name: 'employee', args: ['test/employee-flow.mjs'] },
  { name: 'operations', args: ['test/operations-flow.mjs'] },
  { name: 'administration', args: ['test/administration-flow.mjs'] },
  { name: 'session', args: ['test/session-flow.mjs'] },
  { name: 'sign-out', args: ['test/sign-out-flow.mjs'] },
  { name: 'mfa', args: ['test/mfa-flow.mjs'] },
  { name: 'data-protection', args: ['test/data-protection-flow.mjs'] },
  { name: 'assistant', args: ['test/assistant-flow.mjs'] },
  { name: 'administration-manual-polish', args: ['test/administration-flow.mjs', '--manual-polish'] },
]

export function chosenFlows(names, list = flows) {
  const unknown = names.filter((name) => !list.some((flow) => flow.name === name))
  if (unknown.length) throw Error(`Unknown flow: ${unknown.join(', ')}. Choose from ${list.map(({ name }) => name).join(', ')}`)
  return names.length ? list.filter(({ name }) => names.includes(name)) : list
}

const runNode = (args) => spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' }).status ?? 1

export function runFlows({ list = flows, run = runNode, log = console.log, summaryFile = process.env.GITHUB_STEP_SUMMARY } = {}) {
  const results = list.map(({ name, args }) => {
    log(`\n=== ${name} ===`)
    const started = Date.now()
    const passed = run(args) === 0
    return { name, passed, seconds: Math.round((Date.now() - started) / 1000) }
  })
  const failed = results.filter(({ passed }) => !passed)
  log(`\n=== Browser flows: ${results.length - failed.length} passed, ${failed.length} failed ===`)
  for (const { name, passed, seconds } of results) log(`${passed ? 'PASSED' : 'FAILED'}  ${name} (${seconds} s)`)
  if (summaryFile)
    appendFileSync(
      summaryFile,
      ['| Browser flow | Result | Seconds |', '| --- | --- | --- |', ...results.map(({ name, passed, seconds }) => `| ${name} | ${passed ? 'passed' : '**failed**'} | ${seconds} |`), ''].join('\n'),
    )
  return failed.length === 0
}
