import api from './api'

export { IMPORT_FIELDS, importTemplateCsv } from './importFields'
import { IMPORT_FIELDS, importTemplateCsv } from './importFields'
export type ImportField = (typeof IMPORT_FIELDS)[number]['key']

export function downloadImportTemplate() {
  const url = URL.createObjectURL(new Blob([importTemplateCsv()], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'account-import-template.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export type ImportMapping = Partial<Record<ImportField, number>>

export type ImportSheetInfo = {
  name: string
  headers: string[]
  dataRows: number
  suggested: ImportMapping
}
export type ImportRow = {
  row: number
  email: string
  name: string
  action: 'create' | 'update' | 'unchanged' | 'problem'
  changes: { field: string; from: string; to: string }[]
  notes: string[]
  problems: { field?: ImportField; message: string }[]
}
export type ImportPreview = {
  sheet: string
  counts: Record<ImportRow['action'], number>
  rows: ImportRow[]
  fingerprint: string
}
export type ImportResult = {
  created: number
  updated: number
  unchanged: number
  invitationsQueued: number
}

const form = (file: File, fields: Record<string, string> = {}) => {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.append(key, value)
  body.append('file', file)
  return body
}
const multipart = { headers: { 'Content-Type': 'multipart/form-data' } }

export const inspectImport = async (file: File) =>
  (await api.post<{ maxRows: number; sheets: ImportSheetInfo[] }>('/users/import/inspect', form(file), multipart)).data

export const previewImport = async (file: File, sheet: string, mapping: ImportMapping) =>
  (
    await api.post<ImportPreview>(
      '/users/import/preview',
      form(file, { sheet, mapping: JSON.stringify(mapping) }),
      multipart,
    )
  ).data

export const commitImport = async (file: File, sheet: string, mapping: ImportMapping, fingerprint: string) =>
  (
    await api.post<ImportResult>(
      '/users/import',
      form(file, { sheet, mapping: JSON.stringify(mapping), fingerprint }),
      multipart,
    )
  ).data
