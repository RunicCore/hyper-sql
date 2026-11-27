// The command line of the pull as a function of a Host, the arguments and the folder it runs in: `hyper-sql pull
// [--check] [-p tsconfig.json]` and `hyper-sql emit [-p tsconfig.json]`. It gives the lines for stdout and stderr and the exit code; bin/hyper-sql.js binds the
// Node Host and prints them. Exit 0: done; 1: the pull is refused, the lock is stale or the project cannot be read;
// 2: the arguments are wrong. Pure.
import type { Host } from '../host.ts'
import { assertNever } from '../never.ts'
import { resolvePath } from '../mapper/paths.ts'
import type { MapperOptions } from '../mapper/protocol.ts'
import type { Covers } from './files.ts'
import { checkLock, pull } from './pull.ts'
import { GEN_IMPORT_EXTENSIONLESS, GEN_SUFFIX, emit } from './virtual.ts'
import { readProjectOptions } from './project.ts'

const USAGE = 'usage: hyper-sql pull [--check] [-p tsconfig.json] | hyper-sql emit [--extensionless] [-p tsconfig.json]'

export interface CliResult {
  readonly code: 0 | 1 | 2
  readonly out: readonly string[]
  readonly err: readonly string[]
}

type Command =
  | { readonly kind: 'pull'; readonly tsconfig: string }
  | { readonly kind: 'check'; readonly tsconfig: string }
  | { readonly kind: 'emit'; readonly tsconfig: string; readonly extensionless: boolean }

function parseArgs(argv: readonly string[]): Command | undefined {
  const word = argv[0]
  if (word !== 'pull' && word !== 'emit') return undefined
  const rest = argv.slice(1)
  let check = false
  let extensionless = false
  let tsconfig = 'tsconfig.json'
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    const path = rest[i + 1]
    if (a === '--check' && word === 'pull') check = true
    else if (a === '--extensionless' && word === 'emit') extensionless = true
    else if (a === '-p' && path !== undefined) { tsconfig = path; i++ }
    else return undefined
  }
  return word === 'emit' ? { kind: 'emit', tsconfig, extensionless } : { kind: check ? 'check' : 'pull', tsconfig }
}

// What the arguments and the project file give, before any database is touched: the refusal with its exit code, or the command to run.
export type Plan =
  | { readonly kind: 'refused'; readonly result: CliResult }
  | { readonly kind: 'go'; readonly command: Command; readonly options: MapperOptions; readonly covers: Covers; readonly dir: string }

export function plan(host: Pick<Host, 'readText'>, argv: readonly string[], cwd: string): Plan {
  const command = parseArgs(argv)
  if (command === undefined) return { kind: 'refused', result: { code: 2, out: [], err: [USAGE] } }
  const path = resolvePath(cwd, command.tsconfig)
  const text = host.readText(path)
  if (text === undefined) return { kind: 'refused', result: { code: 1, out: [], err: [command.tsconfig + ' not found: run from the project folder, or pass -p tsconfig.json'] } }
  const read = readProjectOptions(text, command.tsconfig)
  if (read.kind !== 'ok') return { kind: 'refused', result: { code: 1, out: [], err: read.lines } }
  return { kind: 'go', command, options: read.options, covers: read.covers, dir: path.slice(0, path.lastIndexOf('/')) }
}

// The pull talks to a server (Postgres), so running a command is asynchronous.
export async function run(host: Host, argv: readonly string[], cwd: string): Promise<CliResult> {
  const p = plan(host, argv, cwd)
  if (p.kind === 'refused') return p.result
  const { command, options, covers, dir } = p
  switch (command.kind) {
    case 'pull': {
      const r = await pull(host, options, covers, dir)
      return r.kind === 'written'
        ? { code: 0, out: [r.lock + ' written: ' + String(r.tables) + ' tables, ' + String(r.statements) + ' statements'], err: [] }
        : { code: 1, out: [], err: r.lines }
    }
    case 'check': {
      const r = checkLock(host, options, covers, dir)
      return r.kind === 'fresh' ? { code: 0, out: [options.lock + ' is fresh'], err: [] } : { code: 1, out: [], err: r.lines }
    }
    case 'emit': {
      const r = emit(host, options, covers, dir, command.extensionless ? GEN_IMPORT_EXTENSIONLESS : GEN_SUFFIX)
      return r.kind === 'written' ? { code: 0, out: ['emit: ' + String(r.files) + ' files written (*' + GEN_SUFFIX + ')' + (r.removed > 0 ? ', ' + String(r.removed) + ' removed (their .sql file is gone)' : '')], err: [] } : { code: 1, out: [], err: r.lines }
    }
    default: return assertNever(command)
  }
}
