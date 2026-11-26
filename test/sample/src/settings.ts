export interface Settings {
  readonly theme: string
}

export function isSettings(v: unknown): v is Settings {
  return typeof v === 'object' && v !== null && 'theme' in v && typeof v.theme === 'string'
}
