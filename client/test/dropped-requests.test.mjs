import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDroppedRequests, droppedRequestsSettled } from './dropped-requests.mjs'

const gone = new Error('{"code":-32602,"message":"Invalid InterceptionId."}')
const paused = { networkId: '1', frameId: 'main' }
const page = (loaderId) => ({ method: 'Page.frameNavigated', params: { frame: { id: 'main', loaderId } } })
const asked = { method: 'Network.requestWillBeSent', params: { requestId: '1', loaderId: 'first' } }
const failed = (canceled) => ({ method: 'Network.loadingFailed', params: { requestId: '1', canceled } })
const watch = (...events) => {
  const dropped = createDroppedRequests({ attempts: 3, wait: 5 })
  events.forEach(dropped.observe)
  return dropped
}

test('accepts a request the browser says was cancelled', async () => {
  assert.equal(await watch(page('first'), asked, failed(true)).wasDropped(paused, gone), true)
})

test('accepts a request whose page is gone', async () => {
  assert.equal(await watch(page('first'), asked, page('second')).wasDropped(paused, gone), true)
})

test('waits for a confirmation that comes a moment later', async () => {
  const dropped = watch(page('first'), asked)
  const answer = dropped.wasDropped(paused, gone)
  dropped.observe(failed(true))
  assert.equal(await answer, true)
})

test('reports a request that is still wanted, failed by itself or is unknown', async () => {
  assert.equal(await watch(page('first'), asked).wasDropped(paused, gone), false)
  assert.equal(await watch(page('first'), asked, failed(false)).wasDropped(paused, gone), false)
  assert.equal(await watch(page('first')).wasDropped(paused, gone), false)
  assert.equal(await watch(page('first'), asked, page('second')).wasDropped({ frameId: 'main' }, gone), false)
})

test('accepts a live-update poll, which its own client cancels and repeats', async () => {
  const poll = { request: { url: 'http://localhost:8000/socket.io/?EIO=4&transport=polling' } }
  assert.equal(await watch(page('first')).wasDropped(poll, gone), true)
  assert.equal(await watch(page('first')).wasDropped(poll, new Error('No mock for GET /x')), false)
})

test('reports any other error, even for a cancelled request', async () => {
  assert.equal(await watch(page('first'), asked, failed(true)).wasDropped(paused, new Error('No mock for GET /x')), false)
})

test('the end of a flow waits until every answer is recorded', async () => {
  const errors = []
  void watch(page('first'), asked).wasDropped(paused, gone).then((dropped) => dropped || errors.push('reported'))
  await droppedRequestsSettled()
  assert.deepEqual(errors, ['reported'])
})
