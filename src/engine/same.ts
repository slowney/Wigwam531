/**
 * A value as text that comes out the same whatever order its fields are in. The
 * server doesn't promise to keep the order, and an undefined field isn't there.
 */
export const asText = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v,
  )

export const same = (a: unknown, b: unknown): boolean => asText(a) === asText(b)
