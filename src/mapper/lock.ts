// What the mapper reads from sql.lock (spec #files and #mapper): the tables of the schema with their columns. The pull
// writes it; the mapper never writes it. The lock's tables are the one owner of the columns, their types and NOT NULL.

export interface LockTableColumn {
  readonly name: string
  readonly type: string // the database's name for the type (INTEGER, int8)
  readonly notNull: boolean
  // The column has a default: an INSERT that leaves it out gets a value (Postgres atthasdef, an identity or generated column; SQLite dflt_value or an INTEGER PRIMARY KEY).
  readonly hasDefault: boolean
  // A SQLite view column that is a bare column of a table: the origin that the database reports for a query that reads the view column
  // (the table, not the view). Undefined for every other column, and for every Postgres column (Postgres names the view).
  readonly origin: LockOrigin | undefined
}

export interface LockTable {
  readonly name: string
  readonly columns: readonly LockTableColumn[]
}

// What the mapper needs of a Postgres type that is not a base type, by its pg_type name: an enum with its labels in order, or an
// array with the name of its element type (which may itself be an enum). A type that the lock does not list maps by its name (typemap.ts).
export type LockType =
  | { readonly kind: 'enum'; readonly labels: readonly string[] }
  | { readonly kind: 'array'; readonly element: string }

// The source column that the database reports for an output column.
export interface LockOrigin {
  readonly table: string
  readonly column: string
}

// One output column of a statement, as the pull saw it. `origin` and `type` are undefined when the database gives none
// (SQLite for an expression; Postgres for a column of a DML CTE). The type is the database's name for it (int8, TEXT).
export interface LockColumn {
  readonly name: string
  readonly origin: LockOrigin | undefined
  readonly type: string | undefined
}

// The type that the database gave to a parameter (Postgres only; SQLite does not type parameters). `name` has no colon.
export interface LockParam {
  readonly name: string
  readonly type: string
}

// The output columns of one form of a statement with flags: `flags` is the value of each flag, in the order of its first
// mark in the statement. A statement with no flags has one form with no flags.
export interface LockForm {
  readonly flags: readonly boolean[]
  readonly columns: readonly LockColumn[]
}

// What the lock holds for one statement: the output columns of each of its forms and the types of its parameters.
export interface StatementLock {
  readonly forms: readonly LockForm[]
  readonly params: readonly LockParam[]
}
