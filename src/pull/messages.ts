// What the pull tells the user, one line each. A line names the fix. A new message function here must join PullKind and pullSamples at the end of this file.
import { lineColumn } from '../mapper/place.ts'
import type { Finding } from '../mapper/place.ts'
import { coded, messageRows } from '../mapper/problems.ts'
import type { MessageRow } from '../mapper/problems.ts'

// Every message of the pull, one row for each pull-* folder of examples/errors/ (see MESSAGES in mapper/problems.ts).
type PullKind = 'noSchema' | 'schemaError' | 'notStrict' | 'queryError' | 'paramConflict' | 'notInSchema' | 'transaction' | 'noSqlite' | 'noDatabaseUrl' | 'indeterminateType'

const PULL_CODES: { readonly [K in PullKind]: number } = {
  noSchema: 8001,
  schemaError: 8002,
  notStrict: 8003,
  queryError: 8004,
  paramConflict: 8005,
  notInSchema: 8006,
  transaction: 8007,
  noSqlite: 8008,
  noDatabaseUrl: 8009,
  indeterminateType: 8010,
}

export function notStrictMessage(table: string): string {
  return coded(PULL_CODES.notStrict, table + ': not STRICT; add STRICT, or set "sqliteStrict": false')
}

export function queryErrorMessage(message: string): string {
  return coded(PULL_CODES.queryError, message)
}

// A finding of a file as one line: `path:line:column: message`.
export function problemLine(path: string, content: string, f: Finding): string {
  const { line, column } = lineColumn(content, f.at.start)
  return path + ':' + String(line) + ':' + String(column) + ': ' + f.message
}

// A parameter that two forms of a statement get different types for.
export function paramConflictMessage(name: string, first: string, second: string): string {
  return coded(PULL_CODES.paramConflict, 'parameter :' + name + ' is ' + first + ' in one form and ' + second + ' in another: give it one type, for example with a cast')
}

export function noSchemaMessage(schema: string): string {
  return coded(PULL_CODES.noSchema, schema + ' not found: set "schema" to the file that holds the DDL')
}

export const NO_SQLITE_MESSAGE = coded(PULL_CODES.noSqlite, 'this host has no SQLite: run hyper-sql pull with Node 24 or later')

export const NO_DATABASE_URL_MESSAGE = coded(PULL_CODES.noDatabaseUrl, 'DATABASE_URL is not set: with "dialect": "postgres" the pull connects to the database that it names (postgres://user:password@host:port/database?sslmode=disable|require|verify-full)')

// An error of the schema, which is run as one script.
export function schemaErrorMessage(schema: string, why: string): string {
  return coded(PULL_CODES.schemaError, schema + ': ' + why)
}

// A statement of schema.sql that controls the transaction in which the pull applies it.
export function transactionMessage(word: string): string {
  return coded(PULL_CODES.transaction, word.toUpperCase() + ' controls the transaction that the pull rolls back: take it out of the schema file')
}

// An output column that comes from a table that schema.sql did not make (a table of the database, found on the search path).
export function notInSchemaMessage(table: string): string {
  return coded(PULL_CODES.notInSchema, table + ' is not in schema.sql: the lock holds the tables of schema.sql only, so add its CREATE TABLE there')
}

// Postgres refuses a statement with one of these SQLSTATEs when it cannot settle the type of a parameter, as in `:p IS NULL OR col = :p`: it types
// $1 on its own, and the run time sends the same text. 42P18 is indeterminate_datatype (measured on 17.12: `WHERE $1 IS NULL`); 42P08 is
// ambiguous_parameter (the same message for `$1 IS NULL OR col = $1`, where the first use comes before the comparison that gives the type).
const INDETERMINATE_TYPE_SQLSTATES: readonly string[] = ['42P18', '42P08']

export function isIndeterminateType(sqlstate: string | undefined): boolean {
  return sqlstate !== undefined && INDETERMINATE_TYPE_SQLSTATES.includes(sqlstate)
}

const INDETERMINATE_TYPE_HINT = 'Postgres cannot settle the type of a parameter here: write the filter as a part, /*if :p*/ AND col = :p /*end*/, or cast the parameter, :p::type'

// The server's message and one line that names the fix: a part drops the filter when the parameter is left out, a cast gives the type.
export function indeterminateTypeMessage(server: string): string {
  return coded(PULL_CODES.indeterminateType, server + '\n' + INDETERMINATE_TYPE_HINT)
}

const pullSamples: { readonly [K in PullKind]: { readonly kind: K; readonly text: string } } = {
  noSchema: { kind: 'noSchema', text: noSchemaMessage('db/schema.sql') },
  schemaError: { kind: 'schemaError', text: schemaErrorMessage('schema.sql', 'near "TABL": syntax error') },
  notStrict: { kind: 'notStrict', text: notStrictMessage('t') },
  queryError: { kind: 'queryError', text: queryErrorMessage('no such column: x') },
  paramConflict: { kind: 'paramConflict', text: paramConflictMessage('x', 'text', 'int4') },
  notInSchema: { kind: 'notInSchema', text: notInSchemaMessage('t') },
  transaction: { kind: 'transaction', text: transactionMessage('begin') },
  noSqlite: { kind: 'noSqlite', text: NO_SQLITE_MESSAGE },
  noDatabaseUrl: { kind: 'noDatabaseUrl', text: NO_DATABASE_URL_MESSAGE },
  indeterminateType: { kind: 'indeterminateType', text: indeterminateTypeMessage('could not determine data type of parameter $1') },
}

export const PULL_MESSAGES: readonly MessageRow[] = messageRows('pull', Object.values(pullSamples), (s) => PULL_CODES[s.kind], (s) => s.text)
