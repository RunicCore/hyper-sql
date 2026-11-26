// The example folders (spec #shipping, "Examples"), shared by scripts/examples.js (the runner) and scripts/playground.js (the site presets). Paths are relative to the
// repository root: the script that imports this module runs there (process.chdir).
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { nodeHost } from '../bin/host.js'
import { plan } from '../dist/src/pull/cli.js'

// The groups under examples/ whose folders must fail: `errors` (the query, the lock or the project setup fails: lines of the pull, the mapper or the lock check) and `type-errors` (the
// queries are valid and main.ts has a TypeScript error: lines of tsc). Every folder of any other group passes (and builds natively: scripts/stage-gate.sh leaves these two out).
export const ERROR_GROUPS = ['errors', 'type-errors']
export const isErrorFolder = (dir) => ERROR_GROUPS.includes(dir.split('/')[1])

// The dirs two levels under examples/, or only those under the paths in `only` (none: all).
export function exampleFolders(only) {
  const dirs = (parent) => readdirSync(parent, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(parent, e.name)).sort()
  return dirs('examples').flatMap(dirs).filter((d) => only.length === 0 || only.some((o) => d === o || d.startsWith(o + '/')))
}

// What `hyper-sql pull` reads from the folder's tsconfig.json: { kind: 'go', options } with the dialect and the schema, or { kind: 'refused', result } with the lines of the refusal.
export const projectOf = (dir) => plan(nodeHost, ['pull'], dir)

// The dialect that the folder's options name, or null when they are refused (an error folder whose error is its options).
export function dialectOf(dir) {
  const planned = projectOf(dir)
  return planned.kind === 'go' ? planned.options.dialect : null
}
