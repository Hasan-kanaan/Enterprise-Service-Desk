import assert from 'node:assert/strict'
import test from 'node:test'
import { INVALID_DETAILS, OUT_OF_STEP, startsWithPropertyName, validationMessage } from '../src/lib/validation-messages.ts'

test('a request the page should not have sent never shows the raw property list (QA R1)', () => {
  assert.equal(
    validationMessage(['property page should not exist', 'property pageSize should not exist']),
    OUT_OF_STEP,
  )
})

test('common library messages are reworded with a readable field name', () => {
  assert.equal(
    validationMessage(['name must be shorter than or equal to 100 characters']),
    'Name can be at most 100 characters.',
  )
  assert.equal(validationMessage(['displayName should not be empty']), 'Display name is required.')
  assert.equal(
    validationMessage(['items.0.reason must be longer than or equal to 10 characters']),
    'Reason needs at least 10 characters.',
  )
  assert.equal(validationMessage(['email must be an email']), 'Enter a valid email address.')
})

test('messages written for people are kept; unknown raw ones become one plain sentence', () => {
  assert.equal(validationMessage(['Enter a valid company email']), 'Enter a valid company email')
  assert.equal(validationMessage(['each value in tagIds must be a number']), INVALID_DETAILS)
  assert.equal(
    validationMessage(['tagIds must be an array', 'categoryId must be an integer number']),
    INVALID_DETAILS,
  )
  assert.equal(validationMessage([]), INVALID_DETAILS)
})

test('a name rule says the field in words', () => {
  assert.equal(
    validationMessage(['privacyContactName needs at least one letter or digit']),
    'Privacy contact name needs at least one letter or digit.',
  )
  assert.equal(startsWithPropertyName('privacyContactName needs at least one letter or digit'), true)
  assert.equal(startsWithPropertyName('Someone already uses this name'), false)
})
