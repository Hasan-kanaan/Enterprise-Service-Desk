import assert from 'node:assert/strict'

/** Agent writes, manager reviews and publishes, versions are kept, readers see only live text. */
export async function helpBrowser({ fixture, navigate, waitText, evaluate, click, fill, setUser }) {
  const until = async (check, label) => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error(`Timed out: ${label}`)
  }
  setUser('AGENT', 31)
  await navigate('/help')
  await waitText('Write, review and publish guides')
  await click('New article')
  await waitText('New article')
  await fill('[aria-label="Article title"]', 'Connect to the VPN from home')
  await fill('[aria-label="Article text"]', 'Open the VPN client.\n\n- Sign in\n- Approve the prompt')
  await click('Create draft')
  await waitText('Version history')
  const article = fixture.articles.at(-1)
  assert.equal(article.status, 'DRAFT')
  assert(await evaluate(`document.querySelectorAll('.article-body li').length === 2`), 'bullets render as a list')
  assert(!await evaluate(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Publish')`), 'agents cannot publish')
  await click('Send for review')
  await waitText('Waiting for a manager to review')
  assert.equal(article.status, 'IN_REVIEW')

  setUser('MANAGER', 20)
  await navigate('/help?status=IN_REVIEW')
  await waitText('Connect to the VPN from home')
  await navigate(`/help/${article.id}`)
  await click('Request changes')
  await fill('[aria-label="Requested changes"]', 'Mention MFA')
  await click('Send back')
  await until(() => article.status === 'DRAFT', 'changes requested')

  setUser('AGENT', 31)
  await navigate(`/help/${article.id}`)
  await waitText('Changes requested:')
  await waitText('Mention MFA')
  await click('Edit')
  await until(() => evaluate(`document.querySelector('[aria-label="Article text"]')?.value.startsWith('Open the VPN client.')`), 'editor loaded')
  await fill('[aria-label="Article text"]', 'Open the VPN client.\n\n- Sign in\n- Approve the MFA prompt')
  await click('Save new version')
  await waitText('Version 2')
  await click('Send for review')

  setUser('MANAGER', 20)
  await navigate(`/help/${article.id}`)
  await click('Publish')
  await until(() => article.status === 'PUBLISHED', 'published')
  await waitText('Version history')
  await click('View version 1')
  await waitText('Approve the prompt')
  await evaluate(`document.querySelector('dialog [aria-label="Close"], dialog button')?.click()`)

  setUser('EMPLOYEE', 10)
  await navigate('/help')
  await waitText('Guides for common questions')
  await fill('[aria-label="Search help articles"]', 'vpn')
  await until(() => evaluate(`!!document.querySelector('.help-list a')`), 'search results')
  await evaluate(`[...document.querySelectorAll('.help-list a')].find(a => a.textContent.includes('Connect to the VPN from home')).click()`)
  await waitText('Approve the MFA prompt')
  assert(!await evaluate(`document.body.textContent.includes('Version history')`), 'readers see no workflow')
  console.log('PASS: help article draft, review with requested changes, publish, version history and reader view')
}
