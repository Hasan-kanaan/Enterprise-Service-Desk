import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COMPANY_KNOWLEDGE_BATCH_LIMIT,
  COMPANY_KNOWLEDGE_UPLOAD_LIMIT,
  companyKnowledgeFileKey,
  companyKnowledgeFileProblem,
  formatFileSize,
} from '../src/company-knowledge-upload.ts'

test('accepts only PDF, Markdown and text files by extension', () => {
  for (const name of ['policy.pdf', 'RUNBOOK.PDF', 'notes.md', 'guide.markdown', 'readme.txt'])
    assert.equal(companyKnowledgeFileProblem({ name, size: 10 }), null, name)

  for (const name of ['report.docx', 'image.png', 'archive.zip', 'pdf', 'policy.pdf.exe'])
    assert.equal(
      companyKnowledgeFileProblem({ name, size: 10 }),
      'Only PDF, Markdown (.md) and text (.txt) files can be added.',
      name,
    )
})

test('rejects empty files and files over 50 MiB', () => {
  assert.equal(
    companyKnowledgeFileProblem({ name: 'a.pdf', size: 0 }),
    'This file is empty.',
  )
  assert.equal(
    companyKnowledgeFileProblem({ name: 'a.pdf', size: COMPANY_KNOWLEDGE_UPLOAD_LIMIT }),
    null,
  )
  assert.equal(
    companyKnowledgeFileProblem({ name: 'a.pdf', size: COMPANY_KNOWLEDGE_UPLOAD_LIMIT + 1 }),
    'This file is larger than 50 MiB.',
  )
})

test('formats file sizes for display', () => {
  assert.equal(formatFileSize(512), '512 B')
  assert.equal(formatFileSize(2048), '2 KB')
  assert.equal(formatFileSize(2_700_000), '2.6 MB')
})

test('identifies the same file picked twice', () => {
  const file = { name: 'policy.pdf', size: 10, lastModified: 1 }
  assert.equal(companyKnowledgeFileKey(file), companyKnowledgeFileKey({ ...file }))
  assert.notEqual(
    companyKnowledgeFileKey(file),
    companyKnowledgeFileKey({ ...file, lastModified: 2 }),
  )
  assert.equal(COMPANY_KNOWLEDGE_BATCH_LIMIT, 20)
})
