import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chosenFlows, flows, runFlows } from './flows.mjs'

const root = join(import.meta.dirname, '../..')
const list = ['one', 'two', 'three'].map((name) => ({ name, args: [name] }))

test('runs every flow after a failure, lists the results and fails', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'eds-flows-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const summaryFile = join(folder, 'summary.md')
  const ran = []
  const lines = []
  const run = ([name]) => {
    ran.push(name)
    return name === 'two' ? 1 : 0
  }
  assert.equal(runFlows({ list, run, log: (line) => lines.push(line), summaryFile }), false)
  assert.deepEqual(ran, ['one', 'two', 'three'])
  const output = lines.join('\n')
  for (const part of ['2 passed, 1 failed', 'PASSED  one', 'FAILED  two', 'PASSED  three']) assert(output.includes(part), part)
  assert.match(readFileSync(summaryFile, 'utf8'), /\| two \| \*\*failed\*\* \|/)
})

test('succeeds when every flow passes', () => {
  assert.equal(runFlows({ list, run: () => 0, log: () => {}, summaryFile: '' }), true)
})

test('lists every flow file', () => {
  const files = readdirSync(import.meta.dirname).filter((name) => /^(?!tmp-).*-flow\.mjs$/.test(name))
  assert.deepEqual([...new Set(flows.map(({ args }) => args[0]))].sort(), files.map((name) => `test/${name}`).sort())
})

test('runs only the chosen flows and refuses an unknown name', () => {
  assert.deepEqual(chosenFlows([]), flows)
  assert.deepEqual(chosenFlows(['three', 'one'], list).map(({ name }) => name), ['one', 'three'])
  assert.throws(() => chosenFlows(['four'], list), /Unknown flow: four/)
})

test('the browser workflow runs every flow', () => {
  const workflow = readFileSync(join(root, '.github/workflows/browser.yml'), 'utf8')
  const names = workflow.split(/^ +flow:\r?\n/m)[1].split(/^ {4}env:/m)[0].match(/(?<=- ).+/g).map((name) => name.trim())
  assert.deepEqual(names.sort(), flows.map(({ name }) => name).sort())
})
