import assert from 'node:assert/strict'
import test from 'node:test'
import { plainExcerpt } from '../src/lib/plain-excerpt.ts'

test('removes Markdown marks', () => {
  assert.equal(
    plainExcerpt('## VPN\n\n- Use **SecureConnect** on [public](https://x.test) Wi-Fi.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |', 'vpn'),
    'VPN Use SecureConnect on public Wi-Fi. A B 1 2',
  )
})

test('starts near the first matching word of a long passage', () => {
  const excerpt = plainExcerpt(`${'filler words here '.repeat(40)}the warranty lasts two years ${'and more '.repeat(60)}`, 'How long is the warranty?')
  assert(excerpt.startsWith('...'))
  assert(excerpt.endsWith('...'))
  assert(excerpt.includes('warranty lasts two years'))
  assert(excerpt.length < 235)
})
