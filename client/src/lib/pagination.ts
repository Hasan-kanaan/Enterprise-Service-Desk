/** Page numbers to show: all of them up to 7, else first, last, the current ±1, and gaps. */
export function pageItems(page: number, last: number): (number | 'gap')[] {
  if (last <= 7) return Array.from({ length: last }, (_, index) => index + 1)
  const middle = [page - 1, page, page + 1].filter((value) => value > 1 && value < last)
  // Near an end, show enough pages to keep the row the same length.
  if (page <= 3) middle.splice(0, middle.length, 2, 3, 4)
  if (page >= last - 2) middle.splice(0, middle.length, last - 3, last - 2, last - 1)
  const items: (number | 'gap')[] = [1]
  if (middle[0] > 2) items.push('gap')
  items.push(...middle)
  if (middle[middle.length - 1] < last - 1) items.push('gap')
  items.push(last)
  return items
}

/**
 * One page of a list that is already fully loaded (catalogs, organization
 * lists). A page past the end shows the last page.
 */
export function pageSlice<T>(rows: readonly T[], requested: number, pageSize = 20) {
  const last = Math.max(1, Math.ceil(rows.length / pageSize))
  const page = Math.min(Math.max(1, requested), last)
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize }
}
