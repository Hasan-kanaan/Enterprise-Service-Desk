import { cleanName, nameKey } from './text-rules';

export function findNameClash<T extends { id: number; name: string }>(
  rows: readonly T[],
  name: string,
  options: { exceptId?: number | null; caseSensitive?: boolean } = {},
): T | undefined {
  const key = options.caseSensitive ? cleanName : nameKey;
  const wanted = key(name);
  return rows.find(
    (row) => row.id !== options.exceptId && key(row.name) === wanted,
  );
}
