export interface AuthorProfile {
  readonly website: string | null
  readonly genres: readonly string[]
}

export function isAuthorProfile(v: unknown): v is AuthorProfile {
  return (
    typeof v === 'object' && v !== null &&
    'website' in v && (v.website === null || typeof v.website === 'string') &&
    'genres' in v && Array.isArray(v.genres) && v.genres.every((g) => typeof g === 'string')
  )
}
