/** The account import's fields, in the order the server lists them. No imports: unit tests load this directly. */
export const IMPORT_FIELDS = [
  { key: 'email', label: 'Email', required: true },
  { key: 'displayName', label: 'Display name', required: true },
  { key: 'jobTitle', label: 'Job title', required: true },
  { key: 'role', label: 'Role', required: false },
  { key: 'department', label: 'Department', required: false },
  { key: 'region', label: 'Region', required: false },
  { key: 'phone', label: 'Phone', required: false },
  { key: 'primaryLineManager', label: 'Line manager email', required: false },
  { key: 'additionalLineManagers', label: 'Additional line managers', required: false },
] as const

/**
 * The header row as a CSV file. Each header is a name the server matches to
 * its field by itself, so every column is picked on the next step. No
 * example row: one left in by mistake would create an account.
 */
export function importTemplateCsv() {
  return '\ufeff' + IMPORT_FIELDS.map((field) => field.label).join(',') + '\r\n'
}
