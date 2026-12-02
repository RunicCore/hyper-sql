// The TypeScript 7.1 content mapper protocol (protocolVersion 1): JSON-RPC 2.0 over stdio with Content-Length frames.
// TypeScript sends initialize, openProject, transform and closeProject; the mapper sends no requests.
// Pure: all I/O goes through the Host (src/host.ts).
import type { MapperHost } from '../host.ts'
import { sha256Hex } from '../digest.ts'
import { asObject, asString, field } from '../json.ts'
import { assertNever } from '../never.ts'
import type { Dialect } from './dialect.ts'
import { lex } from './lexer.ts'
import { firstLine } from './place.ts'
import type { Finding } from './place.ts'
import { staleFinding, sqlHash } from './hash.ts'
import { ERROR_PREFIX, badLockMessage, noLockMessage, optionProblem, unclosedMessage } from './problems.ts'
import type { OptionProblem } from './problems.ts'
import { emitCtx, schemaModule } from './emit-types.ts'
import type { ColumnCase } from './emit-types.ts'
export type { ColumnCase }
import { queryModule, unreadableQueryModule } from './emit-fn.ts'
import type { QueryEnv } from './emit-fn.ts'
import { readLock } from './lockfile.ts'
import type { Lock } from './lockfile.ts'
import { isAbsolute, resolvePath } from './paths.ts'
import { readSchemaFile, schemaAnnotations } from './schema.ts'
import { problemModule } from './spans.ts'
import type { MappedOutput } from './spans.ts'
import { DEFAULT_TYPES, typeMapOf } from './typemap.ts'
import type { TypeOptions } from './typemap.ts'

const PROTOCOL_VERSION = 1
const DIAGNOSTIC_SOURCE = ERROR_PREFIX
const DEFAULT_SCHEMA = 'db/schema.sql'
const DEFAULT_LOCK = 'sql.lock'

// ---- frames

const CRLF2 = [13, 10, 13, 10]
const ENCODER = new TextEncoder()
const DECODER = new TextDecoder()

export function encodeFrame(body: string): Uint8Array {
  const payload = ENCODER.encode(body)
  const head = ENCODER.encode('Content-Length: ' + String(payload.length) + '\r\n\r\n')
  const all = new Uint8Array(head.length + payload.length)
  all.set(head, 0)
  all.set(payload, head.length)
  return all
}

class ProtocolError extends Error {
  readonly code: number
  constructor(code: number, message: string) {
    super(message)
    this.code = code
  }
}

// The complete frames of buf as parsed JSON, and the bytes of the frame that is not complete yet.
export function readFrames(buf: Uint8Array): { readonly bodies: unknown[]; readonly rest: Uint8Array } {
  const bodies: unknown[] = []
  let at = 0
  for (;;) {
    let end = -1
    for (let i = at; i + 3 < buf.length; i++) {
      if (CRLF2.every((c, k) => buf[i + k] === c)) { end = i; break }
    }
    if (end < 0) break
    const m = /content-length:\s*(\d+)/i.exec(DECODER.decode(buf.subarray(at, end)))
    if (m === null || m[1] === undefined) throw new ProtocolError(-32700, 'frame has no Content-Length header')
    const start = end + 4
    const stop = start + Number(m[1])
    if (stop > buf.length) break
    bodies.push(JSON.parse(DECODER.decode(buf.subarray(start, stop))))
    at = stop
  }
  return { bodies, rest: buf.subarray(at) }
}

// ---- options

export interface MapperOptions {
  readonly dialect: Dialect
  readonly schema: string
  readonly lock: string
  // The SQLite pull refuses a table that is not STRICT (the default); false accepts it.
  readonly sqliteStrict: boolean
  readonly types: TypeOptions
  readonly columnCase: ColumnCase
}

export type OptionsResult =
  | { readonly kind: 'ok'; readonly options: MapperOptions }
  | { readonly kind: 'bad'; readonly problems: readonly OptionProblem[] }

function asDialect(v: unknown): Dialect | undefined {
  return v === 'sqlite' || v === 'postgres' ? v : undefined
}

function asColumnCase(v: unknown): ColumnCase | undefined {
  return v === 'preserve' || v === 'camel' ? v : undefined
}

// An absent option takes the fallback; a present one must be a non-empty string.
function pathOption(o: object, key: string, fallback: string): string | undefined {
  const v = field(o, key)
  if (v === undefined) return fallback
  const s = asString(v)
  return s === undefined || s === '' ? undefined : s
}

// The option `types`: int8 is "bigint" or "number", timestamp is "string" or "Date"; each may be left out.
function typesOption(v: unknown): TypeOptions | undefined {
  if (v === undefined) return DEFAULT_TYPES
  const o = asObject(v)
  if (o === undefined || Object.keys(o).some((k) => k !== 'int8' && k !== 'timestamp')) return undefined
  const int8 = field(o, 'int8') ?? DEFAULT_TYPES.int8
  const timestamp = field(o, 'timestamp') ?? DEFAULT_TYPES.timestamp
  return (int8 === 'bigint' || int8 === 'number') && (timestamp === 'string' || timestamp === 'Date') ? { int8, timestamp } : undefined
}

export function parseOptions(raw: unknown): OptionsResult {
  const o = raw === undefined ? {} : asObject(raw)
  if (o === undefined) return { kind: 'bad', problems: [optionProblem('notObject', [])] }
  const problems: OptionProblem[] = []
  const dialect = asDialect(field(o, 'dialect'))
  if (dialect === undefined) problems.push(optionProblem('dialect', ['dialect']))
  const schema = pathOption(o, 'schema', DEFAULT_SCHEMA)
  if (schema === undefined) problems.push(optionProblem('schema', ['schema']))
  const lock = pathOption(o, 'lock', DEFAULT_LOCK)
  if (lock === undefined) problems.push(optionProblem('lock', ['lock']))
  const types = typesOption(field(o, 'types'))
  if (types === undefined) problems.push(optionProblem('types', ['types']))
  const sqliteStrict = field(o, 'sqliteStrict') ?? true
  if (typeof sqliteStrict !== 'boolean') problems.push(optionProblem('sqliteStrict', ['sqliteStrict']))
  const columnCase = asColumnCase(field(o, 'columnCase') ?? 'preserve')
  if (columnCase === undefined) problems.push(optionProblem('columnCase', ['columnCase']))
  for (const key of Object.keys(o)) {
    if (key !== 'dialect' && key !== 'schema' && key !== 'lock' && key !== 'types' && key !== 'sqliteStrict' && key !== 'columnCase') problems.push(optionProblem('unknown', [key]))
  }
  if (problems.length > 0 || dialect === undefined || schema === undefined || lock === undefined || types === undefined || typeof sqliteStrict !== 'boolean' || columnCase === undefined) {
    return { kind: 'bad', problems }
  }
  return { kind: 'ok', options: { dialect, schema, lock, sqliteStrict, types, columnCase } }
}

// ---- projects and transform

// What a project (one tsconfig, one openProject) needs to answer transform.
export type LoadedProject =
  | { readonly kind: 'lock-problem'; readonly message: string; readonly schemaPath: string } // no lock file, or one that is not a lock
  | { readonly kind: 'ready'; readonly schemaHash: string; readonly env: QueryEnv }
export type ReadyProject = Extract<LoadedProject, { readonly kind: 'ready' }>
type Project = { readonly kind: 'bad-options' } | LoadedProject

const EMPTY_MODULE: MappedOutput = { text: 'export {}\n', extension: '.ts', mappings: [] }

// A file that cannot be typed: one Problem, and for a query file the names that it exports.
function unreadable(schemaPath: string, fileName: string, content: string, finding: Finding): MappedOutput {
  return fileName === schemaPath ? problemModule(content, [finding]) : unreadableQueryModule(fileName, content, finding)
}

export function transformFile(host: Pick<MapperHost, 'sha256'>, project: Project, fileName: string, content: string): MappedOutput {
  switch (project.kind) {
    case 'bad-options': return EMPTY_MODULE // the options error is already reported by openProject
    case 'lock-problem': return unreadable(project.schemaPath, fileName, content, { at: firstLine(content), message: project.message }) // the module has no types without a lock
    case 'ready': {
      const lexed = lex(content, project.env.emit.dialect)
      if (lexed.kind === 'unclosed') return unreadable(project.env.schemaPath, fileName, content, { at: lexed.at, message: unclosedMessage(lexed.what, lexed.closer) })
      if (fileName === project.env.schemaPath) {
        const schema = readSchemaFile(content, lexed.tokens)
        const stale = staleFinding(content, project.schemaHash, sqlHash(host, lexed.tokens))
        return schemaModule(project.env.emit, content, schema, stale === undefined ? schema.findings : [...schema.findings, stale])
      }
      return queryModule(host, project.env, fileName, content, lexed.tokens)
    }
    default: return assertNever(project)
  }
}

// The project of a tsconfig folder: its lock and schema.sql read, and the text of both (for the identity of the project). `schemaSuffix` ends the
// import of the schema module in a query module: the mapper's virtual file is schema.sql itself, an emitted file is schema.sql.gen.ts.
export function loadProject(host: Pick<MapperHost, 'readText'>, options: MapperOptions, configDir: string, schemaSuffix: string): { readonly project: LoadedProject; readonly lockPath: string; readonly lockText: string | undefined; readonly schemaText: string | undefined } {
  const lockPath = resolvePath(configDir, options.lock)
  const schemaPath = resolvePath(configDir, options.schema)
  const lockText = host.readText(lockPath)
  const schemaText = host.readText(schemaPath)
  if (lockText === undefined) return { project: { kind: 'lock-problem', message: noLockMessage(options.lock), schemaPath }, lockPath, lockText, schemaText }
  const read = readLock(lockText)
  if (read.kind === 'bad') return { project: { kind: 'lock-problem', message: badLockMessage(options.lock, read.why), schemaPath }, lockPath, lockText, schemaText }
  return { project: readyProject(options, configDir, schemaSuffix, read.lock, schemaText), lockPath, lockText, schemaText }
}

// The project of a lock that was read: what loadProject gives for a lock that is a lock, and what a caller that has already read and checked the lock (openProject) gives.
export function readyProject(options: MapperOptions, configDir: string, schemaSuffix: string, lock: Lock, schemaText: string | undefined): ReadyProject {
  const emit = emitCtx({ dialect: options.dialect, types: typeMapOf(options.types, lock.types), tables: lock.tables }, schemaText === undefined ? [] : schemaAnnotations(schemaText, options.dialect), options.columnCase)
  return { kind: 'ready', schemaHash: lock.schemaHash, env: { emit, statements: lock.statements, configDir, schemaPath: resolvePath(configDir, options.schema), schemaSuffix } }
}

function need<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new ProtocolError(-32602, what)
  return v
}

export class Mapper {
  private buf: Uint8Array = new Uint8Array(0)
  private readonly projects = new Map<string, Project>()
  private readonly host: MapperHost
  private readonly version: string

  constructor(host: MapperHost, version: string) {
    this.host = host
    this.version = version
  }

  // Bytes from stdin, in any split. Each complete frame is answered at once.
  feed(chunk: Uint8Array): void {
    const all = new Uint8Array(this.buf.length + chunk.length)
    all.set(this.buf, 0)
    all.set(chunk, this.buf.length)
    const { bodies, rest } = readFrames(all)
    this.buf = rest
    for (const body of bodies) this.handle(body)
  }

  private handle(body: unknown): void {
    const msg = need(asObject(body), 'message is not an object')
    const id = field(msg, 'id')
    if (id === undefined) return // a notification: nothing to answer
    try {
      const method = need(asString(field(msg, 'method')), 'request has no method')
      this.reply({ jsonrpc: '2.0', id, result: this.dispatch(method, field(msg, 'params')) })
    } catch (e) {
      if (!(e instanceof ProtocolError)) throw e
      this.reply({ jsonrpc: '2.0', id, error: { code: e.code, message: e.message } })
    }
  }

  private reply(message: object): void {
    this.host.write(encodeFrame(JSON.stringify(message)))
  }

  private dispatch(method: string, params: unknown): unknown {
    const p = need(asObject(params), method + ': params is not an object')
    switch (method) {
      case 'initialize': return this.initialize(p)
      case 'openProject': return this.openProject(p)
      case 'transform': return this.transform(p)
      case 'closeProject': this.projects.delete(need(asString(field(p, 'projectHandle')), 'closeProject: no projectHandle')); return null
      default: throw new ProtocolError(-32601, 'unknown method ' + method)
    }
  }

  // The 7.1.0-beta host sends no protocolVersion (probed); a host that sends one must send ours.
  private initialize(p: object): unknown {
    const v = field(p, 'protocolVersion')
    if (v !== undefined && v !== PROTOCOL_VERSION) {
      throw new ProtocolError(-32602, 'hyper-sql speaks content mapper protocol version ' + String(PROTOCOL_VERSION) + ', TypeScript asked for ' + JSON.stringify(v) + ': use a matching TypeScript 7.1 and @exprtlabs/hyper-sql')
    }
    return { protocolVersion: PROTOCOL_VERSION, positionEncoding: 'utf-16', diagnosticSource: DIAGNOSTIC_SOURCE }
  }

  // configIdentity covers everything that can change a transform: the lock text, the text of schema.sql (its annotations decide the reads of every query), the mapper version and the options.
  private openProject(p: object): unknown {
    const handle = need(asString(field(p, 'projectHandle')), 'openProject: no projectHandle')
    const rawOptions = field(p, 'options')
    const options = parseOptions(rawOptions)
    if (options.kind === 'bad') {
      this.projects.set(handle, { kind: 'bad-options' })
      return { configIdentity: this.identity(null, null, rawOptions), optionDiagnostics: options.problems }
    }
    const configFileName = need(asString(field(p, 'configFileName')), 'openProject: no configFileName')
    if (!isAbsolute(configFileName)) throw new ProtocolError(-32602, 'openProject: hyper-sql needs a tsconfig file; configFileName is "' + configFileName + '"')
    const configDir = configFileName.slice(0, configFileName.lastIndexOf('/'))
    const loaded = loadProject(this.host, options.options, configDir, '')
    this.projects.set(handle, loaded.project)
    return { configIdentity: this.identity(loaded.lockText ?? null, loaded.schemaText ?? null, rawOptions), watchedFiles: [loaded.lockPath] }
  }

  private identity(lockText: string | null, schemaText: string | null, rawOptions: unknown): string {
    return sha256Hex(this.host, JSON.stringify([lockText, schemaText, this.version, rawOptions === undefined ? null : rawOptions]))
  }

  private transform(p: object): MappedOutput {
    const project = need(this.projects.get(need(asString(field(p, 'projectHandle')), 'transform: no projectHandle')), 'transform: project is not open')
    return transformFile(this.host, project, need(asString(field(p, 'fileName')), 'transform: no fileName'), need(asString(field(p, 'content')), 'transform: no content'))
  }
}
