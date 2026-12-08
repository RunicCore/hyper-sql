// `unchecked<Row>(db, text, params, decode)` (spec #limits, #runtime): the explicit construct for SQL that is data (a table or column
// chosen at run time, SQL stored in a database). The mapper cannot type such a statement, so the caller states the row type and gives
// `decode`, which reads the cells of one row with the typed reads of decode.ts and convert.ts (or its own checks) and returns the Row.
// Each value is still checked at run time: a decode that refuses is a SqlDecodeError that names the statement (the error of a decode that threw another kind is its `cause`). A SQLite handle gives
// the rows at once; a Postgres handle gives a promise of them, as its own calls do. The statement is its own name in a message.
import { assertNever } from '../never.ts'
import { SqlDecodeError } from './decode.ts'
import type { PgDb, Query, QueryOptions, SqlDb, SqlOutput, SqlValue } from './types.ts'

// Reads one row. `q` names the statement, which the typed reads take for their message.
export type DecodeRow<Row> = (cells: readonly SqlOutput[], q: Query) => Row

function decodeRows<Row>(rows: readonly (readonly SqlOutput[])[], q: Query, decode: DecodeRow<Row>): Row[] {
  const out: Row[] = []
  for (const cells of rows) {
    try {
      out.push(decode(cells, q))
    } catch (e) {
      if (e instanceof SqlDecodeError) throw e
      throw new SqlDecodeError(q.name + ': ' + (e instanceof Error ? e.message : 'the decode function failed'), { cause: e })
    }
  }
  return out
}

function uncheckedSqlite<Row>(db: SqlDb, q: Query, params: readonly SqlValue[], decode: DecodeRow<Row>, options?: QueryOptions): Row[] {
  return decodeRows(db.all(q, params, options), q, decode)
}

async function uncheckedPostgres<Row>(db: PgDb, q: Query, params: readonly SqlValue[], decode: DecodeRow<Row>, options?: QueryOptions): Promise<Row[]> {
  return decodeRows(await db.all(q, params, options), q, decode)
}

export function unchecked<Row>(db: SqlDb, text: string, params: readonly SqlValue[], decode: DecodeRow<Row>, options?: QueryOptions): Row[]
export function unchecked<Row>(db: PgDb, text: string, params: readonly SqlValue[], decode: DecodeRow<Row>, options?: QueryOptions): Promise<Row[]>
export function unchecked<Row>(db: SqlDb | PgDb, text: string, params: readonly SqlValue[], decode: DecodeRow<Row>, options?: QueryOptions): Row[] | Promise<Row[]> {
  const q: Query = { name: text, text, writes: true }
  switch (db.dialect) {
    case 'sqlite': return uncheckedSqlite(db, q, params, decode, options)
    case 'postgres': return uncheckedPostgres(db, q, params, decode, options)
    default: return assertNever(db)
  }
}
