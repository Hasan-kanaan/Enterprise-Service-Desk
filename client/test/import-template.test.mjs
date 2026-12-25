// The account import template's headers are ones the server matches to its
// fields by itself, so every column is picked on the wizard's next step.
import assert from 'node:assert/strict'
import test from 'node:test'
import { IMPORT_FIELDS, importTemplateCsv } from '../src/services/importFields.ts'
import { IMPORT_FIELDS as SERVER_FIELDS, suggestMapping } from '../../server/src/users/import/import-mapping.ts'

test('the template names every import field, in order', () => {
  const csv = importTemplateCsv()
  assert(csv.startsWith('﻿'), 'starts with a BOM so Excel reads UTF-8')
  assert(csv.endsWith('\r\n'))
  const headers = csv.slice(1).trim().split(',')
  assert.deepEqual(headers, IMPORT_FIELDS.map((field) => field.label))
  // Headers only: no example row that could create an account.
  assert.equal(csv.trim().split('\r\n').length, 1)
})

test('the server matches every template header to its field', () => {
  const headers = importTemplateCsv().slice(1).trim().split(',')
  const mapping = suggestMapping(headers)
  for (const [index, field] of SERVER_FIELDS.entries()) assert.equal(mapping[field], index, field)
})
