import { submitDialog } from './submit-dialog.mjs'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

async function screenshot(send, name) {
  const result = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(tmpdir(), `eds-polish-${name}.png`), Buffer.from(result.data, 'base64'))
}
async function viewport(send, width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 })
}
async function fits(evaluate) {
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'No horizontal page overflow')
}
async function escape(send) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
}
async function drawer({ send, evaluate }) {
  await evaluate(`document.querySelector('[aria-label="Open navigation"]').click()`)
  assert(await evaluate(`document.querySelector('.navigation-drawer').open`))
  for (let i = 0; i < 15; i++) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    assert(await evaluate(`document.activeElement.closest('.navigation-drawer') !== null`), 'Navigation traps keyboard focus')
  }
  await escape(send)
  assert(await evaluate(`!document.querySelector('.navigation-drawer[open]')`))
  assert(await evaluate(`document.activeElement.getAttribute('aria-label') === 'Open navigation'`), 'Escape restores trigger focus')
  await evaluate(`document.querySelector('[aria-label="Open navigation"]').click()`)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 375, y: 150, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 375, y: 150, button: 'left', clickCount: 1 })
  assert(await evaluate(`!document.querySelector('.navigation-drawer[open]')`), 'Backdrop dismisses navigation')
}

export async function requesterPolish(context) {
  const { send, evaluate, navigate, waitText, click, fill, toggleChip, tickets, requests, browserErrors } = context
  await navigate('/tickets'); await waitText('No requests yet')
  await click('New request'); await waitText('Describe the problem')
  await click('Submit request'); await waitText('Enter a title.')
  await fill('#ticket-title', 'VPN disconnects during calls')
  await fill('#ticket-description', 'The connection drops every few minutes when joining a call.')
  await fill('#ticket-category', '4'); await toggleChip('Beirut'); await toggleChip('Operations')
  await viewport(send, 390); await fits(evaluate); await screenshot(send, 'request-form-mobile')
  await click('Submit request'); await waitText('Submission response interrupted')
  assert.equal(await evaluate('[...document.querySelectorAll("[data-sonner-toast][data-type=error]")].filter(el=>el.textContent.includes("Submission response interrupted")).length'),1)
  assert.equal(await evaluate(`document.querySelector('#ticket-title').value`), 'VPN disconnects during calls')
  await click('Submit request'); await waitText('Request #142'); await waitText('Conversation')
  assert.equal(tickets.length, 1, 'Retry preserves creation idempotency')
  await fill('[aria-label="Message content"]', 'Please check the VPN connection.')
  await click('Send message'); await waitText('Please check the VPN connection.')
  await waitText('Message sent')
  assert.equal(await evaluate('[...document.querySelectorAll("[data-sonner-toast][data-type=success]")].filter(el=>el.textContent.includes("Message sent")).length'),1)
  assert(await evaluate(`document.querySelector('.thread-role').textContent === 'Requester'`))
  assert(await evaluate(`!document.querySelector('.communication').parentElement.closest('.panel')`), 'Conversation is a standalone section')
  assert(await evaluate(`document.querySelector('.detail-aside').textContent.includes('Category')`))
  assert(!requests.some(request => request.includes('internal-notes')), 'Requester never fetches internal notes')
  await fits(evaluate); await drawer(context)
  await viewport(send, 1440); await screenshot(send, 'request-detail-desktop')
  tickets[0].status = 'WAITING_FOR_EMPLOYEE'
  await navigate('/tickets/142'); await waitText('Support is waiting for your input')
  assert(await evaluate(`!!document.querySelector('.notice.warning')`))
  tickets[0].status = 'RESOLVED'
  await navigate('/tickets/142'); await waitText('Close ticket'); await waitText('Reopen ticket')
  await click('Close ticket'); await waitText('Confirm closure'); await click('Confirm closure')
  await waitText('This request is closed')
  await navigate('/tickets'); await waitText('VPN disconnects during calls'); await screenshot(send, 'requests-desktop')
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await screenshot(send, 'requests-dark'); await viewport(send, 320); await fits(evaluate)
  assert.deepEqual(browserErrors, [])
  console.log('PASS: requester form validation/retry, standalone thread, metadata, requester-only access, waiting/resolved/closed actions, mobile focus trap/backdrop/Escape, 320px layout and dark mode')
}

export async function administrationPolish(context) {
  const { send, evaluate, navigate, waitText, click, fill, requests, browserErrors } = context
  await navigate('/admin'); await waitText('Administration'); await screenshot(send, 'administration')
  await navigate('/admin/accounts'); await waitText('Employee Eve')
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-account-id="2"] .action-menu button')].map(b => b.textContent.trim())`), ['Line managers'], 'Hierarchy prevents actions on Super Admin: only the read-only line managers')
  await evaluate(`document.querySelector('[data-account-id="3"] .action-menu-trigger').click()`)
  assert(await evaluate(`document.querySelector('[data-account-id="3"] .action-menu').matches(':popover-open')`))
  await escape(send)
  assert(await evaluate(`!document.querySelector(':popover-open')`))
  await screenshot(send, 'accounts-desktop')
  await viewport(send, 390); await fits(evaluate)
  await evaluate(`document.querySelector('[data-account-id="3"] .action-menu-trigger').click()`)
  await click('Edit account'); await waitText('Home Region')
  await fill('[aria-label="Account display name"]', 'Eve Example')
  await fits(evaluate); await screenshot(send, 'account-dialog-mobile')
  await click('Save'); await waitText('Eve Example')
  await drawer(context)
  await navigate('/admin/organization?needsManager=true'); await waitText('Regional help')
  assert(await evaluate(`!!document.querySelector('.team-row.needs-manager')`))
  await fits(evaluate); await screenshot(send, 'organization-mobile')
  await click('Regional help'); await waitText('Members'); await waitText('Managers')
  await fits(evaluate)
  await navigate('/admin/ticket-configuration'); await waitText('Network'); await waitText('VPN')
  await fits(evaluate); await screenshot(send, 'configuration-mobile')
  await viewport(send, 1440); await navigate('/admin/organization'); await waitText('Regional help')
  await screenshot(send, 'organization-desktop')
  assert(!requests.some(request => /\/tickets\/\d/.test(request)), 'Administration does not fetch support tickets')
  assert.deepEqual(browserErrors, [])
  console.log('PASS: account directory, native action popover/Escape, account edit, hierarchy, managerless Teams, Team detail, catalogs and mobile dialogs/navigation')
}

export async function operationsPolish(context) {
  const { send, evaluate, navigate, waitText, click, browserErrors } = context
  await navigate('/work/unassigned'); await waitText('VPN without a team')
  assert(await evaluate(`document.querySelector('.desktop-sidebar [aria-current="page"]').getAttribute('href') === '/work/unassigned'`))
  await evaluate(`document.querySelector('a.ticket-row[href="/work/tickets/142"]').click()`); await waitText('Nobody yet')
  assert(await evaluate(`document.querySelector('.desktop-sidebar a[href="/work/unassigned"]').getAttribute('aria-current') === 'page' && document.querySelector('.back-link').getAttribute('href') === '/work/unassigned'`))
  assert(await evaluate(`document.querySelector('.primary-ticket-actions button:last-of-type').getBoundingClientRect().bottom < innerHeight && [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Take it').length === 1`))
  await viewport(send, 390)
  assert(await evaluate(`document.querySelector('.primary-ticket-actions button:last-of-type').getBoundingClientRect().bottom < innerHeight`))
  await viewport(send, 1440)
  await click('Take it'); await waitText('Which of your teams gets it?')
  await evaluate(`(() => { const team = document.querySelector('[aria-label="Team that gets the ticket"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(team, '8'); team.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await submitDialog(evaluate)
  await waitText('Back to My work')
  assert(await evaluate(`document.querySelector('.back-link').textContent.includes('My work') && document.querySelector('.desktop-sidebar a[href="/work/tickets"]').getAttribute('aria-current') === 'page'`))
  await navigate('/work/tickets/143'); await waitText('Internal notes')
  assert(await evaluate(`!!document.querySelector('.internal-notes')`))
  assert(await evaluate(`document.querySelector('[aria-label="Breadcrumb"]').textContent.includes('Support workspace')`))
  assert(await evaluate(`!Array.from(document.querySelectorAll('button')).some(b => /^Refresh/.test(b.textContent.trim()))`))
  for (const width of [1440, 768, 390]) {
    await viewport(send, width)
    for (const theme of ['light', 'dark']) {
      await evaluate(`document.documentElement.dataset.theme = '${theme}'`)
      await fits(evaluate)
      assert(await evaluate(`parseFloat(getComputedStyle(document.querySelector('.ticket-detail h2')).fontWeight) > parseFloat(getComputedStyle(document.querySelector('.ticket-detail .text-caption')).fontWeight)`))
    }
  }
  await viewport(send, 1440)
  console.log('PASS: Unassigned origin, take it above the fold, My work context after taking, neutral deep link, typography and light/dark desktop/tablet/mobile')
  await evaluate(`document.querySelector('[aria-label="Change team or agent"]').click()`)
  await waitText('Agent in Network support')
  await escape(send)
  await screenshot(send, 'support-desktop')
  await viewport(send, 390); await fits(evaluate); await screenshot(send, 'support-mobile')
  await navigate('/work/subtasks'); await waitText('Subtasks'); await fits(evaluate)
  await navigate('/work-history'); await waitText('Completed VPN verification'); await fits(evaluate)
  await screenshot(send, 'history-mobile')
  assert.deepEqual(browserErrors, [])
  console.log('PASS: active queue navigation, taking a ticket, assignment dialog, internal-note separation, subtasks/history and mobile support detail')
}
