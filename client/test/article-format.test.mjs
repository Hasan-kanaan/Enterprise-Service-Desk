import assert from 'node:assert/strict'
import test from 'node:test'
import { formatArticle } from '../src/lib/article-format.ts'

const apply = (text, selected, kind) => {
  const start = text.indexOf(selected)
  const result = formatArticle(text, start, start + selected.length, kind)
  return { text: result.text, selected: result.text.slice(result.start, result.end) }
}

test('line formats change every selected line and switch off again', () => {
  const lines = 'Intro\nOpen the app\nSign in'
  assert.equal(apply(lines, 'Open the app\nSign in', 'numbers').text, 'Intro\n1. Open the app\n2. Sign in')
  assert.equal(apply('1. Open\n2. Sign in', '1. Open\n2. Sign in', 'bullets').text, '- Open\n- Sign in')
  assert.equal(apply('- Open', 'Open', 'bullets').text, 'Open')
  assert.equal(apply(lines, 'Intro', 'heading').text, '## Intro\nOpen the app\nSign in')
  assert.equal(apply('## Intro', 'Intro', 'heading').text, 'Intro')
})

test('bold and links wrap the selection and select what to type next', () => {
  assert.deepEqual(apply('Press Enter now', 'Enter', 'bold'), { text: 'Press **Enter** now', selected: 'Enter' })
  assert.equal(apply('Press **Enter** now', '**Enter**', 'bold').text, 'Press Enter now')
  assert.deepEqual(apply('Read the guide', 'guide', 'link'), { text: 'Read the [guide](https://)', selected: 'https://' })
  assert.equal(formatArticle('', 0, 0, 'bold').text, '**bold text**')
})

test('a table goes on its own lines and keeps the text around it', () => {
  const { text } = formatArticle('Before after', 6, 6, 'table')
  assert.equal(text, 'Before\n\n| Column | Column |\n| --- | --- |\n| Text | Text |\n\n after')
  assert(formatArticle('', 0, 0, 'table').text.startsWith('| Column'))
})
