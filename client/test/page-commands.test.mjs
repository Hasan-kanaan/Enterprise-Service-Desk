import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pageCommands } from './page-commands.mjs'

function fakePage() {
  const page = new EventTarget()
  page.sent = []
  page.send = (text) => page.sent.push(JSON.parse(text))
  page.answer = (data) => page.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }))
  return page
}

test('answers reach the command they belong to', async () => {
  const page = fakePage()
  const send = pageCommands(page)
  const [first, second] = [send('A'), send('B')]
  page.answer({ id: page.sent[1].id, result: 'b' })
  page.answer({ id: page.sent[0].id, error: { message: 'refused' } })
  assert.equal(await second, 'b')
  await assert.rejects(first, /refused/)
})

test('a page that never answers does not wait forever', async () => {
  await assert.rejects(pageCommands(fakePage(), 20)('Runtime.evaluate', { expression: 'lost()' }), /No answer.*lost\(\)/)
})

test('a page that closes ends every open command', async () => {
  const page = fakePage()
  const open = pageCommands(page)('Page.close')
  page.dispatchEvent(new Event('close'))
  await assert.rejects(open, /closed before it answered: Page.close/)
})
