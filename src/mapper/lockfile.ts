// sql.lock as the mapper reads it (spec #files, #mapper). The pull writes it as JSON; this file is the one reader. Its
// shape, with the names that the pull must write:
//   { "schemaHash": "..", "sqliteVersion": "3.53.4",
//     "tables":  { "users": [ { "name": "id", "type": "INTEGER", "notNull": true, "hasDefault": true } ] },  (a view is a table; a SQLite view column
//                  that is a bare table column adds "origin": { "table": "users", "column": "id" })
//     "queries": { "src/q.sql":      { "hash": "..", "params": [ { "name": "p", "type": "int4" } ], "columns": [ COLUMN ] },
//                  "src/q.sql#name": { "hash": "..", "forms": [ { "flags": [true], "columns": [ COLUMN ] } ] } },
//     "types":   { "mood": { "enum": ["sad", "ok"] }, "_mood": { "array": "mood" } } }
//   COLUMN = { "name": "id", "table": "users", "column": "id", "type": "INTEGER" }; table, column and type are null when
//   the database gives none. `sqliteVersion` is the SQLite that the pull ran on (SQLite locks only; a Postgres lock has none). A key is the file as the tsconfig folder sees it, with `#name` for a statement of an @name
//   file. `params` may be left out (SQLite). `types` (Postgres: the enums and arrays that the tables and statements use, by pg_type name) may be left out. A statement holds `columns` (one form, no flags) or `forms`. Pure.
import { asArray, asBoolean, asObject, asString, field } from '../json.ts'
import type { LockColumn, LockForm, LockOrigin, LockParam, LockTable, LockTableColumn, LockType, StatementLock } from './lock.ts'

export interface LockStatement {
  // The hash of the statement's SQL when the pull ran (hash.ts).
  readonly hash: string
  readonly lock: StatementLock
}

export interface Lock {
  // The hash of schema.sql when the pull ran.
  readonly schemaHash: string
  // The SQLite version of the pull, so that two engines can be checked against each other (stage 3); undefined in a lock with none.
  readonly sqliteVersion: string | undefined
  readonly tables: readonly LockTable[]
  readonly statements: ReadonlyMap<string, LockStatement>
  // The enums and arrays by pg_type name; none for SQLite.
  readonly types: ReadonlyMap<string, LockType>
}

export type LockRead =
  | { readonly kind: 'ok'; readonly lock: Lock }
  | { readonly kind: 'bad'; readonly why: string } // where the text is not a lock, for the message

class LockError extends Error {}

function objectAt(v: unknown, where: string): object {
  const o = asObject(v)
  if (o === undefined) throw new LockError(where + ' is not an object')
  return o
}

function stringAt(o: object, key: string, where: string): string {
  const s = asString(field(o, key))
  if (s === undefined) throw new LockError(where + '.' + key + ' is not a string')
  return s
}

function arrayAt(o: object, key: string, where: string): readonly unknown[] {
  const a = asArray(field(o, key))
  if (a === undefined) throw new LockError(where + '.' + key + ' is not an array')
  return a
}

// A string, or null for "the database gave none".
function nullableAt(o: object, key: string, where: string): string | undefined {
  const v = field(o, key)
  if (v === null) return undefined
  return stringAt(o, key, where)
}

function originAt(o: object, where: string): LockOrigin | undefined {
  if (field(o, 'origin') === undefined) return undefined
  const origin = objectAt(field(o, 'origin'), where + '.origin')
  return { table: stringAt(origin, 'table', where + '.origin'), column: stringAt(origin, 'column', where + '.origin') }
}

function tableOf(name: string, columns: unknown): LockTable {
  const where = 'tables.' + name
  const list = asArray(columns)
  if (list === undefined) throw new LockError(where + ' is not an array')
  return {
    name,
    columns: list.map((c, i): LockTableColumn => {
      const at = where + '[' + String(i) + ']'
      const o = objectAt(c, at)
      const notNull = asBoolean(field(o, 'notNull'))
      const hasDefault = asBoolean(field(o, 'hasDefault'))
      if (notNull === undefined || hasDefault === undefined) throw new LockError(at + ' needs notNull and hasDefault as true or false')
      return { name: stringAt(o, 'name', at), type: stringAt(o, 'type', at), notNull, hasDefault, origin: originAt(o, at) }
    }),
  }
}

function columnsOf(list: readonly unknown[], where: string): readonly LockColumn[] {
  return list.map((c, i): LockColumn => {
    const at = where + '[' + String(i) + ']'
    const o = objectAt(c, at)
    const table = nullableAt(o, 'table', at)
    const column = nullableAt(o, 'column', at)
    return {
      name: stringAt(o, 'name', at),
      origin: table === undefined || column === undefined ? undefined : { table, column },
      type: nullableAt(o, 'type', at),
    }
  })
}

const NONE: readonly unknown[] = []
const NO_FLAGS: readonly boolean[] = []

function paramsOf(list: readonly unknown[], where: string): readonly LockParam[] {
  return list.map((p, i): LockParam => {
    const at = where + '.params[' + String(i) + ']'
    const o = objectAt(p, at)
    return { name: stringAt(o, 'name', at), type: stringAt(o, 'type', at) }
  })
}

function typeOf(name: string, v: unknown): LockType {
  const at = 'types.' + name
  const o = objectAt(v, at)
  if (field(o, 'enum') !== undefined) {
    return { kind: 'enum', labels: arrayAt(o, 'enum', at).map((l) => { const label = asString(l); if (label === undefined) throw new LockError(at + '.enum holds a value that is not a string'); return label }) }
  }
  return { kind: 'array', element: stringAt(o, 'array', at) }
}

function formOf(f: unknown, at: string): LockForm {
  const o = objectAt(f, at)
  const flags = arrayAt(o, 'flags', at).map((b) => {
    const flag = asBoolean(b)
    if (flag === undefined) throw new LockError(at + '.flags holds a value that is not true or false')
    return flag
  })
  return { flags, columns: columnsOf(arrayAt(o, 'columns', at), at + '.columns') }
}

function statementOf(key: string, v: unknown): LockStatement {
  const where = 'queries.' + key
  const o = objectAt(v, where)
  const params = paramsOf(field(o, 'params') === undefined ? NONE : arrayAt(o, 'params', where), where)
  const hash = stringAt(o, 'hash', where)
  if (field(o, 'forms') === undefined) return { hash, lock: { forms: [{ flags: NO_FLAGS, columns: columnsOf(arrayAt(o, 'columns', where), where + '.columns') }], params } }
  return { hash, lock: { forms: arrayAt(o, 'forms', where).map((f, i) => formOf(f, where + '.forms[' + String(i) + ']')), params } }
}

export function readLock(text: string): LockRead {
  try {
    const root = objectAt(JSON.parse(text), 'the file')
    const tables = Object.entries(objectAt(field(root, 'tables'), 'tables')).map(([name, columns]) => tableOf(name, columns))
    const statements = new Map<string, LockStatement>()
    for (const [key, v] of Object.entries(objectAt(field(root, 'queries'), 'queries'))) statements.set(key, statementOf(key, v))
    const types = new Map<string, LockType>()
    if (field(root, 'types') !== undefined) for (const [name, v] of Object.entries(objectAt(field(root, 'types'), 'types'))) types.set(name, typeOf(name, v))
    const sqliteVersion = field(root, 'sqliteVersion') === undefined ? undefined : stringAt(root, 'sqliteVersion', 'the file')
    return { kind: 'ok', lock: { schemaHash: stringAt(root, 'schemaHash', 'the file'), sqliteVersion, tables, statements, types } }
  } catch (e) {
    if (e instanceof LockError) return { kind: 'bad', why: e.message }
    if (e instanceof SyntaxError) return { kind: 'bad', why: 'not JSON' }
    throw e
  }
}
