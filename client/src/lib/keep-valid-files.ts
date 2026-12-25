export function keepValidFiles(
  chosen: File[],
  added: File[],
  problemOf?: (next: File[], added: File[]) => string | null,
) {
  let kept = chosen
  let problem: string | null = null
  for (const file of added) {
    const next = [...kept, file]
    const found = problemOf?.(next, [file]) ?? null
    if (found) problem ??= found
    else kept = next
  }
  return { kept, problem }
}
