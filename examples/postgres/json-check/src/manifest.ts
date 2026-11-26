export interface Manifest {
  readonly crew: number
  readonly cargo: readonly string[]
}

export function isManifest(v: unknown): v is Manifest {
  return (
    typeof v === 'object' && v !== null &&
    'crew' in v && typeof v.crew === 'number' &&
    'cargo' in v && Array.isArray(v.cargo) && v.cargo.every((c) => typeof c === 'string')
  )
}
