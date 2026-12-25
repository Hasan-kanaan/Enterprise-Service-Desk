/**
 * CSV for spreadsheets: RFC 4180 quoting, a UTF-8 byte order mark so Excel
 * reads accents, and cells that start like a formula are prefixed with an
 * apostrophe (CSV injection: =, +, -, @, tab, carriage return).
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text =
    value instanceof Date
      ? value.toISOString()
      : typeof value === 'string'
        ? value
        : typeof value === 'number' ||
            typeof value === 'boolean' ||
            typeof value === 'bigint'
          ? String(value)
          : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvRow(values: unknown[]) {
  return values.map(csvCell).join(',') + '\r\n';
}

export function csvDocument(header: string[], rows: unknown[][]) {
  return '﻿' + csvRow(header) + rows.map(csvRow).join('');
}
