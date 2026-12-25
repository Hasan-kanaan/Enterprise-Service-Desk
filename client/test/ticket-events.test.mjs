import assert from 'node:assert/strict'
import test from 'node:test'
import { eventText } from '../src/lib/ticket-events.ts'

const adam = { id: 1, displayName: 'Adam' }
const mona = { id: 2, displayName: 'Mona' }
const network = { id: 8, name: 'Network' }
const security = { id: 9, name: 'Security' }
const text = (own) =>
  eventText({ id: 1, createdAt: '', kind: 'CHANGED', reason: null, changedBy: null, subtask: null, status: null, priority: null, team: null, agent: null, mergedInto: null, ...own })

test('a team change', () => {
  assert.equal(text({ changedBy: mona, team: { from: network, to: security } }), 'Mona moved it from Network to Security')
  assert.equal(text({ team: { from: null, to: network } }), 'The app gave it to Network')
  assert.equal(text({ changedBy: mona, team: { from: network, to: security }, agent: { from: adam, to: null }, status: { from: 'IN_PROGRESS', to: 'NEW' } }), 'Mona moved it from Network to Security')
  assert.equal(text({ changedBy: mona, team: { from: network, to: null } }), 'Mona took it out of Network, so it has no team')
})

test('taking and giving', () => {
  assert.equal(text({ changedBy: adam, agent: { from: null, to: adam }, status: { from: 'NEW', to: 'ASSIGNED' } }), 'Adam took it')
  assert.equal(text({ changedBy: adam, team: { from: null, to: network }, agent: { from: null, to: adam } }), 'Adam took it for Network')
  assert.equal(text({ changedBy: adam, team: { from: security, to: network }, agent: { from: null, to: adam } }), 'Adam took it and moved it from Security to Network')
  assert.equal(text({ changedBy: mona, agent: { from: adam, to: { id: 3, displayName: 'Omar' } } }), 'Mona gave it to Omar instead of Adam')
  assert.equal(text({ changedBy: mona, agent: { from: adam, to: null }, status: { from: 'ASSIGNED', to: 'NEW' } }), 'Mona took it from Adam')
  assert.equal(text({ changedBy: adam, agent: { from: adam, to: null } }), 'Adam gave it back to the team')
})

test('status, priority and merging', () => {
  assert.equal(text({ changedBy: mona, priority: { from: 'MEDIUM', to: 'HIGH' } }), 'Mona changed the priority from Medium to High')
  assert.equal(text({ changedBy: adam, status: { from: 'RESOLVED', to: 'IN_PROGRESS' } }), 'Adam reopened it')
  assert.equal(text({ changedBy: adam, status: { from: 'BLOCKED', to: 'IN_PROGRESS' } }), 'Adam continued it')
  assert.equal(text({ status: { from: 'RESOLVED', to: 'CLOSED' } }), 'The app closed it')
  assert.equal(text({ status: { from: 'PENDING_APPROVAL', to: 'NEW' }, team: { from: null, to: network } }), 'The approval is done, and the app gave it to Network')
  assert.equal(text({ changedBy: adam, mergedInto: { from: null, to: { id: 12, title: 'VPN' } } }), 'Adam merged it into #12')
  assert.equal(text({ mergedInto: { from: { id: 12, title: 'VPN' }, to: null }, agent: { from: adam, to: null }, status: { from: 'ASSIGNED', to: 'NEW' } }), 'The app separated it from #12 and took it from Adam')
})

test('subtasks are named', () => {
  const subtask = { id: 5, title: 'Check firewall' }
  assert.equal(text({ kind: 'SUBTASK_CREATED', changedBy: adam, subtask, status: { from: null, to: 'TODO' }, team: { from: null, to: security } }), 'Adam created the subtask “Check firewall” for Security')
  assert.equal(text({ changedBy: mona, subtask, status: { from: 'IN_PROGRESS', to: 'COMPLETED' } }), 'Mona finished the subtask “Check firewall”')
  assert.equal(text({ changedBy: mona, subtask, status: { from: 'COMPLETED', to: 'IN_PROGRESS' } }), 'Mona reopened the subtask “Check firewall”')
  assert.equal(text({ changedBy: mona, subtask, agent: { from: null, to: mona } }), 'Mona took the subtask “Check firewall”')
})

test('every event names someone and something', () => {
  assert.equal(text({ kind: 'TICKET_CREATED', changedBy: adam, status: { from: null, to: 'NEW' }, team: { from: null, to: network } }), 'Adam sent the request, and the app gave it to Network')
  assert.equal(text({}), 'The app changed it')
})
