import assert from 'node:assert/strict'

export const storageAuditScript = `(() => {
  window.__storageWrites = [];
  const original = Storage.prototype.setItem;
  Storage.prototype.setItem = function(key, value) {
    window.__storageWrites.push({ key: String(key), value: String(value), session: this === sessionStorage });
    return original.call(this, key, value);
  };
})()`

export async function assertPrivateStorage(evaluate) {
  const storage = await evaluate(`(async () => ({
    local: Object.entries(localStorage), session: Object.entries(sessionStorage),
    writes: window.__storageWrites ?? [], cookie: document.cookie,
    databases: indexedDB.databases ? (await indexedDB.databases()).map(db => db.name) : [],
    caches: await caches.keys()
  }))()`)
  // The only session key: the unsent new-request draft (gone with the tab).
  for (const [key, value] of storage.session) {
    if (key === 'service-desk:last-user') assert.match(value, /^\d+$/)
    else assertRequestDraft(key, value)
  }
  assert.deepEqual(storage.databases, [])
  assert.deepEqual(storage.caches, [])
  assert(!/refresh|access|opaque-/i.test(storage.cookie))
  for (const { key, value, session } of [
    ...storage.local.map(([key, value]) => ({ key, value })), ...storage.writes,
  ]) {
    if (session && key === 'service-desk:last-user') { assert.match(value, /^\d+$/); continue }
    if (session) { assertRequestDraft(key, value); continue }
    if (key === 'kino-theme') { assert(['light', 'dark'].includes(value)); continue }
    if (key === 'service-desk:auth:v1:probe') { assert.equal(value, '1'); continue }
    assert.equal(key, 'service-desk:auth:v1', 'No unapproved durable application keys')
    const fence = JSON.parse(value)
    assert.match(fence.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert(['session', 'out', 'pending', 'network'].includes(fence.kind))
    assert.equal(fence.v, 2)
    if ('reason' in fence) assert(fence.kind === 'out' && ['leaving', 'left'].includes(fence.reason))
    assert.deepEqual(Object.keys(fence).filter(name => name !== 'reason' && !(fence.reason === 'leaving' && name === 'until')).sort(), (fence.kind === 'network' ? ['id', 'kind', 'until', 'v'] : ['id', 'kind', 'v']))
    if (fence.kind === 'network' || 'until' in fence) assert(Number.isSafeInteger(fence.until))
  }
}

function assertRequestDraft(key, value) {
  assert.equal(key, 'requestDraft', 'Only the request draft may use sessionStorage')
  const draft = JSON.parse(value)
  assert.deepEqual(Object.keys(draft).sort(), ['ownerId', 'requestKey', 'values'])
  assert(Number.isSafeInteger(draft.ownerId))
  assert(!/refresh|access-|opaque-|password/i.test(value), 'No credentials in the draft')
}
