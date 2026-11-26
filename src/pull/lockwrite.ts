// sql.lock as text: the one writer of the format that src/mapper/lockfile.ts reads (spec #mapper). It takes the same `Lock`
// that the reader gives, so the two cannot drift apart without a type error or a failing round trip. A statement with one
// form and no flags holds `columns`; one with flags holds `forms`; `params` is left out when the database typed none, and `types` when
// there is no enum or array. Pure.
import type { Lock } from '../mapper/lockfile.ts'
import type { LockColumn, LockForm, LockOrigin, LockParam, LockTableColumn, LockType } from '../mapper/lock.ts'

// The JSON of the file, as types: the names are the ones that lockfile.ts reads.
interface ColumnJson {
  readonly name: string
  readonly table: string | null
  readonly column: string | null
  readonly type: string | null
}

interface FormJson {
  readonly flags: readonly boolean[]
  readonly columns: readonly ColumnJson[]
}

interface TableColumnJson {
  readonly name: string
  readonly type: string
  readonly notNull: boolean
  readonly hasDefault: boolean
  origin?: LockOrigin
}

interface TypeJson {
  readonly enum?: readonly string[]
  readonly array?: string
}

interface LockJson {
  readonly schemaHash: string
  sqliteVersion?: string
  readonly tables: { readonly [name: string]: readonly TableColumnJson[] }
  readonly queries: { readonly [key: string]: QueryJson }
  types?: { readonly [name: string]: TypeJson }
}

interface QueryJson {
  readonly hash: string
  params?: readonly LockParam[]
  columns?: readonly ColumnJson[]
  forms?: readonly FormJson[]
}

function columnJson(c: LockColumn): ColumnJson {
  return { name: c.name, table: c.origin?.table ?? null, column: c.origin?.column ?? null, type: c.type ?? null }
}

function tableColumnJson(c: LockTableColumn): TableColumnJson {
  const json: TableColumnJson = { name: c.name, type: c.type, notNull: c.notNull, hasDefault: c.hasDefault }
  if (c.origin !== undefined) json.origin = c.origin
  return json
}

function formJson(f: LockForm): FormJson {
  return { flags: f.flags, columns: f.columns.map(columnJson) }
}

function typeJson(t: LockType): TypeJson {
  return t.kind === 'enum' ? { enum: t.labels } : { array: t.element }
}

export function lockText(lock: Lock): string {
  const tables: { [name: string]: readonly TableColumnJson[] } = {}
  for (const t of lock.tables) tables[t.name] = t.columns.map(tableColumnJson)
  const queries: { [key: string]: QueryJson } = {}
  for (const [key, s] of lock.statements) {
    const q: QueryJson = { hash: s.hash }
    if (s.lock.params.length > 0) q.params = s.lock.params
    const [only] = s.lock.forms
    if (s.lock.forms.length === 1 && only !== undefined && only.flags.length === 0) q.columns = only.columns.map(columnJson)
    else q.forms = s.lock.forms.map(formJson)
    queries[key] = q
  }
  const json: LockJson = { schemaHash: lock.schemaHash, tables, queries }
  if (lock.sqliteVersion !== undefined) json.sqliteVersion = lock.sqliteVersion
  if (lock.types.size > 0) {
    const types: { [name: string]: TypeJson } = {}
    for (const [name, t] of lock.types) types[name] = typeJson(t)
    json.types = types
  }
  return JSON.stringify(json, null, 2) + '\n'
}
