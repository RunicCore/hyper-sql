// The query files of a project (spec #pull, #mapper): the .sql files that the tsconfig `include` covers and its `exclude`
// does not, as paths from the tsconfig folder, in name order, so that the lock does not depend on the order in which the file
// system lists. A pattern is read as TypeScript reads it: `*` is any run of characters in a name, `?` one character, `**/`
// any folders, and a last name with no wildcard and no dot is a folder (`src` is `src/**/*`). An `exclude` pattern drops the
// files that it matches and the files inside a folder that it matches. node_modules and folders that start with a dot are not
// walked. Pure: the folders are read through the Host.
import type { Host } from '../host.ts'

export interface Covers {
  readonly include: readonly string[]
  readonly exclude: readonly string[]
}

// What a tsconfig with no include and no exclude covers.
export const COVERS_ALL: Covers = { include: ['**/*'], exclude: [] }

// Does `pattern` (a name with * and ?) match the whole of `name`?
function nameMatches(pattern: string, name: string, p = 0, n = 0): boolean {
  if (p === pattern.length) return n === name.length
  const c = pattern.charAt(p)
  if (c === '*') return nameMatches(pattern, name, p + 1, n) || (n < name.length && nameMatches(pattern, name, p, n + 1))
  return n < name.length && (c === '?' || c === name.charAt(n)) && nameMatches(pattern, name, p + 1, n + 1)
}

function segmentsMatch(pattern: readonly string[], path: readonly string[]): boolean {
  const [head] = pattern
  if (head === undefined) return path.length === 0
  if (head === '**') return segmentsMatch(pattern.slice(1), path) || (path.length > 0 && segmentsMatch(pattern, path.slice(1)))
  const [name] = path
  return name !== undefined && nameMatches(head, name) && segmentsMatch(pattern.slice(1), path.slice(1))
}

function segmentsOf(pattern: string): string[] {
  return pattern.split('/').filter((s) => s !== '' && s !== '.')
}

// An include pattern whose last name is a folder (no wildcard, no dot) or `**` covers what is inside it.
function includeSegments(pattern: string): string[] {
  const segments = segmentsOf(pattern)
  const last = segments[segments.length - 1] ?? '**'
  if (last === '**') segments.push('*')
  else if (!/[*?.]/.test(last)) segments.push('**', '*')
  return segments
}

// Is the file at `path` (from the tsconfig folder) in the project?
function covered(covers: Covers, path: string): boolean {
  const segments = path.split('/')
  const included = covers.include.some((p) => segmentsMatch(includeSegments(p), segments))
  const excluded = covers.exclude.some((p) => {
    const pattern = segmentsOf(p)
    return segments.some((_, i) => segmentsMatch(pattern, segments.slice(0, i + 1))) // the file, or a folder above it
  })
  return included && !excluded
}

// The files under `dir` that `keep` accepts (given the name and the path from `dir`), as paths from `dir`, in name order.
function walk(host: Pick<Host, 'list'>, dir: string, keep: (name: string, path: string) => boolean): readonly string[] {
  const found: string[] = []
  const pending: string[] = ['']
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    for (const e of host.list(at === '' ? dir : dir + '/' + at)) {
      const path = at === '' ? e.name : at + '/' + e.name
      if (!e.directory) {
        if (keep(e.name, path)) found.push(path)
      } else if (e.name !== 'node_modules' && !e.name.startsWith('.')) {
        pending.push(path)
      }
    }
  }
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

export function sqlFiles(host: Pick<Host, 'list'>, dir: string, covers: Covers): readonly string[] {
  return walk(host, dir, (name, path) => name.endsWith('.sql') && covered(covers, path))
}

// The files named `*<suffix>` anywhere under `dir`, whether or not the include covers them (emit looks for the files that it wrote).
export function filesEndingWith(host: Pick<Host, 'list'>, dir: string, suffix: string): readonly string[] {
  return walk(host, dir, (name) => name.endsWith(suffix))
}
