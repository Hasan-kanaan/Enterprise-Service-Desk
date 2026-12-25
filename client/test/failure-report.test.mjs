import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { recordOutput, redact, saveFailure } from './failure-report.mjs'

test('keeps the error and the server log when the browser never started', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'eds-report-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  t.mock.method(console, 'warn', () => {})
  const child = spawn(process.execPath, ['-e', "console.log('ready'); console.error('broken'); process.exit(3)"])
  const log = recordOutput(child)
  await new Promise((done) => child.once('close', done))
  await saveFailure({ flow: 'example', failure: Error('Timed out: form'), port: undefined, log, folder })
  assert.match(readFileSync(join(folder, 'error.txt'), 'utf8'), /Timed out: form/)
  const saved = readFileSync(join(folder, 'server.log'), 'utf8')
  for (const part of ['ready', 'broken', '[exited: 3]']) assert(saved.includes(part), part)
  assert.equal(console.warn.mock.callCount(), 1)
})

test('hides tokens, cookies, headers and secret environment values', () => {
  const env = { DEPLOY_TOKEN: 'canary-one', DATABASE_URL: 'postgresql://someone:canary-two@host/db', SHELL_NAME: 'ordinary' }
  for (const secret of [
    'Authorization: Bearer canary-one',
    'using canary-one here',
    'connect postgresql://someone:canary-two@host/db',
    '{"accessToken":"canary-three"}',
    'Set-Cookie: refresh_token=canary-four; HttpOnly; Path=/auth',
    'http://127.0.0.1/activate#token=canary-five&next=1',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJjYW5hcnkifQ.c2lnbmF0dXJl',
    '<input type="password" value="canary-six">',
    'opaque-17 access-18',
  ]) {
    const clean = redact(secret, env)
    assert(clean.includes('[hidden]'), clean)
    assert(!/canary|eyJ|opaque-1|access-1/.test(clean), clean)
  }
  assert.equal(redact('GET 200 /tickets ordinary <p>Sign in</p>', env), 'GET 200 /tickets ordinary <p>Sign in</p>')
})
