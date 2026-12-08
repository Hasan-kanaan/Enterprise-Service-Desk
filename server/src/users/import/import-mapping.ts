export const IMPORT_FIELDS = [
  'email',
  'displayName',
  'jobTitle',
  'role',
  'department',
  'region',
  'phone',
  'primaryLineManager',
  'additionalLineManagers',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export const REQUIRED_FIELDS: readonly ImportField[] = [
  'email',
  'displayName',
  'jobTitle',
];
/** Which sheet column (0-based) holds each field. */
export type ImportMapping = Partial<Record<ImportField, number>>;

/** Header spellings pre-selected for each field, compared without case or punctuation. */
const ALIASES: Record<ImportField, string[]> = {
  email: ['email', 'emailaddress', 'workemail', 'mail', 'businessemail'],
  displayName: ['name', 'fullname', 'displayname', 'employeename', 'employee'],
  jobTitle: ['jobtitle', 'title', 'position', 'designation', 'job'],
  role: ['role', 'approle', 'accessrole', 'workspacerole', 'servicedeskrole'],
  department: ['department', 'dept', 'division'],
  region: ['region', 'location', 'office', 'site'],
  phone: ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'telephone'],
  primaryLineManager: [
    'manager',
    'manageremail',
    'linemanager',
    'linemanageremail',
    'primarymanager',
    'primarylinemanager',
    'supervisor',
    'supervisoremail',
    'reportsto',
  ],
  additionalLineManagers: [
    'additionalmanagers',
    'additionallinemanagers',
    'secondarymanagers',
    'secondarylinemanagers',
    'othermanagers',
  ],
};

const normalize = (header: string) =>
  header.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Pre-selects a column for each field whose header is a common name for it. */
export function suggestMapping(headers: string[]): ImportMapping {
  const mapping: ImportMapping = {};
  const used = new Set<number>();
  for (const field of IMPORT_FIELDS) {
    const index = headers.findIndex(
      (header, i) => !used.has(i) && ALIASES[field].includes(normalize(header)),
    );
    if (index >= 0) {
      mapping[field] = index;
      used.add(index);
    }
  }
  return mapping;
}

/** A readable reason the mapping can't be used, or null. */
export function mappingProblem(
  mapping: ImportMapping,
  columnCount: number,
): string | null {
  for (const field of REQUIRED_FIELDS)
    if (mapping[field] === undefined)
      return `Choose the column for ${FIELD_LABELS[field]}.`;
  const columns = Object.values(mapping);
  if (columns.some((c) => !Number.isInteger(c) || c < 0 || c >= columnCount))
    return 'A chosen column is not in the sheet.';
  if (new Set(columns).size !== columns.length)
    return 'Each column can be used for one field only.';
  return null;
}

export const FIELD_LABELS: Record<ImportField, string> = {
  email: 'Email',
  displayName: 'Display name',
  jobTitle: 'Job title',
  role: 'Role',
  department: 'Department',
  region: 'Region',
  phone: 'Phone',
  primaryLineManager: 'Line manager email',
  additionalLineManagers: 'Additional line managers',
};
