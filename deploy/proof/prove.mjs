import { randomUUID } from 'node:crypto'
import { appendFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeForMaintenance, COPIES, openAfterMaintenance, readSecrets, stack, updateOneByOne, wait } from '../docker.mjs'
import { openBrowser } from './browser.mjs'
import { addPeople, LOAD_PEOPLE } from './crew.mjs'

const PORT = '9443'

function check(condition, message) {
  if (!condition) throw new Error(`Not proven: ${message}`)
}

export async function prove({ keep = false } = {}) {
  const secrets = readSecrets()
  const desk = stack({
    project: 'kino-proof',
    settings: {
      DESK_PORT: PORT,
      MAIL_PORT: '9026',
      PROMETHEUS_PORT: '9191',
      GRAFANA_PORT: '9301',
      REQUESTS_NETWORK: '172.30.78',
      COPY_CPUS: '0.5',
      LOG_LEVEL: 'warn',
      GEMINI_API_KEY: '',
    },
  })
  const results = []
  const cleanup = []
  const tell = (title, text) => {
    results.push({ title, text })
    console.log(`\nPROVEN: ${title}\n${text}\n`)
  }

  desk.run('down', '--volumes', '--remove-orphans')
  try {
    desk.run('build')
    desk.run('up', '--detach', '--no-build', '--wait')

    const { sql, people, employees, ask, live, close, load } = addPeople(desk, PORT)
    cleanup.push(close)
    const category = Number(sql(`select id from "TicketCategory" where name='Proof category'`))
    const [ticket, requester, agentId, cycle] = sql(
      `select t.id,t."requesterId",t."assignedAgentId",c.id from "Ticket" t join "TicketWorkCycle" c on c."ticketId"=t.id order by t.id limit 1`,
    )
      .split('|')
      .map(Number)

    const byId = new Map(people.map((person) => [person.id, person]))

    const metrics = (name) =>
      desk.read(['exec', '-T', name, 'node', '-e', "fetch('http://127.0.0.1:9464/metrics').then((r) => r.text()).then((t) => process.stdout.write(t))"]).text
    const number = (text, metric) =>
      text
        .split('\n')
        .filter((line) => line.startsWith(metric))
        .reduce((sum, line) => sum + Number(line.slice(line.lastIndexOf(' ') + 1)), 0)
    const answered = () => COPIES.map((name) => number(metrics(name), 'http_request_duration_seconds_count'))

    const newRequest = (person) =>
      ask('POST', '/tickets', {
        token: person.token,
        body: {
          clientRequestId: randomUUID(),
          title: 'The network is down',
          description: 'Nobody on this floor can work.',
          categoryId: category,
          allRegions: true,
          allDepartments: true,
          affectedRegionIds: [],
          affectedDepartmentIds: [],
        },
      })

    const page = await ask('GET', '/', { host: 'desk.localhost' })
    check(page.status === 200 && page.text.includes('id="root"'), `the pages load (${page.status})`)
    const me = await ask('GET', '/tickets?queue=requests', { token: employees[0].token })
    check(me.status === 200, `a signed-in person sees their requests (${me.status} ${me.text.slice(0, 200)})`)

    const before = answered()
    const spread = await Promise.all(employees.map(({ token }) => ask('GET', '/tickets?queue=requests', { token })))
    check(spread.every(({ status }) => status === 200), 'every request is answered')
    const each = answered().map((count, index) => count - before[index])
    check(each.every((count) => count > employees.length * 0.25), `all copies work (${each.join(', ')})`)
    tell('The work is shared', `${employees.length} requests: ${COPIES.map((name, index) => `${name} answered ${each[index]}`).join(', ')}.`)

    const agent = byId.get(agentId)
    const pages = COPIES.map(() => live(agent.token))
    cleanup.push(() => pages.forEach((socket) => socket.disconnect()))
    let updates = pages.map(() => 0)
    pages.forEach((socket, index) => socket.on('ticket:changed', () => updates[index]++))
    const joined = (socket) =>
      new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error('Not proven: a live connection opens')), 15_000)
        const join = () =>
          socket.emit('ticket:join', { ticketId: ticket }, (answer) => {
            clearTimeout(timer)
            if (answer?.ok) done()
            else fail(new Error('Not proven: a person can follow a ticket'))
          })
        if (socket.connected) join()
        else socket.once('connect', join)
      })
    for (const socket of pages) await joined(socket)
    const connections = COPIES.map((name) => number(metrics(name), 'live_connections_open'))
    check(connections.every((count) => count === 1), `every copy has one open page (${connections.join(', ')})`)
    updates = pages.map(() => 0)
    const message = await ask('POST', `/tickets/${ticket}/messages`, {
      token: byId.get(requester).token,
      body: { content: 'It still does not work.', expectedCycleId: cycle, clientRequestId: randomUUID() },
    })
    check(message.status === 201, `a message is sent (${message.status} ${message.text.slice(0, 200)})`)
    for (let tries = 0; tries < 50 && !updates.every(Boolean); tries++) await wait(100)
    check(updates.every(Boolean), `every copy tells its page (${updates.join(', ')})`)
    tell('Live updates cross the copies', `${pages.length} open pages, each on another copy. One person sent a message, and every page was told.`)

    const wrong = []
    for (let tries = 0; tries < 6; tries++)
      wrong.push((await ask('POST', '/auth/login', { body: { email: 'nobody@desk.localhost', password: 'Wrong-password-1' } })).status)
    check(wrong.slice(0, 5).every((status) => status === 401) && wrong[5] === 429, `the sixth wrong password waits (${wrong.join(', ')})`)
    tell('Sign-in limits are shared', `Six wrong passwords in a row, spread over the copies: ${wrong.join(', ')}. The last one has to wait, although no copy saw all of them.`)

    const reach = (from, host, port) =>
      desk.read(
        ['exec', '-T', from, 'sh', '-c', `command -v nc >/dev/null && nc -z -w 2 ${host} ${port} || node -e "require('net').connect(${port}, '${host}').on('connect', () => process.exit(0)).on('error', () => process.exit(1)).setTimeout(2000, () => process.exit(1))" 2>/dev/null`],
        { mayFail: true },
      ).ok
    check(reach('gateway', 'api-1', 8000), 'the load balancer reaches a copy')
    check(reach('api-1', 'postgres', 5432), 'a copy reaches the database')
    check(!reach('gateway', 'postgres', 5432) && !reach('gateway', 'valkey', 6379), 'the load balancer cannot reach the database')
    const open = desk
      .read(['ps', '--format', 'json'])
      .text.split('\n')
      .flatMap((line) => JSON.parse(line))
      .flatMap(({ Service, Publishers }) => (Publishers ?? []).filter(({ PublishedPort }) => PublishedPort).map(({ URL }) => ({ Service, URL })))
    check(open.every(({ URL }) => URL === '127.0.0.1'), 'nothing is open to other computers')
    check(!open.some(({ Service }) => ['postgres', 'valkey', ...COPIES].includes(Service)), 'the database and the copies are not open')
    tell('The database is private', 'Only the copies reach the database and Valkey. The load balancer cannot, and nothing outside can.')

    const forgot = await ask('POST', '/auth/forgot-password', { body: { email: 'proof30@desk.localhost' } })
    check(forgot.status < 300, `a person can ask for a new password (${forgot.status} ${forgot.text})`)
    let mail
    for (let tries = 0; tries < 60 && !mail; tries++) {
      await wait(1000)
      const inbox = JSON.parse(desk.read(['exec', '-T', 'mailpit', 'wget', '-q', '-O', '-', 'http://127.0.0.1:8025/api/v1/messages']).text)
      mail = inbox.messages.find(({ To }) => To.some(({ Address }) => Address === 'proof30@desk.localhost'))
    }
    check(mail, 'the email arrives')
    tell('Emails are sent over a secure connection', `"${mail.Subject}" arrived. The copies only send mail over TLS, and they trust our own certificate.`)

    const browser = await openBrowser()
    if (browser) {
      cleanup.push(browser.close)
      const password = `Proof-${randomUUID()}`
      const hash = desk.read(['exec', '-T', 'api-1', 'node', '-e', 'process.stdout.write(require("bcryptjs").hashSync(process.argv[1], 10))', password]).text
      sql(`update "User" set password='${hash}' where email='proof30@desk.localhost'`)
      const page = await browser.open(`https://desk.localhost:${PORT}/login`)
      await page.until(`document.querySelector('input[autocomplete="username"]')`, 'the sign-in page opens')
      await page.type('input[autocomplete="username"]', 'proof30@desk.localhost')
      await page.type('input[autocomplete="current-password"]', password)
      await page.evaluate(`document.querySelector('button[type="submit"]').click()`)
      await page.until(`!document.querySelector('input[autocomplete="current-password"]') && document.body.innerText.includes('Proof person 30')`, 'a person signs in on the page')
      await page.reload()
      await wait(1000)
      await page.until(`document.body.innerText.includes('Proof person 30')`, 'the person stays signed in after a reload')
      for (let tries = 0; tries < 50 && !page.openSockets(); tries++) await wait(200)
      check(page.openSockets() > 0, 'the page opens its live connection')
      await page.picture('desk')
      tell('It works in a browser', 'A person signs in on the page, stays signed in after a reload, and the page opens its live connection. All over HTTPS.')
    } else console.log('No browser found, so the browser point is skipped')

    const traffic = () => {
      const outcome = { reads: 0, sent: 0, failed: [] }
      let running = true
      let turn = 0
      cleanup.push(() => (running = false))
      const work = Promise.all(
        Array.from({ length: 12 }, async () => {
          while (running) {
            const person = employees[turn++ % employees.length]
            const write = turn % 6 === 0
            const answer = write ? await newRequest(person) : await ask('GET', '/tickets?queue=requests', { token: person.token })
            if (write) outcome.sent++
            else outcome.reads++
            if (answer.status !== (write ? 201 : 200)) outcome.failed.push(`${write ? 'new request' : 'page'}: ${answer.status}`)
            await wait(50)
          }
        }),
      )
      return {
        async stop() {
          running = false
          await work
          return outcome
        },
      }
    }

    let users = traffic()
    await wait(4000)
    desk.read(['kill', 'api-2'])
    await wait(10_000)
    const reconnected = pages.every((socket) => socket.connected)
    const crash = await users.stop()
    check(reconnected, 'the open page of the stopped copy connects to another copy')
    check(!crash.failed.some((text) => text.startsWith('page')), `pages keep loading (${crash.failed.join(', ')})`)
    check(crash.failed.length <= 6, `almost nothing is lost (${crash.failed.join(', ')})`)
    desk.run('up', '--detach', '--no-deps', '--no-build', '--wait', 'api-2')
    tell(
      'One copy can crash',
      `api-2 was killed while people worked: ${crash.reads} pages and ${crash.sent} new requests, ${crash.failed.length} failed. The open live page moved to another copy by itself.`,
    )

    users = traffic()
    await wait(3000)
    await updateOneByOne(desk, { build: false })
    await wait(2000)
    const update = await users.stop()
    check(update.failed.length === 0, `nothing fails during an update (${update.failed.join(', ')})`)
    tell('An update without going offline', `All copies were replaced one by one while people worked: ${update.reads} pages and ${update.sent} new requests, none failed.`)

    const openPage = browser && (await browser.open(`https://desk.localhost:${PORT}/`))
    if (openPage) {
      await openPage.until(`document.body.innerText.includes('Proof person 30')`, 'a signed-in page is open')
      for (let tries = 0; tries < 50 && !openPage.openSockets(); tries++) await wait(200)
      check(openPage.openSockets() > 0, 'the open page has its live connection')
    }
    closeForMaintenance(desk)
    const closed = `document.body.innerText.includes("We're closed for maintenance")`
    for (const address of ['/', '/tickets/1', '/favicon.svg', '/assets/none.js']) {
      const answer = await ask('GET', address, { host: 'desk.localhost' })
      check(answer.status === 503 && answer.text.includes('closed for maintenance'), `${address} shows the maintenance page (${answer.status})`)
    }
    for (const [method, address] of [['GET', '/tickets'], ['POST', '/auth/login'], ['GET', '/health/live'], ['GET', '/socket.io/']]) {
      const answer = await ask(method, address)
      check(answer.status === 503 && answer.text.includes('closed for maintenance'), `${method} ${address} is refused (${answer.status})`)
    }
    const running = desk.read(['ps', '--services', '--status', 'running']).text.split('\n')
    check(!COPIES.some((name) => running.includes(name)) && running.includes('postgres'), `only the copies are off (${running.join(', ')})`)
    desk.run('restart', 'gateway')
    desk.run('up', '--detach', '--no-deps', '--no-build', '--wait', 'gateway')
    let restarted = await ask('GET', '/', { host: 'desk.localhost' })
    for (let tries = 0; tries < 20 && typeof restarted.status !== 'number'; tries++) {
      await wait(250)
      restarted = await ask('GET', '/', { host: 'desk.localhost' })
    }
    check(restarted.status === 503, `maintenance stays on when the gateway restarts (${restarted.status})`)
    if (openPage) {
      await openPage.until(closed, 'the open page changes to the maintenance page by itself')
      await openPage.picture('maintenance')
    }
    await openAfterMaintenance(desk)
    check((await ask('GET', '/tickets?queue=requests', { token: employees[0].token })).status === 200, 'people can work after maintenance')
    if (openPage) await openPage.until(`document.body.innerText.includes('Proof person 30')`, 'the page comes back by itself, still signed in', 60_000)
    tell(
      'It can close for maintenance',
      `Both copies were switched off. Every address showed the maintenance page or refused the request, also after the gateway restarted.${openPage ? ' An open page changed to it without a click, and came back by itself, still signed in.' : ''}`,
    )

    const backup = (...args) => desk.read(['exec', '-T', 'api-1', 'node', 'dist/src/backup/backup-cli.js', ...args]).text
    backup('run')
    const newest = backup('list').split(' ')[0]
    check(newest.endsWith('.dump.enc'), `the backup is listed (${newest})`)
    desk.read(['exec', '-T', 'postgres', 'createdb', '-U', 'service_desk', 'service_desk_restored'])
    desk.read(['exec', '-T', 'api-1', 'sh', '-c', `node dist/src/backup/backup-cli.js restore --object ${newest} --target \${DATABASE_URL}_restored`])
    const tickets = sql('select count(*) from "Ticket"')
    closeForMaintenance(desk)
    desk.read(['exec', '-T', 'postgres', 'psql', '-U', 'service_desk', '-d', 'postgres', '-c', 'ALTER DATABASE service_desk RENAME TO service_desk_old', '-c', 'ALTER DATABASE service_desk_restored RENAME TO service_desk'])
    await openAfterMaintenance(desk)
    check(sql('select count(*) from "Ticket"') === tickets, 'the restored database has every ticket')
    check((await ask('GET', '/tickets?queue=requests', { token: employees[0].token })).status === 200, 'people can work on the restored database')
    tell('A backup can be restored', `An encrypted backup was restored into a new database, and the app switched to it. All ${tickets} tickets are there.`)

    const one = await load(['api-1'])
    const all = await load(COPIES)
    const line = (name, { perSecond, half, most, failed }) => `${name}: ${perSecond} requests a second, half faster than ${half} ms, 95% faster than ${most} ms, ${failed} failed`
    console.log(line('One copy', one))
    console.log(line('All copies', all))
    check(one.failed === 0 && all.failed === 0, 'every request is answered under load')
    check(all.perSecond > one.perSecond * 1.4, `more copies answer more (${one.perSecond} and ${all.perSecond} a second)`)
    tell(
      `${COPIES.length} copies do more work than one`,
      `Each copy may use half a processor core, and ${LOAD_PEOPLE} people click without a pause.\n${line('One copy', one)}.\n${line('All copies', all)}.`,
    )

    const targets = JSON.parse(
      desk.read(['exec', '-T', 'prometheus', 'wget', '-q', '-O', '-', 'http://127.0.0.1:9090/api/v1/query?query=up%7Bjob%3D%22copies%22%7D']).text,
    ).data.result.map(({ metric, value }) => `${metric.copy} ${value[1] === '1' ? 'answers' : 'does not answer'}`)
    check(targets.length === COPIES.length && targets.every((text) => text.endsWith(' answers')), `the monitoring sees all copies (${targets.join(', ')})`)
    const board = desk.read(['exec', '-T', 'grafana', 'curl', '-fsS', '-u', `admin:${secrets.GRAFANA_PASSWORD}`, 'http://127.0.0.1:3000/api/dashboards/uid/copies']).text
    check(JSON.parse(board).dashboard.panels.length === 8, 'the charts are there')
    if (browser) {
      const charts = await browser.open('http://127.0.0.1:9301/d/copies?kiosk&from=now-10m&to=now', {
        Authorization: `Basic ${Buffer.from(`admin:${secrets.GRAFANA_PASSWORD}`).toString('base64')}`,
      })
      await charts.until(`document.body.innerText.includes('Requests per second')`, 'the page with the charts opens')
      await wait(8000)
      await charts.picture('charts')
    }
    tell('The monitoring works', `${targets.join(', ')}. The page with the charts is there.`)

    const report = `# Proof\n\n${results.map(({ title, text }) => `**${title}.** ${text.replaceAll('\n', '  \n')}`).join('\n\n')}\n`
    writeFileSync(path.join(import.meta.dirname, 'results.json'), `${JSON.stringify({ at: new Date().toISOString(), results }, null, 2)}\n`)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
    console.log(`All ${results.length} points are proven.`)
  } catch (error) {
    desk.run('ps', '--all')
    desk.run('logs', '--tail', '40')
    throw error
  } finally {
    for (const undo of cleanup) undo()
    if (!keep) desk.run('down', '--volumes')
  }
}
