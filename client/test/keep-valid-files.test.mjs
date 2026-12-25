import assert from 'node:assert/strict'
import test from 'node:test'
import { keepValidFiles } from '../src/lib/keep-valid-files.ts'
import { ticketAttachmentProblem } from '../src/lib/ticket-files.ts'

const file = (name, type = 'text/plain') => new File(['x'], name, { type })
const names = ({ kept }) => kept.map((item) => item.name)

test('a wrong file does not take the good ones with it', () => {
  const result = keepValidFiles(
    [file('first.txt')],
    [file('bad.exe', 'application/x-msdownload'), file('second.txt')],
    ticketAttachmentProblem,
  )
  assert.deepEqual(names(result), ['first.txt', 'second.txt'])
  assert.match(result.problem, /^bad\.exe is not a supported file type/)
})

test('files over the limit are left out and said once', () => {
  const result = keepValidFiles([], [1, 2, 3, 4, 5, 6, 7].map((n) => file(`${n}.txt`)), ticketAttachmentProblem)
  assert.deepEqual(names(result), ['1.txt', '2.txt', '3.txt', '4.txt', '5.txt'])
  assert.equal(result.problem, 'Choose at most 5 files.')
})

test('good files leave no message', () => {
  assert.deepEqual(keepValidFiles([], [file('a.txt')], ticketAttachmentProblem).problem, null)
})
