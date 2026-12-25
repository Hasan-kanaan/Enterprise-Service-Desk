import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { COPIES, stack, wait } from '../docker.mjs'
import { addPeople, LOAD_SECONDS } from './crew.mjs'

const PROJECT = 'kino-proof'
const PORT = '9443'
const MACHINE = '/sys/fs/cgroup/kinomachine.slice'
const CROWDS = [500, 1000]
const SECONDS = 45
const ROUNDS = 2

const SETUPS = [
  { name: '1 server, 1 database', servers: 1, cores: '0' },
  { name: '2 servers with 1 core each, 1 database', servers: 2, cores: '1' },
  { name: '2 servers sharing, 1 database', servers: 2, cores: '0' },
]

const deskFor = ({ cores = '0' } = {}) =>
  stack({
    project: PROJECT,
    extra: existsSync(MACHINE) ? ['proof/machine.yml'] : [],
    settings: {
      DESK_PORT: PORT,
      MAIL_PORT: '9026',
      PROMETHEUS_PORT: '9191',
      GRAFANA_PORT: '9301',
      REQUESTS_NETWORK: '172.30.78',
      LOG_LEVEL: 'warn',
      GEMINI_API_KEY: '',
      COPY_CPUS: cores,
    },
  })

const number = (file, name) =>
  Number(
    readFileSync(`${MACHINE}/${file}`, 'utf8')
      .split('\n')
      .find((line) => line.startsWith(`${name} `))
      ?.split(' ')[1] ?? 0,
  )

async function watch(action) {
  const seconds = []
  const addresses = new Map()
  const times = []
  let begun = 0
  const at = (moment) => Math.floor((moment - begun) / 1000)
  const slot = (index) => (seconds[index] ??= { times: [], failed: 0 })
  const record = (address, ms, failed) => {
    times.push(ms)
    const second = slot(at(Date.now()))
    second.times.push(ms)
    const entry = addresses.get(address) ?? { times: [], failed: 0 }
    entry.times.push(ms)
    if (failed) {
      second.failed++
      entry.failed++
    }
    addresses.set(address, entry)
  }
  const fixed = existsSync(MACHINE)
  const power = () => (fixed ? number('cpu.stat', 'usage_usec') : 0)
  const memory = () => (fixed ? number('memory.stat', 'anon') + number('memory.stat', 'shmem') : 0)
  let timer
  let cpu = 0
  let own = process.cpuUsage()
  record.start = () => {
    begun = Date.now()
    cpu = power()
    own = process.cpuUsage()
    timer = setInterval(() => {
      const now = power()
      const used = process.cpuUsage(own)
      own = process.cpuUsage()
      Object.assign(slot(at(Date.now()) - 1), { cores: (now - cpu) / 1e6, visitorCores: (used.user + used.system) / 1e6, gigabytes: memory() / 1024 ** 3 })
      cpu = now
    }, 1000)
  }
  const outcome = await action(record)
  clearInterval(timer)
  return { outcome, seconds, addresses, times: times.sort((a, b) => a - b) }
}

const part = (times, share) => (times.length ? times[Math.min(times.length - 1, Math.floor(times.length * share))] : 0)
const short = (value, digits = 1) => (value === undefined ? '' : Number(value.toFixed(digits)))

function saver() {
  const folder = path.join(import.meta.dirname, 'measurements')
  mkdirSync(folder, { recursive: true })
  const files = {
    tests: ['run', 'round', 'setup', 'test', 'requests', 'per_second', 'p50_ms', 'p90_ms', 'p95_ms', 'p99_ms', 'max_ms', 'failed', 'cores', 'visitor_cores', 'memory_gb'],
    seconds: ['run', 'round', 'setup', 'test', 'second', 'requests', 'p50_ms', 'p95_ms', 'failed', 'cores', 'visitor_cores', 'memory_gb'],
    addresses: ['run', 'round', 'setup', 'test', 'address', 'requests', 'p50_ms', 'p95_ms', 'max_ms', 'failed'],
    waiting: ['run', 'round', 'setup', 'test', 'percent_of_requests', 'faster_than_ms'],
  }
  const run = process.env.GITHUB_RUN_ID ?? new Date().toISOString()
  const line = (values) => `${values.map((value) => (/[",]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : value)).join(',')}\n`
  const file = (name) => path.join(folder, `${name}.csv`)
  for (const [name, columns] of Object.entries(files)) writeFileSync(file(name), line(columns))
  const add = (name, rows) => appendFileSync(file(name), rows.map(line).join(''))
  return {
    save(round, setup, test, length, { seconds, addresses, times }) {
      const key = [run, round, setup, test]
      const full = seconds.slice(0, length)
      const known = full.filter((second) => second?.cores !== undefined)
      const average = (name) => (known.length ? known.reduce((sum, second) => sum + second[name], 0) / known.length : undefined)
      add('tests', [
        [...key, times.length, short(times.length / length), ...[0.5, 0.9, 0.95, 0.99, 1].map((share) => short(part(times, share))), full.reduce((sum, second) => sum + (second?.failed ?? 0), 0), short(average('cores'), 2), short(average('visitorCores'), 2), short(Math.max(...known.map((second) => second.gigabytes), 0), 2)],
      ])
      add(
        'seconds',
        Array.from({ length }, (_, index) => {
          const second = seconds[index] ?? { times: [], failed: 0 }
          const sorted = second.times.sort((a, b) => a - b)
          return [...key, index + 1, sorted.length, short(part(sorted, 0.5)), short(part(sorted, 0.95)), second.failed, short(second.cores, 2), short(second.visitorCores, 2), short(second.gigabytes, 2)]
        }),
      )
      add(
        'addresses',
        [...addresses].sort().map(([address, entry]) => {
          const sorted = entry.times.sort((a, b) => a - b)
          return [...key, address, sorted.length, short(part(sorted, 0.5)), short(part(sorted, 0.95)), short(sorted.at(-1)), entry.failed]
        }),
      )
      add(
        'waiting',
        Array.from({ length: 100 }, (_, index) => [...key, index + 1, short(part(times, (index + 1) / 100))]),
      )
    },
    print() {
      for (const name of Object.keys(files)) console.log(`FILE ${name} ${gzipSync(readFileSync(file(name))).toString('base64')}`)
    },
  }
}

const middle = (values) => Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)

export async function compare() {
  const everything = deskFor()
  const files = saver()
  const results = new Map(SETUPS.map(({ name }) => [name, {}]))
  everything.run('down', '--volumes', '--remove-orphans')
  try {
    everything.run('build')
    console.log(`MACHINE ${existsSync(MACHINE) ? `4 cores, 6 GB, on a computer with ${availableParallelism()} cores` : `no fixed size, ${availableParallelism()} cores`}`)
    const first = deskFor()
    first.run('up', '--detach', '--no-build', '--wait')
    addPeople(first, PORT, 'company.sql').close()

    for (let round = 0; round < ROUNDS; round++)
      for (const setup of round % 2 ? [...SETUPS].reverse() : SETUPS) {
        everything.run('down', '--remove-orphans')
        const desk = deskFor(setup)
        const names = COPIES.slice(0, setup.servers)
        desk.run('up', '--detach', '--no-build', '--wait')
        desk.sendPeopleTo(names)
        if (names.length < COPIES.length) desk.run('stop', ...COPIES.slice(names.length))
        const crew = addPeople(desk, PORT, null)
        try {
          await wait(8000)
          const measure = async (title, length, action) => {
            const seen = await watch(action)
            ;(results.get(setup.name)[title] ??= []).push(seen.outcome)
            files.save(round + 1, setup.name, title, length, seen)
            console.log(`MEASURE round ${round + 1} | ${setup.name} | ${title} | ${JSON.stringify(seen.outcome)}`)
          }
          for (const count of CROWDS) await measure(`${count} people at work`, SECONDS, (record) => crew.day(count, SECONDS, record))
          await measure('80 people without a pause', LOAD_SECONDS, (record) => crew.load(names, undefined, record))
        } finally {
          crew.close()
        }
      }

    const titles = Object.keys(results.get(SETUPS[0].name))
    const cell = (runs) =>
      `${middle(runs.map((run) => run.perSecond))} a second, half ${middle(runs.map((run) => run.half))} ms, 95% ${middle(runs.map((run) => run.most))} ms, ${runs.reduce((sum, run) => sum + run.failed, 0)} failed`
    const table = [
      `| Setup | ${titles.join(' | ')} |`,
      `| --- |${titles.map(() => ' --- |').join('')}`,
      ...SETUPS.map(({ name }) => `| ${name} | ${titles.map((title) => cell(results.get(name)[title])).join(' | ')} |`),
    ].join('\n')
    console.log(`\n${table}`)
    if (process.env.GITHUB_ACTIONS) files.print()
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `# Every setup on the same machine\n\n4 cores, 6 GB, 1,500 accounts, 100,000 tickets, 300,000 messages.\n\n${table}\n`)
  } catch (error) {
    everything.run('ps', '--all')
    everything.run('logs', '--tail', '30')
    throw error
  } finally {
    everything.run('down', '--volumes', '--remove-orphans')
  }
}
