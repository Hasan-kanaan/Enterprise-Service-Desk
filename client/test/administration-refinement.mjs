import { submitDialog } from './submit-dialog.mjs'
import assert from 'node:assert/strict'

export async function administrationRefinementChecks({ teams, navigate, click, fill, evaluate, waitText, until, send, failNext }) {
  const settled = () => until(() => evaluate('!document.querySelector("dialog")'), 'dialog closed')
  const rowAction = async (name, action) => {
    await evaluate(`(() => {
      const row = [...document.querySelectorAll('.admin-row')].find(r => r.textContent.includes(${JSON.stringify(name)}));
      row.querySelector('.action-menu-trigger').click();
      [...row.querySelectorAll('[popover] button')].find(b => b.textContent.trim() === ${JSON.stringify(action)}).click();
    })()`)
  }
  const correctConflict = async (selector, replacement) => {
    const original = await evaluate(`document.querySelector(${JSON.stringify(selector)}).value`)
    failNext('This name is already reserved, including archived records')
    await submitDialog(evaluate)
    await waitText('This name is already reserved')
    assert.equal(await evaluate('document.querySelector("dialog fieldset").disabled'), false)
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector)}).value`), original)
    assert(!(await evaluate('document.querySelector("dialog").innerText')).includes('Reload administration'))
    await fill(selector, replacement)
    // The error was about the old name: it goes once the name changes.
    assert(!(await evaluate('document.querySelector("dialog").innerText')).includes('This name is already reserved'))
    await submitDialog(evaluate)
    await settled()
    await waitText(replacement)
  }
  await navigate('/admin/organization')
  await waitText('Create team')
  for (const [tab, kind] of [['Regions', 'region'], ['Departments', 'department'], ['Specialties', 'specialty']]) {
    await click(tab)
    await click(`Create ${kind}`)
    await fill('[aria-label="Organization name"]', 'Duplicate')
    await correctConflict('[aria-label="Organization name"]', `Fresh ${kind}`)
    await rowAction(`Fresh ${kind}`, 'Rename')
    await fill('[aria-label="Organization name"]', 'Duplicate')
    await correctConflict('[aria-label="Organization name"]', `Renamed ${kind}`)
  }
  await click('Teams')
  await click('Create team')
  await fill('[aria-label="Organization name"]', 'Duplicate')
  await fill('[aria-label="Team coverage"]', 'GLOBAL')
  await correctConflict('[aria-label="Organization name"]', 'Refinement Team')
  const team = teams.find(t => t.name === 'Refinement Team')
  await rowAction(team.name, 'Rename')
  await fill('[aria-label="Organization name"]', 'Duplicate')
  await correctConflict('[aria-label="Organization name"]', 'Refined Team')
  await click('Refined Team')
  await waitText('Change coverage')
  for (const text of ['Members', 'Add members', 'Managers', 'Add manager', 'Team specialties']) await waitText(text)
  await click('Change coverage')
  failNext('A team with this name and coverage already exists')
  await submitDialog(evaluate)
  await waitText('A team with this name and coverage already exists')
  assert.equal(await evaluate('document.querySelector("fieldset").disabled'), false)
  await fill('[aria-label="Team coverage"]', 'REGION')
  await fill('[aria-label="Team region"]', '1')
  await submitDialog(evaluate); await settled()
  await click('Change coverage')
  failNext('Data changed concurrently; reload before retrying')
  await submitDialog(evaluate)
  await waitText('Reload administration')
  assert(await evaluate('document.querySelector("fieldset").disabled'))
  await click('Reload administration'); await settled()

  for (const scheme of ['light', 'dark']) {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
    await send('Emulation.setDeviceMetricsOverride', { width: scheme === 'dark' ? 320 : 1440, height: 900, deviceScaleFactor: 1, mobile: scheme === 'dark' })
    await navigate('/admin/organization')
    await waitText('Refined Team')
    await until(() => evaluate(`document.documentElement.dataset.theme === '${scheme}'`), 'theme')
    const row = '.team-row'
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
    const before = await evaluate(`getComputedStyle(document.querySelector('${row}')).backgroundColor`)
    const point = await evaluate(`(() => { const r = document.querySelector('${row}').getBoundingClientRect(); return { x: r.x + 8, y: r.bottom - 8 } })()`)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    await until(async () => (await evaluate(`getComputedStyle(document.querySelector('${row}')).backgroundColor`)) !== before, 'row hover color')
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('${row}')).cursor`), 'pointer')
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
    await waitText('Change coverage')
    assert.equal(await evaluate('location.pathname'), `/admin/organization/teams/${team.id}`)
    await navigate('/admin/organization'); await waitText('Refined Team')
    await evaluate('document.querySelector(".team-row .action-menu-trigger").focus()')
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) })
    assert(await evaluate('!!document.querySelector(".team-row [popover]:popover-open")'))
    assert.equal(await evaluate('location.pathname'), '/admin/organization')
    await click('Rename'); await waitText('Rename team')
    assert.equal(await evaluate('location.pathname'), '/admin/organization')
    await click('Cancel')
    assert(await evaluate('document.activeElement.matches(".action-menu-trigger")'))
    await rowAction('Refined Team', 'Archive')
    assert.equal(await evaluate('location.pathname'), '/admin/organization')
    await click('Cancel')
    await evaluate('document.querySelector(".team-row-link").focus()')
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".team-row")).outlineStyle'), 'solid')
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) })
    await waitText('Change coverage')
    assert.equal(await evaluate('location.pathname'), `/admin/organization/teams/${team.id}`)
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  }

  // Keep the page focused, as a real active window is: otherwise the first key press
  // focuses the window, which revalidates the list mid-check.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await navigate('/admin/ticket-configuration')
  for (const kind of ['category', 'tag']) {
    await click(`Create ${kind}`)
    await fill('[aria-label="Configuration name"]', 'Duplicate')
    await correctConflict('[aria-label="Configuration name"]', `Fresh ${kind}`)
    // One "⋯" menu per category/tag, named after it.
    assert(await evaluate(`!!document.querySelector('button[aria-label="More options for ${kind} Fresh ${kind}"]')`))
    assert.equal(await evaluate('[...document.querySelectorAll(".catalog-row > button")].filter(b => /Rename|Archive|Reactivate/.test(b.textContent)).length'), 0)
    await rowAction(`Fresh ${kind}`, 'Rename')
    await fill('[aria-label="Configuration name"]', 'Duplicate')
    await correctConflict('[aria-label="Configuration name"]', `Renamed ${kind}`)
    for (const [action, state] of [['Archive', 'Archived'], ['Reactivate', 'Active']]) {
      await rowAction(`Renamed ${kind}`, action)
      await submitDialog(evaluate); await settled(); await waitText(state)
      // The row itself shows the new state once the list has reloaded.
      await until(() => evaluate(`(() => {
        const row = [...document.querySelectorAll('.admin-row')].find(r => r.textContent.includes(${JSON.stringify(`Renamed ${kind}`)}));
        return !!row && row.textContent.includes('Archived') === ${state === 'Archived'};
      })()`), `${kind} ${state.toLowerCase()}`)
    }
    // Wait for the list to settle: no refresh (which makes it inert) for a moment.
    const idle = () => evaluate('!document.querySelector(".refresh-surface[aria-busy=true], [inert]")')
    for (let calm = 0; calm < 3; ) {
      await new Promise((resolve) => setTimeout(resolve, 150))
      calm = (await idle()) ? calm + 1 : 0
    }
    await evaluate(`document.querySelector('button[aria-label="More options for ${kind} Renamed ${kind}"]').focus()`)
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) })
    // Categories list Approval first, then Rename and Archive; tags start at Rename.
    const tab = async (shift = false) => {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, ...(shift ? { modifiers: 8 } : {}) })
    }
    const first = kind === 'category' ? 'Approval' : 'Rename'
    await until(() => evaluate(`document.activeElement.textContent.trim() === ${JSON.stringify(first)}`), 'first action keyboard focus')
    if (kind === 'category') {
      await tab()
      assert.equal(await evaluate('document.activeElement.textContent.trim()'), 'Rename')
    }
    await tab()
    assert.equal(await evaluate('document.activeElement.textContent.trim()'), 'Archive')
    await tab(true)
    assert.equal(await evaluate('document.activeElement.textContent.trim()'), 'Rename')
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) })
    await waitText(`Rename ${kind}`)
    await click('Cancel')
    assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'), `More options for ${kind} Renamed ${kind}`)
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  }
  await send('Emulation.setEmulatedMedia', { features: [] })
  console.log('PASS: editable create/rename/coverage conflicts, stale reload, whole-row Team links and independent actions, configuration menus, keyboard/focus/light/dark/mobile')
}
