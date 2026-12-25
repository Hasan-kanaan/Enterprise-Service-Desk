import assert from 'node:assert/strict'
import test from 'node:test'
import { articleTemplate, searchTextOf } from '../src/lib/ticket-article.ts'

test('the article starts with three parts and the summary under the steps', () => {
  assert.equal(
    articleTemplate(' Restart it. '),
    '## What was the problem?\n\n## What was the cause?\n\n## What are the steps?\n\nRestart it.\n',
  )
  assert.equal(articleTemplate(''), '## What was the problem?\n\n## What was the cause?\n\n## What are the steps?\n')
})

test('the search for similar articles leaves out the headings', () => {
  assert.equal(searchTextOf('Printer offline', articleTemplate('Restart the spooler.')), 'Printer offline Restart the spooler.')
  assert.equal(searchTextOf('Printer offline', articleTemplate('')), 'Printer offline')
})
