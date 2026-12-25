/** Placeholders a reply template may use, filled in by the server. */
export const PLACEHOLDERS = [
  'requester.firstName',
  'requester.name',
  'ticket.number',
  'ticket.title',
  'ticket.category',
  'agent.firstName',
  'agent.name',
] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];
export type PlaceholderValues = Record<Placeholder, string>;

const PATTERN = /\{\{\s*([A-Za-z][A-Za-z.]*)\s*\}\}/g;

/** Placeholder names in `body` that the server does not know. */
export function unknownPlaceholders(body: string) {
  const unknown = new Set<string>();
  for (const [, name] of body.matchAll(PATTERN))
    if (!(PLACEHOLDERS as readonly string[]).includes(name)) unknown.add(name);
  return [...unknown];
}

export function fillPlaceholders(body: string, values: PlaceholderValues) {
  const numbered = body.replace(/#(\{\{\s*ticket\.number\s*\}\})/g, '$1');
  return numbered.replace(PATTERN, (match, name: string) =>
    (PLACEHOLDERS as readonly string[]).includes(name)
      ? values[name as Placeholder]
      : match,
  );
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';
