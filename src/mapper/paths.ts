// Paths as the mapper and the pull see them: forward slashes on every platform (TypeScript gives them so). Pure.
import type { NameAnnotation } from './annotations.ts'

export function isAbsolute(p: string): boolean {
  return p.startsWith('/') || /^[A-Za-z]:\//.test(p)
}

// path against dir, with . and .. segments removed.
export function resolvePath(dir: string, path: string): string {
  const out: string[] = []
  for (const seg of (isAbsolute(path) ? path : dir + '/' + path).split('/')) {
    if (seg === '.') continue
    if (seg === '..') { if (out.length > 1) out.pop(); continue }
    if (seg === '' && out.length > 0) continue
    out.push(seg)
  }
  return out.join('/')
}

// The key of a statement in the lock's queries (spec #mapper): its file as the tsconfig folder sees it, with `#name` for a
// statement of an @name file. The mapper reads the lock by it and the pull writes it, so both call this.
export function statementKey(configDir: string, fileName: string, name: NameAnnotation | undefined): string {
  return (fileName.startsWith(configDir + '/') ? fileName.slice(configDir.length + 1) : fileName) + (name === undefined ? '' : '#' + name.name)
}
