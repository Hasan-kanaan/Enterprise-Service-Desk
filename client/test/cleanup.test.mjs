import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cleanUp } from './cleanup.mjs'

const folder = () => {
  const path = mkdtempSync(join(tmpdir(), 'eds-cleanup-'))
  writeFileSync(join(path, 'file'), 'x')
  return path
}
const denied = () => {
  throw Object.assign(new Error('EPERM, Permission denied'), { code: 'EPERM' })
}

test('stops the processes and removes the folder', async () => {
  const warnings = []
  const profile = folder()
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  assert.equal(await cleanUp({ profile, prefix: 'eds-cleanup-', processes: [child], warn: (text) => warnings.push(text) }), true)
  assert(child.exitCode !== null || child.signalCode !== null)
  assert.equal(existsSync(profile), false)
  assert.deepEqual(warnings, [])
})

test('tries the folder again before giving up', async () => {
  const warnings = []
  let calls = 0
  const remove = () => {
    if (++calls < 3) denied()
  }
  assert.equal(await cleanUp({ profile: join(tmpdir(), 'eds-cleanup-busy'), prefix: 'eds-cleanup-', remove, wait: 1, warn: (text) => warnings.push(text) }), true)
  assert.equal(calls, 3)
  assert.deepEqual(warnings, [])
})

test('only warns when the folder can never be removed', async () => {
  const warnings = []
  assert.equal(await cleanUp({ profile: join(tmpdir(), 'eds-cleanup-busy'), prefix: 'eds-cleanup-', remove: denied, attempts: 3, wait: 1, warn: (text) => warnings.push(text) }), false)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /could not remove .*eds-cleanup-busy after 3 tries: EPERM/)
})

test('never removes a folder outside the temp folder or of another flow', async () => {
  for (const profile of [join(process.cwd(), 'eds-cleanup-x'), join(tmpdir(), 'other')]) {
    let removed = false
    const warnings = []
    assert.equal(await cleanUp({ profile, prefix: 'eds-cleanup-', remove: () => { removed = true }, warn: (text) => warnings.push(text) }), false)
    assert.equal(removed, false)
    assert.equal(warnings.length, 1)
  }
})

test('keeps the original error when every cleanup step fails', () => {
  const module = new URL('./cleanup.mjs', import.meta.url).href
  const script = `
    import { cleanUp } from ${JSON.stringify(module)}
    import { tmpdir } from 'node:os'
    import { join } from 'node:path'
    const fail = (text) => () => { throw new Error(text) }
    try {
      throw new Error('the original failure')
    } finally {
      Promise.reject(new Error('late browser call'))
      await cleanUp({ profile: join(tmpdir(), 'eds-cleanup-busy'), prefix: 'eds-cleanup-', attempts: 2, wait: 20, steps: [fail('socket step')], remove: fail('EPERM folder') })
    }`
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
  assert.equal(run.status, 1)
  assert.match(run.stderr, /Error: the original failure/)
  assert.match(run.stderr, /WARNING: cleanup: closing the browser: socket step/)
  assert.match(run.stderr, /WARNING: cleanup: could not remove .*EPERM folder/)
  assert.match(run.stderr, /WARNING: after the flow ended: late browser call/)
  assert.doesNotMatch(run.stderr, /^Error: (?!the original failure)/m)
})
