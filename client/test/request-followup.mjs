import assert from 'node:assert/strict'
export async function requestFollowup(c) {
  const { send, evaluate, navigate, waitText, click, fill, checkLabel, toggleChip, chipPressed, selectAttachment, tickets, options, browserErrors, original, setCycles } = c
  const checked = label => evaluate(`[...document.querySelectorAll('label')].find(el => el.textContent.trim() === ${JSON.stringify(label)}).querySelector('input').checked`)
  const value = id => evaluate(`document.querySelector('#ticket-${id}').value`)
  options.requesterDefaults = { regionId: 2, departmentId: 3 }
  options.regions.push({ id: 12, name: 'Other region' })
  options.departments.push({ id: 13, name: 'Other department' })
  await navigate('/tickets/new'); await waitText('Drop files here or choose files')
  assert(await chipPressed('Beirut')); assert(await chipPressed('Operations'))
  // Requesters do not set priority: the support team does.
  assert(!await evaluate(`document.querySelector('#ticket-priority') !== null`))
  await waitText('Support sets the priority after reviewing your request.')
  await evaluate(`document.querySelector('.optional-fields').open = true`)
  await waitText('Tags are optional labels that help describe and organize the request.')
  await waitText('They do not determine who can access or work the ticket.')
  await waitText('No files selected')
  assert(await evaluate(`document.querySelector('input[type=file]').hidden && document.querySelector('input[type=file]').multiple`), 'the native input is hidden')
  const dropZone = `document.querySelector('[data-slot=attachment-picker] button')`
  assert.equal(await evaluate(`${dropZone}.textContent.includes('Drop files here or choose files') && ${dropZone}.textContent.includes('Up to 5 files · 60 MB total · images, documents, logs or video')`), true)
  assert.equal(await evaluate(`document.querySelector('[data-slot=attachment-picker]').getAttribute('role') === 'group' && document.getElementById(document.querySelector('[data-slot=attachment-picker]').getAttribute('aria-labelledby')).textContent === 'Attachments'`), true, 'the picker is a labelled group')
  assert(!await evaluate(`${dropZone}.textContent.includes('PNG')`), 'the full type list is kept for the error message')
  await send('Page.bringToFront')
  await send('Page.setInterceptFileChooserDialog', { enabled: true })
  await evaluate(`${dropZone}.focus()`)
  assert.equal(await evaluate(`getComputedStyle(${dropZone}).outlineStyle`), 'solid')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(c.fileDialogs(), 1, 'Space opens the native multiple-file chooser')
  await send('Page.setInterceptFileChooserDialog', { enabled: false })
  await selectAttachment('input[type=file]', 'draft.txt'); await waitText('1 file selected')
  assert(await evaluate(`[...document.querySelectorAll('[aria-label="Selected files"] li')].some(li => li.textContent.includes('draft.txt') && li.textContent.includes('12 B'))`), 'chosen file listed with its size')
  await evaluate(`document.querySelector('[aria-label="Remove draft.txt"]').click()`); await waitText('No files selected')
  assert(!await evaluate(`document.querySelector('[aria-label="Selected files"]') !== null`), 'removed file leaves the list')
  await evaluate(`(() => { const t = new DataTransfer(); t.items.add(new File(['ok'], 'dropped.txt', { type: 'text/plain' })); const zone = ${dropZone}; for (const type of ['dragenter', 'dragover', 'drop']) zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: t })) })()`)
  await waitText('1 file selected: dropped.txt')
  await evaluate(`document.querySelector('[aria-label="Remove dropped.txt"]').click()`); await waitText('No files selected')
  await selectAttachment('input[type=file]', 'draft.txt'); await waitText('1 file selected')
  await evaluate(`(() => { const el=document.querySelector('input[type=file]'); const t=new DataTransfer(); for(const name of ['two.txt','three.txt']) t.items.add(new File(['ok'],name,{type:'text/plain'})); el.files=t.files; el.dispatchEvent(new Event('change',{bubbles:true})); })()`)
  await waitText('3 files selected')
  await evaluate(`(() => { const el=document.querySelector('input[type=file]'); const t=new DataTransfer(); for(let i=0;i<3;i++) t.items.add(new File(['ok'],i+'.txt',{type:'text/plain'})); el.files=t.files; el.dispatchEvent(new Event('change',{bubbles:true})); })()`)
  await waitText('Choose at most 5 files.')
  await evaluate(`document.querySelector('[aria-label="Remove two.txt"]').click()`); await evaluate(`document.querySelector('[aria-label="Remove three.txt"]').click()`)
  await evaluate(`(() => { const el=document.querySelector('input[type=file]'); const t=new DataTransfer(); t.items.add(new File([new Uint8Array(12*1024*1024+1)],'big.txt',{type:'text/plain'})); el.files=t.files; el.dispatchEvent(new Event('change',{bubbles:true})); })()`)
  await waitText('big.txt is too large. Each file must be at most 12 MiB, or 30 MiB for video.')
  await selectAttachment('input[type=file]', 'bad.exe'); await waitText('bad.exe is not a supported file type. Use PNG, JPEG, WebP, PDF, TXT, LOG, JSON, CSV, MP4 or WebM.')
  await evaluate(`(() => { const el=document.querySelector('input[type=file]'); const t=new DataTransfer(); t.items.add(new File([new Uint8Array(30*1024*1024+1)],'large.mp4',{type:'video/mp4'})); el.files=t.files; el.dispatchEvent(new Event('change',{bubbles:true})); })()`)
  await waitText('large.mp4 is too large. Each file must be at most 12 MiB, or 30 MiB for video.')
  await evaluate(`(() => { const el=document.querySelector('input[type=file]'); const t=new DataTransfer(); for (const name of ['first.mp4','second.webm']) t.items.add(new File([new Uint8Array(30*1024*1024)],name,{type:name.endsWith('mp4')?'video/mp4':'video/webm'})); t.items.add(new File([new Uint8Array(1024)],'extra.txt',{type:'text/plain'})); el.files=t.files; el.dispatchEvent(new Event('change',{bubbles:true})); })()`)
  await waitText('Attachments must total at most 60 MiB.')
  assert(await evaluate(`document.querySelector('input[type=file]').accept.includes('.mp4') && document.querySelector('input[type=file]').accept.includes('.webm')`))

  await fill('#ticket-title', 'Draft request'); await fill('#ticket-description', 'Private draft description')
  await fill('#ticket-category', '4'); await checkLabel('VPN')
  await toggleChip('Beirut'); assert(!await chipPressed('Beirut'))
  await toggleChip('Other region'); await toggleChip('Beirut')
  await toggleChip('Other department'); await toggleChip('All departments')
  assert(!await evaluate(`[...document.querySelectorAll('button[aria-pressed]')].some(el => el.textContent.trim() === 'Operations')`), 'all departments hides the single departments')
  await click('Cancel'); await waitText('My Requests'); await click('New request'); await waitText('Drop files here or choose files')
  assert.equal(await value('title'), 'Draft request'); assert.equal(await value('description'), 'Private draft description')
  assert.equal(await value('category'), '4')
  assert(await checked('VPN')); assert(await chipPressed('Beirut')); assert(await chipPressed('Other region')); assert(await chipPressed('All departments'))
  await toggleChip('All departments'); assert(await chipPressed('Operations')); assert(await chipPressed('Other department'))
  await toggleChip('All regions'); await click('Cancel'); await click('New request'); await waitText('Drop files here or choose files'); assert(await chipPressed('All regions'))
  await toggleChip('All regions'); await toggleChip('Other region'); await toggleChip('Other department')
  await waitText('No files selected'); assert(!await evaluate(`document.querySelector('[aria-label="Remove draft.txt"]') !== null`))
  for (const theme of ['light','dark']) {
    await evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`)
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false })
  await click('Submit request'); await waitText('Submission response interrupted')
  await click('Cancel'); await click('New request'); await waitText('A submission was previously attempted.')
  await click('Submit request'); await waitText('#142 · Opened'); assert.equal(tickets.length, 1)
  await click('My Requests'); await click('New request'); await waitText('Drop files here or choose files')
  assert.equal(await value('title'), '')
  assert(await chipPressed('Beirut')); assert(await chipPressed('Operations'))
  for (const defaults of [{ regionId: null, departmentId: null }, { regionId: 999, departmentId: 999 }]) {
    options.requesterDefaults = defaults
    await navigate('/tickets/new'); await waitText('Drop files here or choose files')
    assert(!await chipPressed('Beirut')); assert(!await chipPressed('Operations'))
  }
  const ticket=tickets[0]; const cycle=original(ticket.id); setCycles([cycle]); ticket.currentCycle=cycle
  for (const status of ['NEW','ASSIGNED','IN_PROGRESS','WAITING_FOR_EMPLOYEE','BLOCKED','RESOLVED','CLOSED','CANCELLED']) {
    ticket.status=status
    await navigate('/tickets/142'); await waitText('#142 · Opened')
    const editable=await evaluate(`[...document.querySelectorAll('button')].some(el => el.textContent.trim()==='Edit details')`)
    assert.equal(editable,['NEW','ASSIGNED'].includes(status))
    if (['IN_PROGRESS','WAITING_FOR_EMPLOYEE','BLOCKED'].includes(status)) {
      await waitText('Support work has started.'); await waitText('Send message')
    }
  }
  ticket.status='ASSIGNED'; await navigate('/tickets/142'); await waitText('Edit details'); await click('Edit details')
  await fill('#ticket-description','Unsaved information to copy'); ticket.status='IN_PROGRESS'
  await click('Save changes'); await waitText('Copy your text and send it in the')
  assert.equal(await value('description'),'Unsaved information to copy')
  assert.equal(ticket.description,'Private draft description')
  await click('Close editor'); await waitText('Support work has started.')
  assert.deepEqual(browserErrors, [])
  console.log('PASS: guidance, picker limits/focus/drop/remove/mobile/themes, scope chips, SPA draft selections/files, idempotent navigation retry, successful clearing, active-only home defaults and requester lifecycle/stale edit')
}
