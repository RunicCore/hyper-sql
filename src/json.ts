// Narrowing of parsed JSON (unknown) without casts. A guard returns undefined when the value has another shape.
export function asObject(v: unknown): object | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : undefined
}

export function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}

export function field(o: object, key: string): unknown {
  for (const [k, v] of Object.entries(o)) if (k === key) return v
  return undefined
}

export function asArray(v: unknown): readonly unknown[] | undefined {
  return Array.isArray(v) ? v : undefined
}

export function asBoolean(v: unknown): boolean | undefined {
  return typeof v === 'boolean' ? v : undefined
}
