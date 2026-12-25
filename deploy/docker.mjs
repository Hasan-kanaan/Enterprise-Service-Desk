import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'

const folder = import.meta.dirname
const envFile = path.join(folder, '.env')

export const COPIES = ['api-1', 'api-2']

const word = () => randomBytes(32).toString('hex')
const key = () => randomBytes(32).toString('base64')

export function ensureSecrets() {
  if (existsSync(envFile)) return false
  const secrets = {
    POSTGRES_PASSWORD: word(),
    VALKEY_PASSWORD: word(),
    JWT_SECRET: word(),
    INITIAL_SETUP_SECRET: word(),
    MFA_ENCRYPTION_KEY: key(),
    BACKUP_ENCRYPTION_KEY: key(),
    GRAFANA_PASSWORD: randomBytes(12).toString('hex'),
    GEMINI_API_KEY: '',
  }
  const lines = Object.entries(secrets).map(([name, value]) => `${name}=${value}`)
  writeFileSync(envFile, `${lines.join('\n')}\n`, { mode: 0o600 })
  return true
}

export function readSecrets() {
  return Object.fromEntries(
    readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  )
}

export function stack({ project = 'kino-desk', settings = {}, extra = [] } = {}) {
  const env = { ...process.env, ...settings }
  const base = ['compose', '--project-name', project, '--file', path.join(folder, 'compose.yml'), ...extra.flatMap((name) => ['--file', path.join(folder, name)]), '--env-file', envFile]

  const run = (...args) => {
    const { status, error } = spawnSync('docker', [...base, ...args], { stdio: 'inherit', env })
    if (error) throw new Error(`Docker could not start: ${error.message}. Is Docker Desktop running?`)
    if (status !== 0) throw new Error(`docker compose ${args.join(' ')} failed`)
  }

  const read = (args, { input, mayFail = false } = {}) => {
    const { status, stdout, stderr, error } = spawnSync('docker', [...base, ...args], {
      env,
      input,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    if (error) throw new Error(`Docker could not start: ${error.message}. Is Docker Desktop running?`)
    if (status !== 0 && !mayFail) throw new Error(`docker compose ${args.join(' ')} failed:\n${stderr}`)
    return { ok: status === 0, text: stdout.trim(), problem: stderr.trim() }
  }

  const sendPeopleTo = (names) => read(['exec', '-T', 'gateway', 'copies', ...names])

  return { run, read, sendPeopleTo, env }
}

export const wait = (ms) => new Promise((done) => setTimeout(done, ms))

export async function updateOneByOne(desk, { build = true, log = console.log } = {}) {
  if (build) desk.run('build', 'migrate', ...COPIES)
  log('Updating the database')
  desk.run('run', '--rm', 'migrate')
  for (const name of COPIES) {
    log(`${name}: no new people`)
    desk.sendPeopleTo(COPIES.filter((other) => other !== name))
    await wait(7000)
    log(`${name}: starting the new version`)
    desk.run('up', '--detach', '--no-deps', '--no-build', '--force-recreate', '--wait', name)
    desk.sendPeopleTo(COPIES)
    log(`${name}: back at work`)
    await wait(3000)
  }
}

export const inMaintenance = (desk) => desk.read(['exec', '-T', 'gateway', 'maintenance', 'status'], { mayFail: true }).text === 'on'

export function closeForMaintenance(desk) {
  desk.read(['exec', '-T', 'gateway', 'maintenance', 'on'])
  desk.run('stop', ...COPIES)
}

export async function openAfterMaintenance(desk) {
  desk.run('up', '--detach', '--no-build', '--wait', ...COPIES)
  desk.sendPeopleTo(COPIES)
  await wait(3000)
  desk.read(['exec', '-T', 'gateway', 'maintenance', 'off'])
}
