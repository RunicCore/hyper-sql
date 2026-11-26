// Describe of one statement (spec #mapper, "The pull"): Parse and Describe of the unnamed statement, then Sync. The server gives the
// type of each parameter and, for each output column, its name, type and origin (table OID and attribute number), which the
// Describer turns into names: the type names through PgTypes, and the origins with a read of pg_class and pg_attribute for the pairs
// it has not seen.
// Pure over a Session.
import type { LockOrigin } from '../../mapper/lock.ts'
import type { ColumnDescription } from './frames.ts'
import { describeUnnamed, parseUnnamed, query, sync } from './frames.ts'
import { numberAt, textAt } from './session.ts'
import type { Session } from './session.ts'
import { CURRENT_SCHEMA_OID } from './tables.ts'
import type { PgTypes } from './types.ts'

// The column of a table or view that an output column comes from, and whether schema.sql made it (it is in the schema that the pull applied).
export interface DescribedOrigin extends LockOrigin {
  readonly inSchema: boolean
}

export interface DescribedColumn {
  readonly name: string
  readonly typeName: string // pg_type.typname (int8, text, varchar, _text for an array)
  readonly origin: DescribedOrigin | undefined // undefined when the column is no plain column of a table (an expression, a CTE column)
}

export type Described =
  | { readonly kind: 'ok'; readonly params: readonly string[]; readonly columns: readonly DescribedColumn[] } // params: the type name of $1, $2, ..
  // the server's own message; position: 1-based character (code point) in the text; sqlstate: its SQLSTATE code
  | { readonly kind: 'bad'; readonly message: string; readonly position: number | undefined; readonly sqlstate: string | undefined }

// A failed Parse aborts the transaction, which would lose the schema that the pull applied, so each Describe runs under a savepoint
// that the failure rolls back to. It needs a transaction.
const SAVEPOINT = 'hyper_sql_describe'

// Origins by table OID and column, kept for one transaction (the schema that the OIDs belong to is rolled back with it).
export class Describer {
  private readonly session: Session
  private readonly types: PgTypes
  private readonly origins = new Map<string, DescribedOrigin>()

  constructor(session: Session, types: PgTypes) {
    this.session = session
    this.types = types
  }

  async describe(sql: string): Promise<Described> {
    this.session.send([query('SAVEPOINT ' + SAVEPOINT), parseUnnamed(sql), describeUnnamed(), sync()])
    // Both replies are read to their ReadyForQuery before an error of the savepoint is raised, so none is left in the stream.
    const saved = await this.session.untilReady()
    const replies = await this.session.untilReady()
    for (const m of saved) if (m.kind === 'error') throw new Error('Postgres: ' + m.message)
    let params: readonly number[] = []
    let columns: readonly ColumnDescription[] = []
    let failure: Described | undefined
    for (const m of replies) {
      if (m.kind === 'parameterDescription') params = m.oids
      else if (m.kind === 'rowDescription') columns = m.columns
      else if (m.kind === 'error' && failure === undefined) failure = { kind: 'bad', message: m.message, position: m.position, sqlstate: m.sqlstate }
    }
    if (failure !== undefined) {
      await this.session.rows('ROLLBACK TO SAVEPOINT ' + SAVEPOINT)
      return failure
    }
    await this.types.load([...params, ...columns.map((c) => c.typeOid)])
    await this.originsOf(columns)
    return {
      kind: 'ok',
      params: params.map((oid) => this.types.nameOf(oid)),
      columns: columns.map((c) => ({ name: c.name, typeName: this.types.nameOf(c.typeOid), origin: this.origins.get(originKey(c.tableOid, c.column)) })),
    }
  }

  // One read for the (table, column) pairs not seen yet.
  private async originsOf(columns: readonly ColumnDescription[]): Promise<void> {
    const wanted = columns.filter((c) => c.tableOid !== 0 && c.column > 0 && !this.origins.has(originKey(c.tableOid, c.column)))
    if (wanted.length === 0) return
    const pairs = [...new Set(wanted.map((c) => '(' + String(c.tableOid) + ', ' + String(c.column) + ')'))]
    const sql = 'SELECT a.attrelid, a.attnum, c.relname, a.attname, c.relnamespace = ' + CURRENT_SCHEMA_OID + ' FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid WHERE (a.attrelid, a.attnum) IN (' + pairs.join(', ') + ')'
    for (const row of await this.session.rows(sql)) this.origins.set(originKey(numberAt(row, 0), numberAt(row, 1)), { table: textAt(row, 2), column: textAt(row, 3), inSchema: textAt(row, 4) === 't' })
  }
}

function originKey(tableOid: number, column: number): string {
  return String(tableOid) + ':' + String(column)
}
