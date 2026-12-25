// Every audit action the server records reads as a sentence, never as its
// raw code (QA m21: legal_hold.placed, data.export_requested, user.erased...).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { actionGroups, describeAuditEvent, fieldLabel, formatAuditValue } from '../src/services/audit.service.ts'

const serverSource = resolve(import.meta.dirname, '../../server/src')

function serverActions() {
  const actions = new Set()
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts'))
        for (const match of readFileSync(path, 'utf8').matchAll(/action:\s*'([a-z_]+\.[a-z_]+)'/g)) actions.add(match[1])
    }
  }
  walk(serverSource)
  return [...actions]
}

test('every recorded audit action has wording', () => {
  const actions = serverActions()
  assert(actions.length > 40, 'found the server actions')
  for (const action of actions) {
    const sentence = describeAuditEvent({ action, actorName: 'Sam', entityLabel: 'Thing', entityId: '1' })
    assert(!sentence.includes(action), `${action} reads as: ${sentence}`)
  }
})

test('every action group can be filtered', () => {
  const groups = new Set(actionGroups.map((group) => group.value))
  for (const action of serverActions()) assert(groups.has(action.split('.')[0]), `no filter option for ${action}`)
})

test('system events read on their own', () => {
  assert.equal(describeAuditEvent({ action: 'retention.run', actorName: null, entityLabel: 'Retention run' }), 'The daily data retention clean-up ran')
  assert.equal(describeAuditEvent({ action: 'legal_hold.placed', actorName: 'Sam', entityLabel: 'Ticket #4' }), 'Sam placed a legal hold on Ticket #4')
  assert.equal(
    describeAuditEvent({ action: 'ticket.duplicate_watcher_removed', actorName: null, entityLabel: '#4' }),
    'A server clean-up removed a follower added by a duplicate link from ticket #4',
  )
})

test('entries from before teams had several managers stay readable', () => {
  const read = (action) => describeAuditEvent({ action, actorName: 'Sam', entityLabel: 'Network', entityId: '1' })
  assert.equal(read('team.lead_assigned'), 'Sam assigned a team lead to Network')
  assert.equal(read('team.lead_removed'), 'Sam removed the team lead of Network')
  assert.equal(read('team.manager_assigned'), 'Sam added a manager to Network')
  assert.equal(read('team.manager_removed'), 'Sam removed a manager from Network')
})

test('status values read as words', () => {
  assert.equal(formatAuditValue('READY_FOR_REVIEW', 'status'), 'Ready for review')
  assert.equal(formatAuditValue('REJECTED', 'status'), 'Rejected')
  assert.equal(formatAuditValue('EVERYONE', 'audience'), 'Everyone')
  // A name in capitals stays as written.
  assert.equal(formatAuditValue('EMEA', 'name'), 'EMEA')
})

test('detail names read as words', () => {
  assert.equal(fieldLabel('failuresInARow'), 'Failures in a row')
  assert.equal(fieldLabel('otherSessionsSignedOut'), 'Other sessions signed out')
  assert.equal(fieldLabel('mfaRequired'), 'MFA required')
  assert.equal(fieldLabel('formVersion'), 'Form version')
})
