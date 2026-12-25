import assert from 'node:assert/strict'
import test from 'node:test'
import { catchUp, openConflicts, ownChanges, takeField } from '../src/lib/ticket-edits.ts'

const start = {
  title: 'Printer jams',
  description: 'It jams.',
  categoryId: 1,
  tagIds: [],
  allRegions: false,
  affectedRegionIds: [1],
  allDepartments: true,
  affectedDepartmentIds: [],
  formVersionId: 5,
  formAnswers: { asset: 'A-1', floor: 2 },
}

test('takes a colleague’s change in fields I did not touch and keeps mine', () => {
  const result = catchUp(start, { ...start, title: 'My title' }, { ...start, description: 'Theirs', tagIds: [3] })
  assert.deepEqual(result.taken, ['description', 'tags'])
  assert.equal(result.mine.title, 'My title')
  assert.equal(result.mine.description, 'Theirs')
  assert.deepEqual(ownChanges(result.base, result.mine), { title: 'My title', base: { title: 'Printer jams' } })
})

test('reports a field both people changed until one version is chosen', () => {
  const mine = { ...start, title: 'Mine' }
  const latest = { ...start, title: 'Theirs' }
  const { base } = catchUp(start, mine, latest)
  assert.deepEqual(openConflicts(base, latest), ['title'])
  const settled = takeField('title', latest, base)
  assert.deepEqual(openConflicts(settled, latest), [])
  assert.deepEqual(ownChanges(settled, mine), { title: 'Mine', base: { title: 'Theirs' } })
})

test('is not a conflict when both typed the same', () => {
  const same = { ...start, title: 'Same' }
  const { base } = catchUp(start, same, same)
  assert.deepEqual(openConflicts(base, same), [])
  assert.equal(ownChanges(base, same), null)
})

test('compares answers question by question', () => {
  const mine = { ...start, formAnswers: { asset: 'A-1', floor: 3 } }
  const latest = { ...start, formAnswers: { asset: 'A-2', floor: 2 } }
  const result = catchUp(start, mine, latest)
  assert.deepEqual(openConflicts(result.base, latest), [])
  assert.deepEqual(result.mine.formAnswers, { asset: 'A-2', floor: 3 })
  assert.deepEqual(ownChanges(result.base, result.mine), {
    formVersionId: 5,
    formAnswers: { asset: 'A-2', floor: 3 },
    base: { categoryId: 1, formAnswers: { asset: 'A-2', floor: 2 } },
  })
})

test('an empty answer, a blank text and an unticked box are the same', () => {
  const blank = { ...start, formAnswers: { asset: 'A-1', floor: 2, note: ' ', spare: false } }
  assert.equal(ownChanges(start, blank), null)
})

test('follows a new category only when its questions were not touched', () => {
  const latest = { ...start, categoryId: 2, formVersionId: 9, formAnswers: { model: 'X' } }
  const untouched = catchUp(start, start, latest)
  assert.equal(untouched.mine.categoryId, 2)
  assert.deepEqual(untouched.mine.formAnswers, { model: 'X' })
  assert.equal(ownChanges(untouched.base, untouched.mine), null)

  const mine = { ...start, formAnswers: { asset: 'A-7', floor: 2 } }
  const touched = catchUp(start, mine, latest)
  assert.deepEqual(openConflicts(touched.base, latest), ['category'])
  const kept = takeField('category', latest, touched.base)
  assert.deepEqual(ownChanges(kept, mine), {
    categoryId: 1,
    formVersionId: 5,
    formAnswers: { asset: 'A-7', floor: 2 },
    base: { categoryId: 2 },
  })
})

test('sends regions as one list, and ignores leftovers under "all"', () => {
  assert.equal(ownChanges({ ...start, allRegions: true }, { ...start, allRegions: true, affectedRegionIds: [] }), null)
  assert.deepEqual(ownChanges(start, { ...start, allRegions: true, affectedRegionIds: [] }), {
    allRegions: true,
    affectedRegionIds: [],
    base: { allRegions: false, affectedRegionIds: [1] },
  })
})
