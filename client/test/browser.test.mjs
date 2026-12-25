import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import test from 'node:test'
import { startBrowser } from './browser.mjs'

const opensPort = `
  const folder = process.argv.find((arg) => arg.startsWith('--user-data-dir=')).slice(16)
  const open = () => require('node:fs').writeFileSync(folder + '/DevToolsActivePort', '4321\\n/devtools')
  const alive = setInterval(() => {}, 1000)
`
const start = (t, script, options = {}) => {
  const warnings = []
  const browser = startBrowser({
    prefix: 'eds-start-',
    executable: process.execPath,
    before: ['-e', opensPort + script, '--'],
    warn: (message) => warnings.push(message),
    ...options,
  })
  t.after(async () => {
    for (const child of browser.processes) {
      if (child.exitCode !== null || child.signalCode !== null) continue
      const exited = new Promise((done) => child.once('exit', done))
      child.kill()
      await exited
    }
    rmSync(browser.profile, { recursive: true, force: true, maxRetries: 10 })
  })
  return { browser, warnings }
}

test('waits for a browser that starts slowly', async (t) => {
  const { browser, warnings } = start(t, 'setTimeout(open, 1500)')
  assert.equal(await browser.ready(), '4321')
  assert.equal(browser.port, '4321')
  assert.equal(browser.processes.length, 1)
  assert.deepEqual(warnings, [])
})

test('tries once more, with a fresh profile, when the browser ends or never gets ready', async (t) => {
  for (const script of ['process.exit(7)', '']) {
    const { browser, warnings } = start(t, `if (folder.endsWith('-2')) open(); else { ${script} }`, { startLimit: 3000 })
    assert.equal(await browser.ready(), '4321')
    assert.equal(browser.processes.length, 2)
    assert.equal(warnings.length, 1)
  }
})

test('gives up after the second try and shows what the browser said', async (t) => {
  const { browser } = start(t, "console.error('no display'); process.exit(7)")
  await assert.rejects(browser.ready(), /did not start: it ended with 7\nno display/)
  assert.equal(browser.processes.length, 2)
  assert.equal(browser.port, undefined)
})
