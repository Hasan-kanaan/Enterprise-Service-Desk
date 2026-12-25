import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { readSecrets, wait } from '../docker.mjs'
import { visitors } from './person.mjs'

export const LOAD_SECONDS = 20
export const LOAD_PEOPLE = 80
const THINK_MS = 10_000
const WARM_UP_MS = 15_000

const share = (times, part) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * part))] ?? 0)

const pick = (list) => list[Math.floor(Math.random() * list.length)]

export function addPeople(desk, port, file = 'people.sql') {
  const sql = (text) =>
    desk.read(['exec', '-T', 'postgres', 'psql', '-U', 'service_desk', '-d', 'service_desk', '-qAt'], { input: text }).text
  if (file) sql(readFileSync(path.join(import.meta.dirname, file), 'utf8'))
  const ca = desk.read(['exec', '-T', 'api-1', 'cat', '/trust/ca.crt']).text
  const { ask, tokenFor, live, close } = visitors({ port: Number(port), ca, jwtSecret: readSecrets().JWT_SECRET })
  const people = sql(
    `select u.id,u.role,s.id,u."sessionVersion" from "User" u join "UserSession" s on s."userId"=u.id where u.email like 'proof%' order by u.id`,
  )
    .split('\n')
    .map((line) => {
      const [id, role, session, version] = line.split('|')
      const person = { id: Number(id), role, session, version: Number(version) }
      return { ...person, token: tokenFor(person) }
    })
  const employees = people.filter(({ role }) => role === 'EMPLOYEE')
  const agents = people.filter(({ role }) => role === 'AGENT')

  const openList = (turn) => {
    const staff = turn % 5 === 0
    const person = staff ? agents[turn % agents.length] : employees[turn % employees.length]
    return ask('GET', staff ? '/tickets?queue=assigned' : '/tickets?queue=requests', { token: person.token })
  }

  const load = async (names, click = openList, record = null) => {
    desk.sendPeopleTo(names)
    await wait(2000)
    const times = []
    let failed = 0
    let turn = 0
    let until = Date.now() + 5000
    let counting = false
    const work = async () => {
      while (Date.now() < until) {
        const answer = await click(turn++)
        if (!counting) continue
        times.push(answer.ms)
        const bad = answer.status >= 400 || typeof answer.status !== 'number'
        if (bad) failed++
        record?.('list', answer.ms, bad)
      }
    }
    await Promise.all(Array.from({ length: LOAD_PEOPLE }, work))
    counting = true
    record?.start()
    until = Date.now() + LOAD_SECONDS * 1000
    await Promise.all(Array.from({ length: LOAD_PEOPLE }, work))
    times.sort((a, b) => a - b)
    return { perSecond: Math.round(times.length / LOAD_SECONDS), half: share(times, 0.5), most: share(times, 0.95), failed }
  }

  const managers = people.filter(({ role }) => role === 'MANAGER')
  const admins = people.filter(({ role }) => role === 'ADMIN')

  const day = async (count, seconds, record = null) => {
    const times = []
    let failed = 0
    let counting = false
    const go = async (person, method, path, body) => {
      const answer = await ask(method, path, { token: person.token, body, timeoutMs: 60_000 })
      if (counting) {
        times.push(answer.ms)
        const bad = typeof answer.status !== 'number' || answer.status >= 400
        if (bad) failed++
        record?.(`${method} ${path.replace(/\/\d+/g, '/:id')}`, answer.ms, bad)
      }
      try {
        return JSON.parse(answer.text)
      } catch {
        return null
      }
    }
    const categoryId = Number(sql(`select min(id) from "TicketCategory"`))
    const visits = {
      async EMPLOYEE(person) {
        const chance = Math.random()
        const [, list] = await Promise.all([
          go(person, 'GET', '/tickets/summary?queue=requests'),
          go(person, 'GET', '/tickets?queue=requests&page=1&pageSize=20'),
          go(person, 'GET', '/notifications/unread-count'),
        ])
        const ticket = list?.items?.length && pick(list.items)
        if (ticket && chance < 0.6)
          await Promise.all([go(person, 'GET', `/tickets/${ticket.id}`), go(person, 'GET', `/tickets/${ticket.id}/messages`)])
        if (chance > 0.93)
          await go(person, 'POST', '/tickets', {
            clientRequestId: randomUUID(),
            title: 'The printer is broken',
            description: 'The printer keeps jamming on floor two.',
            categoryId,
            allRegions: true,
            allDepartments: true,
            affectedRegionIds: [],
            affectedDepartmentIds: [],
          })
      },
      async AGENT(person) {
        const chance = Math.random()
        const [list] = await Promise.all([
          go(person, 'GET', '/tickets?queue=assigned&active=true&page=1&pageSize=20'),
          go(person, 'GET', '/ticket-workspace/home'),
          go(person, 'GET', '/notifications/unread-count'),
        ])
        const ticket = list?.items?.length && pick(list.items)
        if (ticket) {
          const [detail] = await Promise.all([go(person, 'GET', `/tickets/${ticket.id}`), go(person, 'GET', `/ticket-workspace/tickets/${ticket.id}`)])
          const cycle = detail?.currentCycle?.id
          if (cycle && chance < 0.3)
            await go(person, 'POST', `/tickets/${ticket.id}/messages`, { content: 'We are looking at it.', expectedCycleId: cycle, clientRequestId: randomUUID() })
        }
        if (chance > 0.8) await go(person, 'GET', '/tickets?queue=all&search=printer&page=1&pageSize=20')
      },
      async MANAGER(person) {
        await Promise.all([
          go(person, 'GET', '/tickets?queue=team&active=true&page=1&pageSize=20'),
          go(person, 'GET', '/tickets/summary'),
          go(person, 'GET', '/notifications/unread-count'),
        ])
        if (Math.random() < 0.15) await go(person, 'GET', '/analytics?days=30')
        if (Math.random() < 0.4) await go(person, 'GET', '/tickets?queue=all&page=1&pageSize=20')
      },
      async ADMIN(person) {
        await Promise.all([go(person, 'GET', '/users?page=1&pageSize=20'), go(person, 'GET', '/tickets?queue=all&page=1&pageSize=20')])
      },
    }
    const crowd = [
      ...employees.slice(0, Math.round(count * 0.8)),
      ...agents.slice(0, Math.round(count * 0.15)),
      ...managers.slice(0, Math.round(count * 0.04)),
      ...admins.slice(0, Math.round(count * 0.01)),
    ]
    let running = true
    const work = Promise.all(
      crowd.map(async (person) => {
        await wait(Math.random() * THINK_MS)
        while (running) {
          await visits[person.role](person)
          if (running) await wait(THINK_MS * (0.5 + Math.random()))
        }
      }),
    )
    await wait(WARM_UP_MS)
    counting = true
    record?.start()
    await wait(seconds * 1000)
    counting = false
    running = false
    await work
    times.sort((a, b) => a - b)
    return { people: crowd.length, perSecond: Math.round(times.length / seconds), half: share(times, 0.5), most: share(times, 0.95), failed, asked: times.length }
  }

  return { day, sql, people, employees, agents, ask, live, close, load, openList }
}
