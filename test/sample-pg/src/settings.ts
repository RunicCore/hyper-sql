// The type of people.prefs and the function that proves it (the check form of the schema annotation).
export interface Prefs {
  readonly theme: string
}

export function isPrefs(v: unknown): v is Prefs {
  return typeof v === 'object' && v !== null && 'theme' in v && typeof v.theme === 'string'
}
