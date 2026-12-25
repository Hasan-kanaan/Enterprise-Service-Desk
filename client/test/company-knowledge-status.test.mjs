import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyCompanyKnowledgeStatus,
  companyKnowledgeQueueAhead,
  companyKnowledgeStatusDisplay,
  elapsedProcessingMinutes,
  formatElapsedMinutes,
  formatQueueAhead,
  isCompanyKnowledgeStatusUpdateNotOlder,
  olderPublishedVersion,
} from '../src/company-knowledge-status.ts'

test('presents queue, processing, ready, failed, and terminal statuses correctly', () => {
  const now = Date.parse('2026-01-01T00:02:00.000Z')

  assert.deepEqual(companyKnowledgeStatusDisplay('UPLOADED', null, now), {
    label: 'Waiting in queue',
    processing: false,
    elapsedMinutes: null,
  })
  assert.deepEqual(
    companyKnowledgeStatusDisplay(
      'PROCESSING',
      '2026-01-01T00:00:00.000Z',
      now,
    ),
    {
      label: 'Extracting document text',
      processing: true,
      elapsedMinutes: 2,
    },
  )
  assert.equal(companyKnowledgeStatusDisplay('READY_FOR_REVIEW', null, now).label, 'Ready for review')
  assert.equal(companyKnowledgeStatusDisplay('FAILED', null, now).label, 'Failed')
  assert.equal(companyKnowledgeStatusDisplay('PUBLISHED', null, now).label, 'Approved')
  assert.equal(companyKnowledgeStatusDisplay('REJECTED', null, now).label, 'Rejected')
  assert.equal(companyKnowledgeStatusDisplay('DEACTIVATED', null, now).label, 'Deactivated')
})

test('elapsed minutes derive from the persisted processing start time', () => {
  const startedAt = '2026-01-01T00:00:00.000Z'
  const start = Date.parse(startedAt)

  assert.equal(elapsedProcessingMinutes(startedAt, start + 59_999), 0)
  assert.equal(elapsedProcessingMinutes(startedAt, start + 60_000), 1)
  assert.equal(elapsedProcessingMinutes(startedAt, start - 60_000), 0)
  assert.equal(elapsedProcessingMinutes(null, start), null)
})

test('ignores a stale status update that arrives after a newer REST snapshot', () => {
  const version = {
    id: 12,
    versionNumber: 1,
    originalName: 'handbook.txt',
    contentType: 'text/plain',
    byteSize: 10,
    status: 'READY_FOR_REVIEW',
    processingError: null,
    processingStartedAt: '2026-01-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:02:00.000Z',
  }
  const stale = {
    documentId: 4,
    versionId: 12,
    status: 'PROCESSING',
    stage: 'Extracting document text',
    processingStartedAt: version.processingStartedAt,
    updatedAt: '2026-01-01T00:01:00.000Z',
  }

  assert.equal(applyCompanyKnowledgeStatus(version, stale), version)
})

test('rejects a socket update older than either socket or REST state', () => {
  const update = {
    documentId: 4,
    versionId: 12,
    status: 'READY_FOR_REVIEW',
    stage: null,
    processingStartedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:03:00.000Z',
  }
  const previous = { ...update, updatedAt: '2026-01-01T00:01:00.000Z' }

  assert.equal(
    isCompanyKnowledgeStatusUpdateNotOlder(
      { ...update, updatedAt: '2026-01-01T00:00:30.000Z' },
      previous,
      '2026-01-01T00:00:00.000Z',
    ),
    false,
  )
  assert.equal(
    isCompanyKnowledgeStatusUpdateNotOlder(
      { ...update, updatedAt: previous.updatedAt },
      previous,
      '2026-01-01T00:00:00.000Z',
    ),
    false,
  )
  assert.equal(
    isCompanyKnowledgeStatusUpdateNotOlder(
      { ...update, updatedAt: '2026-01-01T00:02:00.000Z' },
      previous,
      '2026-01-01T00:02:30.000Z',
    ),
    false,
  )
  assert.equal(
    isCompanyKnowledgeStatusUpdateNotOlder(
      { ...update, updatedAt: '2026-01-01T00:02:30.000Z' },
      previous,
      '2026-01-01T00:02:30.000Z',
    ),
    false,
  )
  assert.equal(
    isCompanyKnowledgeStatusUpdateNotOlder(
      update,
      previous,
      '2026-01-01T00:02:30.000Z',
    ),
    true,
  )
})

test('formats elapsed processing time for people', () => {
  assert.equal(formatElapsedMinutes(0), 'Started less than a minute ago')
  assert.equal(formatElapsedMinutes(12), '12 min elapsed')
  assert.equal(formatElapsedMinutes(60), '1 h elapsed')
  assert.equal(formatElapsedMinutes(72), '1 h 12 min elapsed')
})

test('counts the running document and earlier uploads ahead in the queue', () => {
  const version = (id, status, createdAt) => ({ id, status, createdAt })
  const versions = [
    version(1, 'PROCESSING', '2026-01-01T00:05:00.000Z'),
    version(2, 'UPLOADED', '2026-01-01T00:01:00.000Z'),
    version(3, 'UPLOADED', '2026-01-01T00:02:00.000Z'),
    version(4, 'UPLOADED', '2026-01-01T00:02:00.000Z'),
    version(5, 'READY_FOR_REVIEW', '2026-01-01T00:00:00.000Z'),
  ]

  assert.equal(companyKnowledgeQueueAhead(versions[1], versions), 1)
  assert.equal(companyKnowledgeQueueAhead(versions[2], versions), 2)
  assert.equal(companyKnowledgeQueueAhead(versions[3], versions), 3)
  assert.equal(companyKnowledgeQueueAhead(versions[0], versions), null)
  assert.equal(
    companyKnowledgeQueueAhead(versions[1], [versions[1]]),
    0,
  )
  assert.equal(formatQueueAhead(0), 'Next in line')
  assert.equal(formatQueueAhead(1), '1 document ahead')
  assert.equal(formatQueueAhead(3), '3 documents ahead')
})

test('shows approved versions as published only once they are searchable', () => {
  const now = Date.parse('2026-01-01T00:02:00.000Z')
  assert.deepEqual(companyKnowledgeStatusDisplay('PUBLISHED', null, now, 'PENDING'), {
    label: 'Approved · preparing for search',
    processing: true,
    elapsedMinutes: null,
  })
  assert.deepEqual(companyKnowledgeStatusDisplay('PUBLISHED', null, now, 'PENDING', false), {
    label: 'Approved · not live yet',
    processing: false,
    elapsedMinutes: null,
  })
  assert.equal(
    companyKnowledgeStatusDisplay('PUBLISHED', null, now, 'READY').label,
    'Published',
  )
  assert.equal(
    companyKnowledgeStatusDisplay('PUBLISHED', null, now, 'FAILED').label,
    'Approved · search setup failed',
  )
})

test('applies the search index status carried by a live update', () => {
  const version = {
    id: 4,
    versionNumber: 1,
    originalName: 'policy.pdf',
    contentType: 'application/pdf',
    byteSize: 1,
    status: 'PUBLISHED',
    processingError: null,
    processingStartedAt: null,
    searchIndexStatus: 'PENDING',
    searchIndexError: null,
    searchIndexedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
  const updated = applyCompanyKnowledgeStatus(version, {
    documentId: 1,
    versionId: 4,
    status: 'PUBLISHED',
    stage: null,
    processingStartedAt: null,
    updatedAt: '2026-01-01T00:05:00.000Z',
    searchIndexStatus: 'READY',
  })
  assert.equal(updated.searchIndexStatus, 'READY')
})

test('names the older version that is still published after a newer one is rejected (QA M5)', () => {
  assert.equal(
    olderPublishedVersion([
      { versionNumber: 2, status: 'REJECTED' },
      { versionNumber: 1, status: 'PUBLISHED', searchIndexStatus: 'READY' },
    ])?.versionNumber,
    1,
  )
  for (const searchIndexStatus of ['PENDING', 'FAILED', null])
    assert.equal(olderPublishedVersion([{ versionNumber: 2, status: 'READY_FOR_REVIEW' }, { versionNumber: 1, status: 'PUBLISHED', searchIndexStatus }]), undefined)
  assert.equal(olderPublishedVersion([{ versionNumber: 2, status: 'PUBLISHED' }, { versionNumber: 1, status: 'DEACTIVATED' }]), undefined)
  assert.equal(olderPublishedVersion([{ versionNumber: 1, status: 'REJECTED' }]), undefined)
  assert.equal(olderPublishedVersion([]), undefined)
})
