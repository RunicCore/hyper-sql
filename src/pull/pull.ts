// hyper-sql pull and pull --check (spec #mapper, "The pull"), over a Host. The pull applies schema.sql to a database (SQLite: in
// memory; Postgres: in a transaction that is rolled back), reads the tables, prepares every statement of every query file and writes sql.lock. The check needs no database:
// the lock is stale when the hash of schema.sql or of a statement differs from the one it holds, the same test that the
// mapper makes at build time (staleFinding). Both read the project the same way (readProject). Pure.
import type { Host, SqliteDatabase } from '../host.ts'
import { assertNever } from '../never.ts'
import { sqlHash, staleFinding } from '../mapper/hash.ts'
import { lex } from '../mapper/lexer.ts'
import type { Token } from '../mapper/lexer.ts'
import type { Lock, LockStatement } from '../mapper/lockfile.ts'
import { readLock } from '../mapper/lockfile.ts'
import { resolvePath, statementKey } from '../mapper/paths.ts'
import { NO_DB_TYPES } from '../mapper/typemap.ts'
import type { MapperOptions } from '../mapper/protocol.ts'
import { badLockMessage, noLockMessage, unclosedMessage } from '../mapper/problems.ts'
import { readQueryFile } from '../mapper/statements.ts'
import type { Statement } from '../mapper/statements.ts'
import { sqlFiles } from './files.ts'
import type { Covers } from './files.ts'
import { lockText } from './lockwrite.ts'
import { NO_DATABASE_URL_MESSAGE, NO_SQLITE_MESSAGE, noSchemaMessage, problemLine, schemaErrorMessage, transactionMessage } from './messages.ts'
import { Describer } from './pg/describe.ts'
import { preparePostgres } from './pg/prepare.ts'
import { DATABASE_URL, openSession, pgMessage, readDatabaseUrl } from './pg/session.ts'
import type { Session } from './pg/session.ts'
import { inScratchSchema, readTables as readPgTables, transactionStatement } from './pg/tables.ts'
import { PgTypes } from './pg/types.ts'
import { prepareStatement } from './prepare.ts'
import { rowsOf, text as cell } from './rows.ts'
import { readTables } from './tables.ts'
import type { TablesRead } from './tables.ts'

interface QueryStatement {
  readonly key: string
  readonly path: string // the file, from the project folder
  readonly content: string
  readonly statement: Statement
  readonly hash: string
}

// What the pull and the check both read: schema.sql and every statement of every query file, with their hashes.
interface Project {
  readonly schema: { readonly path: string; readonly text: string; readonly tokens: readonly Token[]; readonly hash: string } | undefined
  readonly statements: readonly QueryStatement[]
  readonly lines: readonly string[] // what could not be read
}

type Source = Pick<Host, 'readText' | 'list' | 'sha256'>

function readProject(host: Source, options: MapperOptions, covers: Covers, dir: string): Project {
  const schemaPath = resolvePath(dir, options.schema)
  const lines: string[] = []
  const text = host.readText(schemaPath)
  let schema: Project['schema']
  if (text === undefined) {
    lines.push(noSchemaMessage(options.schema))
  } else {
    const lexed = lex(text, options.dialect)
    if (lexed.kind === 'unclosed') lines.push(problemLine(options.schema, text, { at: lexed.at, message: unclosedMessage(lexed.what, lexed.closer) }))
    else schema = { path: schemaPath, text, tokens: lexed.tokens, hash: sqlHash(host, lexed.tokens) }
  }
  const statements: QueryStatement[] = []
  for (const path of sqlFiles(host, dir, covers)) {
    const fileName = resolvePath(dir, path)
    const content = host.readText(fileName)
    if (fileName === schemaPath || content === undefined) continue
    const lexed = lex(content, options.dialect)
    if (lexed.kind === 'unclosed') {
      lines.push(problemLine(path, content, { at: lexed.at, message: unclosedMessage(lexed.what, lexed.closer) }))
      continue
    }
    for (const statement of readQueryFile(lexed.tokens).statements) {
      statements.push({ key: statementKey(dir, fileName, statement.name), path, content, statement, hash: sqlHash(host, statement.tokens) })
    }
  }
  return { schema, statements, lines }
}

export type PullResult =
  | { readonly kind: 'written'; readonly lock: string; readonly tables: number; readonly statements: number }
  | { readonly kind: 'refused'; readonly lines: readonly string[] }

// The lock of a project on a database that holds its schema, or the lines that refuse it.
function lockOn(db: SqliteDatabase, options: MapperOptions, project: Project, schema: { readonly text: string; readonly hash: string }): { readonly lock: Lock | undefined; readonly lines: readonly string[] } {
  const lines: string[] = [...project.lines]
  let read: TablesRead
  try {
    db.exec(schema.text)
    read = readTables(db, options) // a view over a table that does not exist runs here: SQLite checks a view when it is read
  } catch (e) {
    return { lock: undefined, lines: [...lines, schemaErrorMessage(options.schema, e instanceof Error ? e.message : String(e))] }
  }
  lines.push(...read.lines)
  const statements = new Map<string, LockStatement>()
  for (const q of project.statements) {
    const prepared = prepareStatement(db, q.statement)
    if (prepared.kind === 'ok') statements.set(q.key, { hash: q.hash, lock: { forms: prepared.forms, params: [] } })
    else for (const f of prepared.findings) lines.push(problemLine(q.path, q.content, f))
  }
  const sqliteVersion = cell(rowsOf(db, 'SELECT sqlite_version()', [])[0] ?? [], 0)
  return { lock: lines.length > 0 ? undefined : { schemaHash: schema.hash, sqliteVersion, tables: read.tables, statements, types: NO_DB_TYPES }, lines }
}

// The lock that a database made of a project, or the lines that refuse it.
interface Made {
  readonly lock: Lock | undefined
  readonly lines: readonly string[]
}

type Hold = Pick<Host, 'writeText'>

function finish(host: Hold, options: MapperOptions, dir: string, made: Made): PullResult {
  if (made.lock === undefined) return { kind: 'refused', lines: made.lines }
  host.writeText(resolvePath(dir, options.lock), lockText(made.lock))
  return { kind: 'written', lock: options.lock, tables: made.lock.tables.length, statements: made.lock.statements.size }
}

// SQLite: no server, so the pull is synchronous.
export function pullSqlite(host: Host, options: MapperOptions, covers: Covers, dir: string): PullResult {
  const project = readProject(host, options, covers, dir)
  const { schema } = project
  if (schema === undefined) return { kind: 'refused', lines: project.lines }
  const db = host.openSqlite(':memory:')
  if (db === undefined) return { kind: 'refused', lines: [...project.lines, NO_SQLITE_MESSAGE] }
  const made = lockOn(db, options, project, schema)
  db.close()
  return finish(host, options, dir, made)
}

// Postgres: the database that DATABASE_URL names; the schema is applied in a transaction that is rolled back.
async function pullPostgres(host: Host, options: MapperOptions, covers: Covers, dir: string): Promise<PullResult> {
  const project = readProject(host, options, covers, dir)
  const { schema } = project
  if (schema === undefined) return { kind: 'refused', lines: project.lines }
  const control = transactionStatement(schema.tokens)
  if (control !== undefined) return { kind: 'refused', lines: [...project.lines, problemLine(options.schema, schema.text, { at: { start: control.start, length: control.text.length }, message: transactionMessage(control.text) })] }
  const url = host.env(DATABASE_URL)
  if (url === undefined) return { kind: 'refused', lines: [...project.lines, NO_DATABASE_URL_MESSAGE] }
  const read = readDatabaseUrl(url)
  if (read.kind === 'bad') return { kind: 'refused', lines: [...project.lines, read.message] }
  const opened = await openSession(host, read.connection)
  if (opened.kind === 'refused') return { kind: 'refused', lines: [...project.lines, opened.message] }
  const { session } = opened
  try {
    return finish(host, options, dir, await lockOnPostgres(session, options, project, schema))
  } catch (e) {
    return { kind: 'refused', lines: [...project.lines, pgMessage(e)] }
  } finally {
    session.close()
  }
}

async function lockOnPostgres(session: Session, options: MapperOptions, project: Project, schema: { readonly text: string; readonly hash: string }): Promise<Made> {
  const types = new PgTypes(session)
  const describer = new Describer(session, types)
  const scratch = await inScratchSchema(session, schema.text, async () => {
    const lines: string[] = []
    const statements = new Map<string, LockStatement>()
    const tables = await readPgTables(session, types)
    for (const q of project.statements) {
      const prepared = await preparePostgres(describer, q.statement)
      if (prepared.kind === 'ok') statements.set(q.key, { hash: q.hash, lock: { forms: prepared.forms, params: prepared.params } })
      else for (const f of prepared.findings) lines.push(problemLine(q.path, q.content, f))
    }
    return { tables, statements, lines }
  })
  if (scratch.kind === 'refused') return { lock: undefined, lines: [...project.lines, schemaErrorMessage(options.schema, scratch.message)] }
  const { tables, statements, lines } = scratch.value
  const all = [...project.lines, ...lines]
  return { lock: all.length > 0 ? undefined : { schemaHash: schema.hash, sqliteVersion: undefined, tables, statements, types: types.lockTypes() }, lines: all }
}

export async function pull(host: Host, options: MapperOptions, covers: Covers, dir: string): Promise<PullResult> {
  switch (options.dialect) {
    case 'postgres': return pullPostgres(host, options, covers, dir)
    case 'sqlite': return pullSqlite(host, options, covers, dir)
    default: return assertNever(options.dialect)
  }
}

export type CheckResult =
  | { readonly kind: 'fresh'; readonly lock: Lock } // the lock that the files match
  | { readonly kind: 'stale'; readonly lines: readonly string[] }

export function checkLock(host: Source, options: MapperOptions, covers: Covers, dir: string): CheckResult {
  const text = host.readText(resolvePath(dir, options.lock))
  if (text === undefined) return { kind: 'stale', lines: [noLockMessage(options.lock)] }
  const read = readLock(text)
  if (read.kind === 'bad') return { kind: 'stale', lines: [badLockMessage(options.lock, read.why)] }
  const project = readProject(host, options, covers, dir)
  const lines: string[] = [...project.lines]
  if (project.schema !== undefined) {
    const stale = staleFinding(project.schema.text, read.lock.schemaHash, project.schema.hash)
    if (stale !== undefined) lines.push(problemLine(options.schema, project.schema.text, stale))
  }
  for (const q of project.statements) {
    const stale = staleFinding(q.content, read.lock.statements.get(q.key)?.hash, q.hash)
    if (stale !== undefined) lines.push(problemLine(q.path, q.content, stale))
  }
  return lines.length === 0 ? { kind: 'fresh', lock: read.lock } : { kind: 'stale', lines: [...new Set(lines)] } // a file with several stale statements has one line
}
