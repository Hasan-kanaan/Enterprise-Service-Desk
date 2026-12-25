import { cleanFreeText, freeTextProblem } from '../../common/input/text-rules';
import readXlsxFile from 'read-excel-file/node';
import { assertSafeZip, UnsafeArchiveError } from './zip-guard';
import { CsvError, parseCsv } from './csv';

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 2000;
/** Header plus data rows; beyond this the file is refused before matching. */
const MAX_LINES = MAX_IMPORT_ROWS + 1;
const MAX_COLUMNS = 50;
const MAX_CELL_LENGTH = 1000;

export class ImportFileError extends Error {}

export type ImportSheet = {
  name: string;
  /** Every non-empty line, cells as trimmed text; row numbers kept. */
  rows: { row: number; cells: string[] }[];
};

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]);

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'string' || typeof value === 'number')
    return String(value).trim();
  return '';
}

function toSheet(name: string, lines: unknown[][]): ImportSheet {
  const rows: ImportSheet['rows'] = [];
  lines.forEach((line, index) => {
    const cells = line.map(cellText);
    if (cells.some((cell) => cell !== '')) rows.push({ row: index + 1, cells });
  });
  if (rows.length > MAX_LINES)
    throw new ImportFileError(
      `"${name}" has more than ${MAX_IMPORT_ROWS} rows. Split the file and import it in parts.`,
    );
  if (rows.some((r) => r.cells.length > MAX_COLUMNS))
    throw new ImportFileError(
      `"${name}" has more than ${MAX_COLUMNS} columns.`,
    );
  const unsafe = rows.find((r) =>
    r.cells.some((c) => freeTextProblem(cleanFreeText(c)) !== null),
  );
  if (unsafe)
    throw new ImportFileError(
      `"${name}" row ${unsafe.row} has control or text direction override characters. Remove them and upload the file again.`,
    );
  if (rows.some((r) => r.cells.some((c) => c.length > MAX_CELL_LENGTH)))
    throw new ImportFileError(
      `"${name}" has a cell longer than ${MAX_CELL_LENGTH} characters.`,
    );
  return { name, rows };
}

/**
 * Reads an uploaded .xlsx or .csv into plain text rows. What a file is comes
 * from its bytes, not its name: a zip is a workbook, an old binary .xls is
 * refused, anything else must be a UTF-8 .csv.
 */
export async function readImportFile(file: {
  buffer: Buffer;
  originalname: string;
}): Promise<ImportSheet[]> {
  const { buffer } = file;
  if (!buffer.length) throw new ImportFileError('The file is empty.');
  if (buffer.length > MAX_IMPORT_FILE_BYTES)
    throw new ImportFileError('The file is larger than 5 MB.');
  if (buffer.subarray(0, 4).equals(ZIP_MAGIC)) {
    try {
      assertSafeZip(buffer);
    } catch (error) {
      if (error instanceof UnsafeArchiveError)
        throw new ImportFileError(`${error.message}.`);
      throw error;
    }
    let sheets: Awaited<ReturnType<typeof readXlsxFile<string>>>;
    try {
      // Numbers stay as written (leading zeros, long phone numbers).
      sheets = await readXlsxFile<string>(buffer, {
        parseNumber: (text) => text,
      });
    } catch {
      throw new ImportFileError(
        'The file could not be read as an Excel workbook (.xlsx).',
      );
    }
    if (!sheets.length)
      throw new ImportFileError('The workbook has no sheets.');
    return sheets.map((s) => toSheet(s.sheet, s.data));
  }
  if (buffer.subarray(0, 4).equals(OLE_MAGIC))
    throw new ImportFileError(
      'Old Excel files (.xls) are not supported. Save it as .xlsx or .csv.',
    );
  if (!/\.csv$/i.test(file.originalname))
    throw new ImportFileError('Upload an .xlsx or .csv file.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new ImportFileError(
      'The CSV file is not UTF-8. Save it again as "CSV UTF-8".',
    );
  }
  if (text.includes('\u0000'))
    throw new ImportFileError('The file is not a text CSV file.');
  try {
    return [toSheet('CSV', parseCsv(text))];
  } catch (error) {
    if (error instanceof CsvError)
      throw new ImportFileError(`${error.message}.`);
    throw error;
  }
}
