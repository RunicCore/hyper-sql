export interface Money {
  cents: number
}

export function isMoney(v: unknown): v is Money {
  return typeof v === "object" && v !== null
}
