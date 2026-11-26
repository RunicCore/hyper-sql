// The file part of a Host over a Map: a file is a path to text; a folder is every prefix of a path. No crypto, so the tools'
// own test tables build on it natively (the browser Host adds the hash and the random source, host.ts).
import type { DirEntry, Host } from '../../src/host.ts'

export function memoryFiles(files: Map<string, string>): Pick<Host, 'readText' | 'writeText' | 'remove' | 'list'> {
  return {
    readText: (path) => files.get(path),
    writeText: (path, text) => { files.set(path, text) },
    remove: (path) => { files.delete(path) },
    list(dir) {
      const seen = new Map<string, DirEntry>()
      for (const path of files.keys()) {
        if (!path.startsWith(dir + '/')) continue
        const rest = path.slice(dir.length + 1)
        const slash = rest.indexOf('/')
        const name = slash < 0 ? rest : rest.slice(0, slash)
        seen.set(name, { name, directory: slash >= 0 })
      }
      return [...seen.values()]
    },
  }
}
