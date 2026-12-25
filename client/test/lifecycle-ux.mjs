import { submitDialog } from './submit-dialog.mjs'
import assert from 'node:assert/strict'

export async function lifecycleUxChecks({ accounts, catalogs, specialtyLinks, navigate, click, fill, evaluate, waitText, until, send, requests }) {
  for (const account of accounts.filter(account => [3, 4, 6].includes(account.id))) account.activatedAt = null
  const agent = accounts.find(a => a.id === 4)
  const rowAction = async (id, label) => {
    await evaluate(`(() => { const row = document.querySelector('[data-account-id="${id}"]'); row.querySelector('.action-menu-trigger').click(); [...row.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}).click() })()`)
  }
  const dialogText = () => evaluate('document.querySelector("dialog").innerText')
  const openSpecialties = async () => {
    await navigate('/admin/accounts')
    await waitText(agent.displayName)
    await rowAction(agent.id, 'Manage specialties')
    await waitText('These give no rights on tickets.')
  }
  const addDisabled = () => evaluate('[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Add specialty").disabled')
  for (const scheme of ['light', 'dark']) {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
    await send('Emulation.setDeviceMetricsOverride', { width: scheme === 'dark' ? 320 : 1440, height: 900, deviceScaleFactor: 1, mobile: scheme === 'dark' })
    await navigate('/admin/accounts')
    await waitText(agent.displayName)
    await until(() => evaluate(`document.documentElement.dataset.theme === '${scheme}'`), 'theme')
    for (const [id, heading, fragment] of [[4, 'Leaving the agent role', 'They leave their teams.'], [6, 'Leaving the manager role', 'The tickets stay with those teams.'], [3, null, 'They’re signed out and must sign in again.']]) {
      await rowAction(id, 'Change role')
      await fill('[aria-label="New role"]', id === 3 ? 'AGENT' : 'EMPLOYEE')
      const text = await dialogText()
      assert(text.includes(fragment))
      assert.equal(await evaluate('document.querySelectorAll("dialog [data-tone=warning]").length'), heading ? 1 : 0)
      if (heading) assert(text.includes(heading))
      assert(text.includes('The link they have stops working, so send a new one after this.'))
      assert(!/backend may|automatically sends/i.test(text))
      assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
      await click('Cancel')
    }
    for (const [id, fragment] of [[4, 'They keep their teams, specialties and finished subtasks.'], [6, 'They stop managing their teams. The tickets stay with those teams.'], [3, 'Unused activation and reset links stop working.']]) {
      assert(await evaluate(`document.querySelector('[data-account-id="${id}"] .account-deactivate') !== null`))
      assert(await evaluate(`(() => {
        const button = document.querySelector('[data-account-id="${id}"] .account-deactivate');
        const routine = [...button.parentElement.querySelectorAll('button')].find(b => b.textContent.trim() === 'Edit account');
        return getComputedStyle(button).color !== getComputedStyle(routine).color && getComputedStyle(button).fontWeight === '600';
      })()`), 'deactivation has distinct visual treatment')
      await rowAction(id, 'Deactivate')
      const text = (await dialogText()).replace(/\s+/g, ' ')
      assert(text.includes(fragment))
      assert(!/backend may/i.test(text))
      assert(await evaluate('document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth'))
      await click('Cancel')
    }
    // Admin and root rows: the menu only views line managers; no account action is offered.
    for (const id of [1, 2])
      assert.deepEqual(
        await evaluate(`[...document.querySelectorAll('[data-account-id="${id}"] .directory-actions [popover] button')].map(b => b.textContent.trim())`),
        ['Line managers'],
        'Admin cannot manage Admin/root',
      )
  }
  await openSpecialties()
  assert(await addDisabled())
  await waitText('They must activate their account before you add specialties.')
  agent.status = 'INACTIVE'
  await openSpecialties()
  assert(await addDisabled())
  await waitText('Activate this account before adding specialties.')
  agent.activatedAt = new Date().toISOString()
  await openSpecialties()
  assert(await addDisabled())
  agent.status = 'ACTIVE'
  catalogs.specialties.push({ id: 901, name: 'Archived fixture specialty', archivedAt: new Date().toISOString() })
  await openSpecialties()
  assert.equal(await addDisabled(), false)
  assert(!(await evaluate('document.body.innerText')).includes('before adding specialties'))
  await click('Add specialty')
  assert.deepEqual(await evaluate('[...document.querySelector("select[aria-label=Specialty]").options].map(o => o.value)'), ['', '1'])
  await fill('[aria-label="Specialty"]', '1')
  await submitDialog(evaluate)
  await waitText('Specialty added')
  await waitText('Every active specialty is already added.')
  assert(await addDisabled())
  assert.deepEqual(specialtyLinks.get('agents/4'), [1])
  agent.role = 'EMPLOYEE'
  await openSpecialties()
  await waitText('Networking')
  await waitText('Only active agents can get new specialties.')
  assert(await addDisabled())
  await evaluate(`document.querySelector('.specialty-links [aria-label^="Remove "]').click()`)
  await submitDialog(evaluate)
  await waitText('No specialties yet')
  assert.deepEqual(specialtyLinks.get('agents/4'), [])
  assert(requests.includes('DELETE /organization/agents/4/specialties/1'))
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  await send('Emulation.setEmulatedMedia', { features: [] })
  console.log('PASS: pending role guidance, contextual role/deactivation consequences, authority boundaries, specialty eligibility/add/remove/retention/empty choices, light/dark/mobile')
}
