import { revalidatePage } from './revalidation.mjs'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export function analyticsFixture() {
  return {
    mode: 'full',
    delayNext: 0,
    ranges: [],
    aiRanges: [],
    respondAi(request) {
      const days = Number(new URL(request.url).searchParams.get('days') || 30)
      this.aiRanges.push(days)
      if (this.mode === 'failure') return [503, { message: 'Analytics temporarily unavailable' }]
      const empty = this.mode === 'empty'
      const reasons = (counts) => ['WRONG', 'NOT_ANSWERED', 'OUT_OF_DATE', 'OTHER', null].map((reason, at) => ({ reason, count: empty ? 0 : counts[at] }))
      return [200, {
        range: { days, from: '2026-10-09T12:00:00.000Z', to: '2026-10-16T12:00:00.000Z', timezone: 'UTC' },
        chatsKeptDays: 60,
        assistant: { helpful: empty ? 0 : 8, notHelpful: empty ? 0 : 2, reasons: reasons([1, 0, 0, 0, 1]), answers: empty ? 0 : 40, searched: empty ? 0 : 12, unmatched: empty ? 0 : 3 },
        suggestions: { helpful: empty ? 0 : 1, notHelpful: 0, reasons: reasons([0, 0, 0, 0, 0]), given: empty ? 0 : 6, unsourced: empty ? 0 : 2 },
      }]
    },
    respond(request) {
      const days = Number(new URL(request.url).searchParams.get('days') || 30)
      this.ranges.push(days)
      const lag = this.delayNext
      this.delayNext = 0
      if (this.mode === 'live') {
        const endpoint = new URL('/analytics', process.env.ANALYTICS_REVIEW_URL)
        assert.equal(
          endpoint.hostname,
          '127.0.0.1',
          'Only the isolated local test server may receive test credentials',
        )
        endpoint.search = new URL(request.url).search
        return fetch(endpoint, {
          headers: {
            Authorization: `Bearer ${process.env.ANALYTICS_REVIEW_TOKEN}`,
          },
        }).then(async (response) => [
          response.status,
          await response.json(),
          0,
          response.headers.get('cache-control'),
        ])
      }
      if (this.mode === 'failure')
        return [503, { message: 'Analytics temporarily unavailable' }, lag]
      const empty = this.mode === 'empty'
      const count = empty ? 0 : days
      const group = {
        rows: empty
          ? []
          : [
              {
                name: `VPN (${days} days)`,
                archived: true,
                created: count,
                open: 4,
                reopened: 2,
              },
            ],
        totalGroups: empty ? 0 : 1,
      }
      return [
        200,
        {
          range: {
            days,
            from: '2026-10-09T12:00:00.000Z',
            to: '2026-10-16T12:00:00.000Z',
            timezone: 'UTC',
          },
          current: {
            open: empty ? 0 : 5,
            awaitingTeam: empty ? 0 : 1,
            awaitingAgent: empty ? 0 : 2,
            statuses: [
              'NEW',
              'ASSIGNED',
              'IN_PROGRESS',
              'WAITING_FOR_EMPLOYEE',
              'BLOCKED',
            ].map((status) => ({ status, count: empty ? 0 : 1 })),
          },
          period: {
            created: count,
            resolved: count,
            closed: count,
            reopenedTickets: empty ? 0 : 2,
            reopenEvents: empty ? 0 : 3,
            declined: empty ? 0 : 2,
            approverDeclined: empty ? 0 : 1,
          },
          approvals: {
            awaitingNow: empty ? 0 : 1,
            approved: empty ? 0 : 3,
            declined: empty ? 0 : 1,
            skippedNoApprover: 0,
            skippedByAdmin: empty ? 0 : 1,
            notRequestedMovedBySupport: 0,
            medianWaitHours: empty ? null : 6,
          },
          declines: empty ? [] : [{ category: 'OUT_OF_SCOPE', count: 2 }],
          resolution: {
            eligibleCycles: count,
            medianHours: empty ? null : 24,
            p90Hours: empty ? null : 48,
          },
          trend: [
            {
              date: '2026-10-16',
              created: count,
              resolved: count,
              closed: count,
            },
          ],
          aging: [
            'Under 1 day',
            '1–3 days',
            '3–7 days',
            '7–14 days',
            '14+ days',
          ].map((bucket) => ({ bucket, count })),
          groups: Object.fromEntries(
            [
              'categories',
              'tags',
              'regions',
              'departments',
              'combinations',
            ].map((key) => [key, group]),
          ),
          teams: {
            totalGroups: empty ? 0 : 1,
            rows: empty
              ? []
              : [
                  {
                    name: 'Network support',
                    scope: 'GLOBAL',
                    region: null,
                    open: 4,
                    awaitingAgent: 2,
                    eligibleAgents: 2,
                    ticketsPerAgent: 2,
                  },
                ],
          },
          help: {
            suggestionOpens: empty ? 0 : 12,
            otherOpens: empty ? 0 : 5,
            ticketsAvoided: empty ? 0 : 4,
            pendingSolved: empty ? 0 : 1,
            helpful: empty ? 0 : 3,
            notHelpful: empty ? 0 : 1,
            suggestionHelpful: empty ? 0 : 2,
            suggestionAnswers: empty ? 0 : 2,
            totalArticles: empty ? 0 : 1,
            articles: empty ? [] : [{ id: 7, title: 'Reset your password', suggestionOpens: 12, otherOpens: 5, ticketsAvoided: 4, helpful: 3, notHelpful: 1 }],
          },
          ratings: {
            count: empty ? 0 : 3,
            average: empty ? null : 3.67,
            low: empty ? 0 : 1,
            distribution: [1, 2, 3, 4, 5].map((score) => ({
              score,
              count: empty ? 0 : [0, 1, 0, 0, 2][score - 1],
            })),
            ...Object.fromEntries(
              ['teams', 'categories', 'agents'].map((key) => [
                key,
                {
                  totalGroups: empty ? 0 : 1,
                  rows: empty
                    ? []
                    : [{ name: key === 'agents' ? 'Rania' : key === 'teams' ? 'Network support' : 'Hardware', count: 3, average: 3.67, low: 1 }],
                },
              ]),
            ),
          },
          expertise: {
            totalGroups: empty ? 0 : 1,
            rows: empty
              ? []
              : [
                  {
                    name: 'Network',
                    teams: 1,
                    eligibleAgents: 0,
                    open: 4,
                    blocked: 1,
                    awaitingAgent: 2,
                  },
                ],
          },
        },
        lag,
      ]
    },
  }
}

export async function analyticsBrowser({
  fixture,
  navigate,
  waitText,
  evaluate,
  fill,
  click,
  send,
  setUser,
  browserErrors,
}) {
  if (process.env.ANALYTICS_REVIEW_URL) {
    fixture.mode = 'live'
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
      window.__analyticsNetwork = [];
      const originalOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function(method, url, ...args) {
        if (new URL(url, location.href).pathname === '/analytics') this.addEventListener('load', () => {
          window.__analyticsNetwork.push({ status: this.status, cacheControl: this.getResponseHeader('Cache-Control'), body: JSON.parse(this.responseText) });
        });
        return originalOpen.call(this, method, url, ...args);
      };`,
    })
    await navigate('/analytics?days=7')
    await waitText('Open now, by status')
    const records = await evaluate('window.__analyticsNetwork')
    assert.equal(records.length, 1)
    assert.equal(records[0].status, 200)
    assert.equal(records[0].cacheControl, 'no-store')
    const body = records[0].body
    const keys = (value, allowed) =>
      assert.deepEqual(Object.keys(value).sort(), [...allowed].sort())
    keys(body, [
      'range',
      'current',
      'period',
      'resolution',
      'trend',
      'aging',
      'groups',
      'teams',
      'expertise',
      'ratings',
      'help',
      'sla',
      'approvals',
      'declines',
    ])
    keys(body.range, ['days', 'from', 'to', 'timezone'])
    keys(body.current, ['open', 'awaitingTeam', 'awaitingAgent', 'statuses'])
    body.current.statuses.forEach((row) => keys(row, ['status', 'count']))
    keys(body.period, [
      'created',
      'resolved',
      'closed',
      'reopenedTickets',
      'reopenEvents',
      'declined',
      'approverDeclined',
    ])
    keys(body.approvals, [
      'awaitingNow',
      'approved',
      'declined',
      'skippedNoApprover', 'skippedByAdmin',
      'notRequestedMovedBySupport',
      'medianWaitHours',
    ])
    body.declines.forEach((row) => keys(row, ['category', 'count']))
    keys(body.resolution, ['eligibleCycles', 'medianHours', 'p90Hours'])
    body.trend.forEach((row) =>
      keys(row, ['date', 'created', 'resolved', 'closed']),
    )
    body.aging.forEach((row) => keys(row, ['bucket', 'count']))
    keys(body.groups, [
      'categories',
      'tags',
      'regions',
      'departments',
      'combinations',
    ])
    for (const section of Object.values(body.groups)) {
      keys(section, ['rows', 'totalGroups'])
      section.rows.forEach((row) =>
        keys(row, ['name', 'archived', 'created', 'open', 'reopened']),
      )
    }
    keys(body.teams, ['rows', 'totalGroups'])
    body.teams.rows.forEach((row) =>
      keys(row, [
        'name',
        'scope',
        'region',
        'open',
        'awaitingAgent',
        'eligibleAgents',
        'ticketsPerAgent',
      ]),
    )
    keys(body.expertise, ['rows', 'totalGroups'])
    body.expertise.rows.forEach((row) =>
      keys(row, [
        'name',
        'teams',
        'eligibleAgents',
        'open',
        'blocked',
        'awaitingAgent',
      ]),
    )
    assert(!JSON.stringify(body).includes('PRIVATE'))
    assert.equal(body.period.created, 7)
    assert.equal(body.period.reopenedTickets, 1)
    await evaluate('delete window.__analyticsNetwork')
    fixture.mode = 'full'
    console.log(
      'PASS: real analytics network payload has only approved aggregate fields, exact counts and no-store caching',
    )
  }
  const pressed = (label) => evaluate(`document.querySelector('[aria-label="Activity period"] [aria-pressed="true"]').textContent.trim() === ${JSON.stringify(label)}`)
  await navigate('/analytics')
  await waitText('Tickets created per day')
  assert(await evaluate(`!!document.querySelector('nav a[href="/analytics"]')`))
  assert(await pressed('30 days'))
  for (const text of ['Open now', 'Open now, by status', 'Open now, by age', 'Declined, by reason', 'Line manager approval', 'Waiting for employee']) await waitText(text)
  assert(!await evaluate(`document.querySelector('.analytics-page').textContent.includes('Waiting for you')`))
  assert.equal(await evaluate(`document.querySelectorAll('[aria-label="Open now, by status"] li').length`), 5)
  await click('Show as a table')
  await waitText('2026-10-16')
  await click('Show as a chart')
  for (const [tab, texts] of [
    ['Breakdown', ['VPN (30 days)', 'Categories', 'Tags', 'Regions', 'Departments', 'Category and tag']],
    ['Quality', ['Average rating', 'Resolution and reopening', 'Help articles', '4 tickets avoided', '75% found helpful (100% from suggestions)', '1 may still count, after 24 hours', 'Reset your password']],
    ['Teams', ['Workload', 'Specialty cover', 'Open work, no specialist']],
    ['AI', ['8 of 10 votes', '1 of 1 vote', '3 searched and found nothing', '2 without any source', 'No reason given', 'Asked in the assistant', 'Tickets where the AI had no source', 'Where is the guest wifi?', 'Printer has no toner']],
  ]) {
    await click(tab)
    for (const text of texts) await waitText(text)
    assert.equal(await evaluate(`new URLSearchParams(location.search).get('tab')`), tab.toLowerCase())
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('.analytics-page a[href*="/tickets/"]')].map(a => a.getAttribute('href'))`), tab === 'AI' ? ['/work/tickets/143'] : [])
  }
  await click('Quality')
  await click('By team, category and agent')
  await waitText('Rania')
  await evaluate(`(() => { const make = URL.createObjectURL; URL.createObjectURL = (blob) => { blob.text().then((text) => { window.savedCsv = text }); return make(blob) } })()`)
  await click('Download CSV')
  for (let i = 0; i < 40 && !await evaluate('!!window.savedCsv'); i++) await delay(50)
  for (const title of ['Overview', 'Daily volume', 'Categories', 'Ratings by agent', 'Help articles', 'Workload', 'Specialty cover', 'Votes on AI answers', 'Asked in the assistant', 'Tickets where the AI had no source'])
    assert(await evaluate(`window.savedCsv.includes(${JSON.stringify(`\r\n${title}\r\n`)}) || window.savedCsv.startsWith(${JSON.stringify(`\ufeff${title}`)}) || window.savedCsv.startsWith(${JSON.stringify(title)})`), `the CSV holds ${title}`)
  console.log('PASS: analytics tabs, daily table, ratings detail and a CSV with the tables of every tab')
  await click('Breakdown')
  for (const days of ['7', '90']) {
    await click(`${days} days`)
    await waitText(`VPN (${days} days)`)
    assert.equal(await evaluate(`new URLSearchParams(location.search).get('days')`), days)
  }
  await navigate('/analytics?tab=breakdown&days=7')
  await waitText('VPN (7 days)')
  fixture.delayNext = 900
  await click('30 days')
  await waitText('Loading service analytics...')
  await click('90 days')
  await waitText('VPN (90 days)')
  await delay(1100)
  assert(!(await evaluate(`document.body.textContent.includes('VPN (30 days)')`)))
  console.log('PASS: analytics manager navigation, URL ranges, loading and stale-response protection')
  for (const width of [768, 390]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 })
    for (const tab of ['Overview', 'Breakdown', 'Quality', 'Teams', 'AI']) {
      await click(tab)
      for (const theme of ['light', 'dark']) {
        await evaluate(`document.documentElement.dataset.theme = '${theme}'`)
        assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), `${width}px ${theme} ${tab} overflow`)
        assert.equal(
          await evaluate(`getComputedStyle(document.querySelector('.analytics-section')).backgroundColor`),
          theme === 'dark' ? 'rgb(16, 23, 30)' : 'rgb(255, 255, 255)',
        )
      }
    }
  }
  console.log('PASS: analytics tablet/mobile layout and light/dark surfaces')
  fixture.mode = 'empty'
  await revalidatePage(evaluate)
  for (const [tab, texts] of [
    ['Teams', ['There are no active teams.', 'There are no active specialties.']],
    ['AI', ['No votes in this period', 'No thumbs down in this period.', 'None used the search']],
    ['Quality', ['Not enough data', 'No help article activity in this period.']],
    ['Breakdown', ['Nothing in this period, and nothing open now.']],
    ['Overview', ['No tickets were created in this period.']],
  ]) {
    await click(tab)
    for (const text of texts) await waitText(text)
    assert(!await evaluate(`document.querySelector('.analytics-page').textContent.includes('NaN')`))
  }
  await click('Breakdown')
  fixture.mode = 'failure'
  await revalidatePage(evaluate)
  await waitText('Analytics temporarily unavailable')
  fixture.mode = 'full'
  await click('Try again')
  await waitText('VPN (90 days)')
  console.log('PASS: analytics empty periods, missing tags/specialties/durations, request failure and retry')

  setUser('SUPER_ADMIN')
  const ticketRequests = fixture.ranges.length
  await navigate('/analytics?tab=overview&days=90')
  await waitText('AI analytics')
  await waitText('Printer has no toner')
  await waitText('their numbers cover the last 60 days only')
  assert(await evaluate(`!!document.querySelector('nav a[href="/analytics"]')`))
  assert(!await evaluate(`!!document.querySelector('[aria-label="Analytics sections"]')`), 'the super admin has no ticket tabs')
  assert.equal(fixture.ranges.length, ticketRequests, 'the super admin never asks for ticket numbers')
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.analytics-page a')].map(a => a.getAttribute('href'))`), ['/admin/company-knowledge#upload', '/admin/tickets/143', '/admin/company-knowledge#upload'])
  await evaluate(`(() => { window.savedCsv = ''; const make = URL.createObjectURL; URL.createObjectURL = (blob) => { blob.text().then((text) => { window.savedCsv = text }); return make(blob) } })()`)
  await click('Download CSV')
  for (let i = 0; i < 40 && !await evaluate('!!window.savedCsv'); i++) await delay(50)
  assert(await evaluate(`window.savedCsv.includes('#143,Printer has no toner') && !window.savedCsv.includes('Open now')`), 'the CSV holds the AI part only')
  await evaluate(`document.querySelector('[aria-label="Dismiss: Printer has no toner"]').click()`)
  await waitText('Ticket dismissed from this list')
  await waitText('Nothing in this period')
  console.log('PASS: the super admin sees and downloads only the AI part, uploads a document or dismisses')

  for (const role of ['EMPLOYEE', 'AGENT', 'ADMIN']) {
    setUser(role)
    const before = fixture.ranges.length + fixture.aiRanges.length
    await navigate('/analytics')
    await waitText('This page is not available for your account')
    assert.equal(
      await evaluate(
        `document.querySelectorAll('nav a[href="/analytics"]').length`,
      ),
      0,
    )
    assert.equal(
      fixture.ranges.length + fixture.aiRanges.length,
      before,
      `${role} must not request aggregates`,
    )
  }
  assert.deepEqual(browserErrors, [])
  console.log(
    'PASS: employees, agents and admins denied direct route, no Analytics navigation/API calls; no runtime/console errors',
  )
}
