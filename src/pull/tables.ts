// The tables and views of the schema as the database sees them (spec #mapper, "The pull"): every column with its type,
// NOT NULL and whether an INSERT may leave it out. The lock's tables are the one owner of these. A view is a table of the lock, with
// every column nullable and none with a default. Pure: the database comes from the Host.
import type { SqliteDatabase } from '../host.ts'
import type { LockTable, LockTableColumn } from '../mapper/lock.ts'
import type { MapperOptions } from '../mapper/protocol.ts'
import { notStrictMessage } from './messages.ts'
import { integer, rowsOf, text, textOrNull } from './rows.ts'

interface TableKind {
  readonly name: string
  readonly view: boolean
  readonly strict: boolean
  readonly withoutRowid: boolean
}

// The ordinary tables and the views: not a virtual table (FTS5) or the shadow tables that a virtual table makes, and not SQLite's own.
function tableKinds(db: SqliteDatabase): readonly TableKind[] {
  return rowsOf(db, "SELECT name, type, strict, wr FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name", []).map((r) => ({
    name: text(r, 0),
    view: text(r, 1) === 'view',
    strict: integer(r, 2) === 1,
    withoutRowid: integer(r, 3) === 1,
  }))
}

// The columns of a view. The declared type is that of the table column that a bare column of the view reads, and '' for an expression:
// the mapper then asks for an annotation. The origin is the table column that a query over the view column reports, so the mapper can match
// it (the position of a column is the same in pragma_table_xinfo and in SELECT *). Nothing says that a view column is not NULL.
function viewColumns(db: SqliteDatabase, name: string): readonly LockTableColumn[] {
  const info = rowsOf(db, 'SELECT name, type FROM pragma_table_xinfo(?1) WHERE hidden <> 1', [name])
  const origins = db.prepare('SELECT * FROM "' + name.split('"').join('""') + '"').columns()
  return info.map((r, i): LockTableColumn => {
    const from = origins[i]
    const origin = from === undefined || from.table === null || from.column === null ? undefined : { table: from.table, column: from.column }
    return { name: text(r, 0), type: text(r, 1), notNull: false, hasDefault: false, origin }
  })
}

// The columns of a table, the generated ones too (pragma_table_xinfo; hidden 0 is a column, 2 and 3 are generated virtual and
// stored; 1 is a hidden column of a virtual table, which is no column of the lock). A generated column takes its value from
// its expression, so an INSERT may leave it out. SQLite gives NOT NULL only for a declared NOT NULL; three more columns
// cannot hold NULL: the primary key of a STRICT table (probed: the insert fails), of a WITHOUT ROWID table, and an INTEGER
// PRIMARY KEY (the rowid, which takes a value when it is left out and so has a default too). Any other primary key may hold NULL.
function columnsOf(db: SqliteDatabase, t: TableKind): readonly LockTableColumn[] {
  if (t.view) return viewColumns(db, t.name)
  const info = rowsOf(db, 'SELECT name, type, "notnull", dflt_value, pk, hidden FROM pragma_table_xinfo(?1) WHERE hidden <> 1', [t.name])
  const keyColumns = info.filter((r) => integer(r, 4) > 0).length
  return info.map((r): LockTableColumn => {
    const type = text(r, 1)
    const key = integer(r, 4) > 0
    const rowid = key && keyColumns === 1 && !t.withoutRowid && type.toUpperCase() === 'INTEGER'
    return {
      name: text(r, 0),
      type,
      notNull: integer(r, 2) === 1 || (key && (t.strict || t.withoutRowid || rowid)),
      hasDefault: textOrNull(r, 3) !== undefined || rowid || integer(r, 5) >= 2,
      origin: undefined,
    }
  })
}

export interface TablesRead {
  readonly tables: readonly LockTable[]
  // One line for each table that strict mode refuses; none when sqliteStrict is false.
  readonly lines: readonly string[]
}

export function readTables(db: SqliteDatabase, options: Pick<MapperOptions, 'sqliteStrict'>): TablesRead {
  const kinds = tableKinds(db)
  return {
    tables: kinds.map((t) => ({ name: t.name, columns: columnsOf(db, t) })),
    lines: options.sqliteStrict ? kinds.filter((t) => !t.view && !t.strict).map((t) => notStrictMessage(t.name)) : [],
  }
}
