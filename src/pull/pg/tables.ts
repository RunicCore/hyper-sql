// The schema on the server (spec #mapper, "The pull"): schema.sql is applied inside a transaction, in a schema of its own, which
// ROLLBACK ends, so nothing stays on the server. While it is applied, the tables of the schema are read as the server sees them:
// every column with its type, NOT NULL and whether an INSERT may leave it out. pg_attribute is the one owner of these. Pure over a Session.
import { codeTokens, isKeyword } from '../../mapper/lexer.ts'
import type { Token } from '../../mapper/lexer.ts'
import type { LockTable, LockTableColumn } from '../../mapper/lock.ts'
import { numberAt, textAt } from './session.ts'
import type { Session } from './session.ts'
import type { PgTypes } from './types.ts'

const SCRATCH_SCHEMA = 'hyper_sql_pull'

export type Scratch =
  | { readonly kind: 'done' }
  | { readonly kind: 'refused'; readonly message: string } // the server's message for schema.sql

// The first statement of schema.sql that controls the transaction: it would end the transaction that the pull rolls back (or commit
// what must not stay), so the pull refuses the file before it sends anything. A statement starts at the beginning of the text and
// after a `;` outside brackets; a quoted or dollar-quoted text is one token and is never read.
const TRANSACTION_WORDS = ['begin', 'start', 'commit', 'end', 'rollback', 'abort', 'savepoint', 'release']

export function transactionStatement(tokens: readonly Token[]): Token | undefined {
  const code = codeTokens(tokens)
  let start = true
  let depth = 0
  for (let i = 0; i < code.length; i++) {
    const t = code[i]
    if (t === undefined) break
    if (start && (TRANSACTION_WORDS.some((w) => isKeyword(t, w)) || (isKeyword(t, 'prepare') && isKeyword(code[i + 1] ?? t, 'transaction')))) return t // PREPARE TRANSACTION; PREPARE name AS is no transaction statement
    start = false
    if (t.kind === 'open') depth++
    else if (t.kind === 'close') depth--
    else if (t.text === ';' && depth === 0) start = true
  }
  return undefined
}

// Runs `body` while `schema` is applied in a schema of its own inside a transaction, and rolls the transaction back after it. The
// search path is that schema and then public (extension types live there); a schema.sql that sets its own search_path wins, and
// the rollback undoes that too.
export async function inScratchSchema(session: Session, schema: string, body: () => Promise<void>): Promise<Scratch> {
  await session.rows('BEGIN')
  let result: Scratch
  try {
    const applied = await session.simple('CREATE SCHEMA ' + SCRATCH_SCHEMA + '; SET LOCAL search_path = ' + SCRATCH_SCHEMA + ', public; ' + schema)
    if (applied.kind === 'error') {
      result = { kind: 'refused', message: applied.message }
    } else {
      await body()
      result = { kind: 'done' }
    }
  } catch (e) {
    await session.rows('ROLLBACK').catch(() => undefined) // the first error is the one to report: a ROLLBACK that fails too does not hide it
    throw e
  }
  await session.rows('ROLLBACK')
  return result
}

// The OID of the current schema: the one that schema.sql made (or set), where its tables, views and types live.
export const CURRENT_SCHEMA_OID = '(SELECT oid FROM pg_namespace WHERE nspname = current_schema())'

// The ordinary and partitioned tables, the views and the materialized views of the current schema (the one that schema.sql made, or
// set), their columns in order, a column with an identity, a generated value or a default being one that an INSERT may leave out. The
// type is its OID, which PgTypes names. A view is a table of the lock: every column nullable and none with a default,
// whatever pg_attribute says of a view (it holds the NOT NULL and the default of no table).
const TABLES_SQL = `SELECT c.relname, a.attname, a.atttypid, a.attnotnull AND c.relkind IN ('r', 'p'),
  c.relkind IN ('r', 'p') AND (a.atthasdef OR a.attidentity <> '' OR a.attgenerated <> '')
FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
WHERE c.relnamespace = ${CURRENT_SCHEMA_OID} AND c.relkind IN ('r', 'p', 'v', 'm') AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY c.relname, a.attnum`

// Inside inScratchSchema. The types of the columns are loaded into `types`, so its lock types hold the enums and arrays of the tables.
export async function readTables(session: Session, types: PgTypes): Promise<readonly LockTable[]> {
  const tables: { name: string; columns: LockTableColumn[] }[] = []
  const rows = await session.rows(TABLES_SQL)
  await types.load(rows.map((row) => numberAt(row, 2)))
  for (const row of rows) {
    const name = textAt(row, 0)
    let table = tables[tables.length - 1]
    if (table === undefined || table.name !== name) {
      table = { name, columns: [] }
      tables.push(table)
    }
    table.columns.push({ name: textAt(row, 1), type: types.nameOf(numberAt(row, 2)), notNull: textAt(row, 3) === 't', hasDefault: textAt(row, 4) === 't', origin: undefined })
  }
  return tables
}
