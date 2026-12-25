import assert from 'node:assert/strict'
import test from 'node:test'
import { assigneeText, requesterStatus } from '../src/lib/ticket-assignee.ts'

const ticket = (own) => ({ assignedAgentId: null, assignedTeamId: null, ...own })
const agent = { assignedAgentId: 31, assignedAgent: { id: 31, displayName: 'Ali' } }
const team = { assignedTeamId: 8, assignedTeam: { id: 8, name: 'Network support' } }

test('names the agent, else the team, else nobody', () => {
  assert.equal(assigneeText(ticket({ ...agent, ...team }), 1), 'Ali')
  assert.equal(assigneeText(ticket(team), 1), 'Network support')
  assert.equal(assigneeText(ticket({}), 1), null)
})

test('says You for the person signed in', () => {
  assert.equal(assigneeText(ticket({ ...agent, ...team }), 31), 'You')
  assert.equal(assigneeText(ticket({ ...agent, isCurrentCollaborator: true }), 1), 'You help on it')
})

test('an anonymized ticket shows its team and no person', () => {
  assert.equal(assigneeText(ticket({ ...team, assignedAgent: null }), 31), 'Network support')
})

test('a missing name never becomes an id', () => {
  assert.equal(assigneeText(ticket({ assignedAgentId: 31, assignedAgent: null }), 1), 'An agent')
  assert.equal(assigneeText(ticket({ assignedTeamId: 8 }), 1), 'Team, no agent yet')
})

test('a merged request shows how far the shared work is', () => {
  const merged = (status, main) => requesterStatus({ status, handledTogether: main && { status: main, since: '2026-12-23T10:00:00.000Z' } })
  assert.equal(merged('NEW', null), 'NEW')
  assert.equal(merged('NEW', 'IN_PROGRESS'), 'IN_PROGRESS')
  assert.equal(merged('NEW', 'BLOCKED'), 'BLOCKED')
  assert.equal(merged('IN_PROGRESS', 'WAITING_FOR_EMPLOYEE'), 'IN_PROGRESS')
  assert.equal(merged('CLOSED', 'RESOLVED'), 'CLOSED')
})
