/** An enum value as a label in sentence case: "SUPER_ADMIN" → "Super admin". */
export function enumLabel(value: string) {
  const words = value.toLowerCase().replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}
