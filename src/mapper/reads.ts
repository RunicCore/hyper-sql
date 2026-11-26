// Which typed read and which bind a generated query function uses for each column and parameter (spec #runtime). One
// decision for the two directions: the database type or the annotation decides the kind, and the annotation's `| null` decides
// whether NULL is read or bound. An annotation's TS text is never parsed, only read as words (`T | null`, a union of labels,
// `T[]`): a type that the words do not tell is `unreadable`, never guessed. For Postgres the TS type of the database type
// decides (typemap.ts, with the option `types`), and the reads take the cells that src/runtime/postgres.ts gives.
import { pgTypeNamed } from '../pg-types.ts'
import type { PgCell } from '../pg-types.ts'
import type { EmitCtx } from './emit-types.ts'
import type { OutCol } from './items.ts'
import type { ParamOut } from './params.ts'
import { lockColumnOf } from './query.ts'
import { fold } from './scope.ts'
import type { Base } from './scope.ts'
import { jsonNullable, jsonText } from './json-shape.ts'
import type { JsonLeaf, JsonNode } from './json-shape.ts'
import type { CheckRef, ColumnAnnotation } from './schema.ts'
import { MERGE_ACTIONS, MERGE_ACTION_TS, SQLITE_KINDS, arrayElementOf, dbReadOf, sqliteKind, sqliteKindOfTs, tsOfDbType, tsOfSqliteKind } from './typemap.ts'
import type { SqliteKind } from './typemap.ts'
import { quote } from './tsquote.ts'
import { assertNever } from '../never.ts'

// The reads that an annotation's words choose over the database kind, with the TS type that each gives. `int8` is a Postgres int8 as a number, which a
// annotation asks for over a bigint (or the option `types` makes the base type); `bigint` is a Postgres int8 as it is.
export type Conversion = 'bool' | 'date' | 'int8'
const CONVERSIONS: { readonly [kind in Conversion]: string } = { bool: 'boolean', date: 'Date', int8: 'number' }
export type ReadKind = SqliteKind | Conversion | 'bigint' | 'int64' | 'nil' // `nil`: a Postgres void, which reads as null
export type Converting = Conversion | 'list' | 'array' // a bind that turns the parameter into what the database takes: a list is JSON text (SQLite) or an array literal (Postgres)
export type BindKind = 'plain' | Converting // plain: it binds as it is

// The read of a label and the read and bind of JSON take more than the value (the labels, the check function), so a spec of their own holds it.
const LABEL_FUNCTION = 'label'
const JSON_FUNCTION = 'json'
const JSON_ANY_FUNCTION = 'jsonAny' // no check function: no type argument to make an instance of
const ARRAY_FUNCTION = 'pgCells' // a Postgres array column: the cells of its elements, which a read of the element type then reads
const BINDS: readonly (Converting | typeof JSON_FUNCTION | typeof JSON_ANY_FUNCTION)[] = ['bool', 'date', 'int8', 'json', 'jsonAny', 'list', 'array']

function isConversion(kind: ReadKind): kind is Conversion {
  return kind === 'bool' || kind === 'date' || kind === 'int8'
}

// The TS type that a read gives (a non-null one).
export function returnType(kind: ReadKind): string {
  switch (kind) {
    case 'bool': case 'date': case 'int8': return CONVERSIONS[kind]
    case 'bigint': case 'int64': return 'bigint'
    case 'nil': return 'null'
    default: return tsOfSqliteKind(kind)
  }
}

function readName(kind: ReadKind | typeof LABEL_FUNCTION | typeof JSON_FUNCTION | typeof JSON_ANY_FUNCTION | typeof ARRAY_FUNCTION, nullable: boolean): string {
  return nullable ? kind + 'OrNull' : kind
}

// The function of the run time that turns a parameter into what SQLite takes.
export function bindFunction(kind: Converting | typeof JSON_FUNCTION | typeof JSON_ANY_FUNCTION, nullable: boolean): string {
  return 'bind' + kind.charAt(0).toUpperCase() + kind.slice(1) + (nullable ? 'OrNull' : '')
}

// Every name that a generated module imports from the run time: a statement cannot be named so (emit-fn.ts).
export const RUNTIME_NAMES: readonly string[] = [
  'defineQuery', 'defineForms', 'onFilter', 'onItem', 'unreadable', 'anyJson',
  ...[...SQLITE_KINDS, ...Object.keys(CONVERSIONS), 'bigint', 'int64', 'nil', LABEL_FUNCTION, JSON_FUNCTION, JSON_ANY_FUNCTION, ARRAY_FUNCTION].flatMap((k) => [k, k + 'OrNull']),
  ...BINDS.flatMap((k) => [bindFunction(k, false), bindFunction(k, true)]),
]

function returnText(kind: ReadKind, nullable: boolean): string {
  return returnType(kind) + (nullable ? ' | null' : '')
}

// The `-- @type` annotation of the column that `base` is, if the schema has one.
function annotationOfBase(ctx: EmitCtx, base: Base): ColumnAnnotation | undefined {
  return base.kind === 'column' ? ctx.annotations.find((n) => fold(n.table) === fold(base.table) && fold(n.column) === fold(base.column)) : undefined
}

// What the words of an annotation's type say of the one type they name.
type Named =
  | { readonly kind: 'read'; readonly read: ReadKind } // number, string, boolean, bigint, Date or Uint8Array
  | { readonly kind: 'labels'; readonly labels: readonly Label[] } // a union of string or number literals
  | { readonly kind: 'none' } // no one type that a read proves: a brand, an alias, an interface
const NONE: Named = { kind: 'none' }

interface Declared {
  readonly named: Named
  readonly nullable: boolean // `null` is one of the words
  readonly list: boolean // the one type is an array
}

// One literal of a union: a string (its text with no quotes) or a number.
export type Label = string | number

const TEXT_LABEL = /^('[^']*'|"[^"]*")$/
const NUMBER_LABEL = /^-?\d+(\.\d+)?$/

function labelOf(word: string): Label | undefined {
  if (TEXT_LABEL.test(word)) return word.slice(1, -1)
  return NUMBER_LABEL.test(word) ? Number(word) : undefined
}

// The literals that all the words are, or undefined when one word is no literal.
function labelsOf(words: readonly string[]): readonly Label[] | undefined {
  const out: Label[] = []
  for (const w of words) {
    const l = labelOf(w)
    if (l === undefined) return undefined
    out.push(l)
  }
  return out
}

function readOfWord(word: string): ReadKind | undefined {
  switch (word) {
    case 'number': return 'real'
    case 'string': return 'text'
    case 'boolean': return 'bool'
    case 'bigint': return 'bigint'
    case 'Date': return 'date'
    case 'Uint8Array': return 'blob'
    default: return undefined
  }
}

function namedOf(rest: readonly string[]): Named {
  const [only] = rest
  const labels = rest.length > 0 ? labelsOf(rest) : undefined
  if (labels !== undefined) return { kind: 'labels', labels }
  const read = rest.length === 1 && only !== undefined ? readOfWord(only) : undefined
  return read === undefined ? NONE : { kind: 'read', read }
}

function declaredOf(text: string): Declared {
  const parts = text.split('|').map((x) => x.trim())
  const rest = parts.filter((x) => x !== 'null')
  const [only] = rest
  return {
    named: namedOf(rest),
    nullable: parts.length !== rest.length,
    list: rest.length === 1 && only !== undefined && (only.endsWith('[]') || only.startsWith('ReadonlyArray<') || only.startsWith('Array<')),
  }
}

export type ReadSpec =
  | { readonly kind: 'unreadable' } // no read can prove the type: the call throws, and the statement has a Problem
  // `cast`: the Row member may be a brand over the read's type (a schema annotation, or an annotation of the query that differs from the read's type), so the value is asserted to the member's type.
  | { readonly kind: 'read'; readonly read: ReadKind; readonly nullable: boolean; readonly cast: boolean }
  // A text or a number that is one of the literals of the annotation's union (or the labels of a Postgres enum); the read returns the literal, so no cast follows.
  | { readonly kind: 'label'; readonly labels: readonly Label[]; readonly nullable: boolean }
  // JSON text that a check function proves is a T: the schema's `@type T check f from path` annotation names it, or the mapper writes it for the JSON object or array of the item (json-shape.ts).
  // `cast` is set when an annotation on the query's own column follows.
  | { readonly kind: 'json'; readonly check: JsonCheck; readonly nullable: boolean; readonly cast: boolean }
  // JSON text of a Postgres json or jsonb column that no check function types: any JSON value, an `unknown` (an annotation then needs a cast that tsc proves, `Proves`).
  | { readonly kind: 'jsonAny'; readonly nullable: boolean; readonly cast: boolean }
  // A Postgres array column of one dimension (the server's literal text), each element read as `element` says in the cell that its type gives (`cell`). A multi-dimension value throws.
  | { readonly kind: 'array'; readonly element: ElementRead; readonly cell: PgCell; readonly nullable: boolean; readonly cast: boolean }

const UNREADABLE: ReadSpec = { kind: 'unreadable' }

export type JsonCheck =
  | { readonly kind: 'import'; readonly ref: CheckRef }
  | { readonly kind: 'shape'; readonly shape: JsonNode }

// The read of one element of an array column: a read of the cell (the elements are cells too, as the adapter gives the type's values), or a text that is one of the labels of an enum.
// `nullable` is false only when an annotation said `T[]`: the read then throws at a NULL element.
export type ElementRead =
  | { readonly kind: 'read'; readonly read: ReadKind; readonly nullable: boolean }
  | { readonly kind: 'label'; readonly labels: readonly Label[]; readonly nullable: boolean }

// The function of the run time that reads a column, or one element of an array column, as `spec` says (decode.ts, convert.ts).
export function readFunction(spec: ElementRead | Exclude<ReadSpec, { readonly kind: 'unreadable' }>): string {
  switch (spec.kind) {
    case 'read': return readName(spec.read, spec.nullable)
    case 'label': return readName(LABEL_FUNCTION, spec.nullable)
    case 'array': return readName(ARRAY_FUNCTION, spec.nullable)
    case 'json': return readName(JSON_FUNCTION, spec.nullable)
    case 'jsonAny': return readName(JSON_ANY_FUNCTION, spec.nullable)
    default: return assertNever(spec)
  }
}

// What the database type of a column or expression gives before an annotation says more: one run-time read of the cells that the adapter gives, with the TS type it proves.
type Solved =
  | { readonly kind: 'read'; readonly read: ReadKind; readonly ts: string }
  | { readonly kind: 'labels'; readonly labels: readonly Label[]; readonly ts: string } // a Postgres enum
  | { readonly kind: 'json'; readonly ts: string } // a Postgres json or jsonb column: `unknown`

function solvedRead(read: ReadKind): Extract<Solved, { readonly kind: 'read' }> {
  return { kind: 'read', read, ts: returnType(read) }
}

function solvedSqlite(kind: SqliteKind | undefined): Solved | undefined {
  return kind === undefined ? undefined : { kind: 'read', read: kind, ts: tsOfSqliteKind(kind) }
}

// The Postgres type of the TS type `ts` that the type map gave it (`db`: its name, when it has one). A type with no read here (an array, which `elementOf` reads, or a type that no TS type names) is undefined.
// `ts` is a number for the types that the adapter parses to numbers and for int8 under the option `types`: only the database type tells the two apart (`dbReadOf`).
function solvedPostgres(ctx: EmitCtx, ts: string | undefined, db: string | undefined): Solved | undefined {
  if (ts === undefined) return undefined
  if (ts === MERGE_ACTION_TS) return { kind: 'labels', labels: MERGE_ACTIONS, ts }
  const byDb = dbReadOf(ctx.types, db)
  if (byDb?.kind === 'enum') return { kind: 'labels', labels: byDb.labels, ts }
  switch (ts) {
    case 'string': return solvedRead('text')
    case 'number': return solvedRead(byDb?.kind === 'int8' ? 'int8' : 'real')
    case 'bigint': return solvedRead('bigint')
    case 'boolean': return solvedRead('bool')
    case 'Date': return solvedRead('date')
    case 'unknown': return { kind: 'json', ts }
    case 'null': return solvedRead('nil')
    default: return undefined
  }
}

function solvedOf(ctx: EmitCtx, base: Base): Solved | undefined {
  if (base.kind === 'ts') return ctx.dialect === 'sqlite' ? solvedSqlite(sqliteKindOfTs(base.text)) : solvedPostgres(ctx, base.text, base.db)
  const column = lockColumnOf(ctx, base)
  if (column === undefined) return undefined
  return ctx.dialect === 'sqlite' ? solvedSqlite(sqliteKind(column.type)) : solvedPostgres(ctx, tsOfDbType('postgres', ctx.types, column.type), column.type)
}

// The database type that a base type stands for, when it has one: a literal's, or the lock's type of the column.
function dbTypeOf(ctx: EmitCtx, base: Base): string | undefined {
  return base.kind === 'ts' ? base.db : lockColumnOf(ctx, base)?.type
}

// The elements of a Postgres array column or parameter, or undefined when the base is no array, or its elements have no read (JSON: its element would be `unknown`, an array that no native build has shown here). The elements read as the element
// type reads outside an array, so `solvedPostgres` of the element type decides, and the cell is the one that the element type's parser gives. (Not in `solvedOf`: an array is no one read, and `bindOf` takes the element of an array parameter.)
function elementOf(ctx: EmitCtx, base: Base): { readonly solved: Extract<Solved, { readonly kind: 'read' | 'labels' }>; readonly cell: PgCell } | undefined {
  if (ctx.dialect !== 'postgres') return undefined
  const element = arrayElementOf(ctx.types, dbTypeOf(ctx, base))
  if (element === undefined) return undefined
  const solved = solvedPostgres(ctx, tsOfDbType('postgres', ctx.types, element), element)
  return solved === undefined || solved.kind === 'json' ? undefined : { solved, cell: pgTypeNamed(element)?.cell ?? 'text' }
}

// The leaf of a SQLite column or cast by its declared type name, by the affinity rules (https://www.sqlite.org/datatype3.html, 3.1): an integer type is an integer (a
// STRICT column is INT or INTEGER), REAL, FLOAT and DOUBLE are a double, and a TEXT, CHAR or CLOB type is text. Every other type has none that holds for every value:
// NUMERIC and DECIMAL keep an integer or a double as it fits, a DATE has no JSON form, and a blob or ANY holds any value.
function sqliteLeafOf(ctx: EmitCtx, base: Base, type: string): JsonLeaf {
  const t = type.toLowerCase()
  if (t.includes('int')) {
    const schema = annotationOfBase(ctx, base)
    const named = schema === undefined ? undefined : declaredOf(schema.type).named
    return named?.kind === 'read' && named.read === 'bool' ? { kind: 'flag' } : { kind: 'number', range: 'safe' }
  }
  if (t.includes('real') || t.includes('floa') || t.includes('doub')) return { kind: 'number', range: 'finite' }
  return t.includes('char') || t.includes('clob') || t.includes('text') ? { kind: 'string' } : { kind: 'unknown' }
}

// What a database type holds inside JSON (typemap.ts holds the column types): int8 is a number, which the check refuses above 2^53, a timestamp is text,
// a SQLite INTEGER that its schema annotation types as a boolean is 0 or 1, and a type with no read here (numeric, whose digits a JSON number would round; a domain,
// whose name the type map does not know; an array, a blob, JSON) is `unknown`. A cast in the SQL gives a numeric a type: `x::text` or `x::float8`.
function jsonLeafOf(ctx: EmitCtx, base: Base): JsonLeaf {
  const declared = dbTypeOf(ctx, base)
  if (ctx.dialect === 'sqlite' && declared !== undefined) return sqliteLeafOf(ctx, base, declared)
  const solved = solvedOf(ctx, base)
  if (solved === undefined) return { kind: 'unknown' }
  if (solved.kind === 'labels') return { kind: 'labels', labels: solved.labels }
  if (solved.kind === 'json') return { kind: 'unknown' }
  if (ctx.dialect === 'postgres' && dbTypeOf(ctx, base)?.toLowerCase() === 'numeric') return { kind: 'unknown' }
  switch (solved.read) {
    case 'real': return { kind: 'number', range: 'finite' }
    case 'int': case 'int8': case 'bigint': case 'int64': return { kind: 'number', range: 'safe' } // a SQLite integer type is read by sqliteLeafOf, which also sees a boolean annotation
    case 'text': case 'date': return { kind: 'string' }
    case 'bool': return { kind: 'boolean' }
    case 'blob': case 'scalar': case 'nil': return { kind: 'unknown' }
    default: return assertNever(solved.read)
  }
}

// The TS type of a JSON column and the body of the check function that tests its parsed value.
export function jsonOf(ctx: EmitCtx, shape: JsonNode): { readonly type: string; readonly test: string } {
  return jsonText(shape, (base) => jsonLeafOf(ctx, base))
}

// The type of the Row member of a JSON column, with the NULL that its array may be.
export function jsonColumnType(ctx: EmitCtx, shape: JsonNode): string {
  return jsonOf(ctx, shape).type + (jsonNullable(shape) ? ' | null' : '')
}

// The TS type of an array column read as `element` says: `T[]` when no element can be NULL, else `(T | null)[]` (the type of the type map, which a read proves).
export function arrayType(element: ElementRead): string {
  const text = element.kind === 'read' ? returnType(element.read) : element.labels.map((l) => (typeof l === 'string' ? quote(l) : String(l))).join(' | ')
  const inner = element.nullable ? text + ' | null' : text
  return (inner.includes(' ') ? '(' + inner + ')' : inner) + '[]'
}

const NULL_TAIL = /\s*\|\s*null$/
const PLAIN_WORD = /^([\w$.]+|'[^']*'|"[^"]*")$/

// Whether the words of an annotation say an array with no NULL element: `T[]` or `(A | B)[]` of plain words (a name, a literal), then the `| null` of the column if it has one. Any other words
// (`(T | null)[]`, `readonly T[]`, `T[][]`, `ReadonlyArray<T>`) say no such thing.
function itemsNeverNull(text: string | undefined): boolean {
  const words = text === undefined ? '' : text.trim().replace(NULL_TAIL, '')
  if (!words.endsWith('[]')) return false
  const element = words.slice(0, -2).trim()
  const each = element.startsWith('(') && element.endsWith(')') ? element.slice(1, -1).split('|').map((w) => w.trim()) : [element]
  return each.every((w) => w !== 'null' && PLAIN_WORD.test(w))
}

// The read of an array column. An annotation `T[]` says that no element is NULL (the element read then does not allow it, and a NULL element throws); any other annotation, or none, leaves the elements `| null`,
// as the database type does. `text` is the words of the annotation (the query's, else the schema's), `annotation` the query's own, which a cast follows when it differs from what the read gives.
function arrayRead(ctx: EmitCtx, base: Base, text: string | undefined, nullable: boolean, fromSchema: boolean, annotation: string | undefined): ReadSpec | undefined {
  const found = elementOf(ctx, base)
  if (found === undefined) return undefined
  const itemNullable = !itemsNeverNull(text)
  const element: ElementRead = found.solved.kind === 'read' ? { kind: 'read', read: found.solved.read, nullable: itemNullable } : { kind: 'label', labels: found.solved.labels, nullable: itemNullable }
  return { kind: 'array', element, cell: found.cell, nullable, cast: fromSchema || (annotation !== undefined && annotation.trim() !== arrayType(element) + (nullable ? ' | null' : '')) }
}

// Whether every literal of a union can be what a column of this database type holds: text for a string, a number for a number.
function labelsFit(labels: readonly Label[], solved: Solved | undefined): boolean {
  if (solved === undefined || solved.kind === 'json') return true
  if (solved.kind === 'labels') return labels.every((l) => typeof l === 'string')
  if (solved.read === 'scalar') return true
  return labels.every((l) => (typeof l === 'string' ? solved.read === 'text' : solved.read === 'int' || solved.read === 'real'))
}

// The conversion that an annotation's word asks for over the solved type: boolean and Date over any type, and number over a Postgres bigint.
function conversionOf(word: ReadKind | undefined, solved: Solved | undefined): Conversion | undefined {
  if (word === undefined) return undefined
  if (word === 'bool' || word === 'date') return word
  return word === 'real' && solved?.kind === 'read' && solved.read === 'bigint' ? 'int8' : undefined
}

// A SQLite INTEGER that an annotation asks for as a bigint: `int64` reads the bigint cell (Postgres int8 is `bigint`, which reads the server's text), and the type that a bind then takes.
function bigintOver(word: ReadKind | undefined, solved: Solved | undefined): Extract<Solved, { readonly kind: 'read' }> | undefined {
  return word === 'bigint' && solved?.kind === 'read' && solved.read === 'int' ? solvedRead('int64') : undefined
}

// The read for the words of a type over a database type (`solved`, undefined for an expression that only an annotation types). A conversion
// and any annotation over an ANY column change the read; any other type keeps the one of the database type.
function readFrom(named: Named, solved: Solved | undefined, nullable: boolean, fromSchema: boolean, annotation: string | undefined): ReadSpec {
  if (named.kind === 'labels' && labelsFit(named.labels, solved)) return { kind: 'label', labels: named.labels, nullable }
  if (solved?.kind === 'labels') return { kind: 'label', labels: solved.labels, nullable }
  if (solved?.kind === 'json') return { kind: 'jsonAny', nullable, cast: fromSchema || annotation !== undefined }
  const word = named.kind === 'read' ? named.read : undefined
  const read = conversionOf(word, solved) ?? bigintOver(word, solved)?.read ?? (word !== undefined && word !== 'bigint' && (solved === undefined || solved.read === 'scalar') ? word : solved?.read)
  if (read === undefined) return UNREADABLE
  return { kind: 'read', read, nullable, cast: fromSchema || (annotation !== undefined && annotation.trim() !== returnText(read, nullable)) }
}

// The read of one output column. `annotation` is the text of its `@col` annotation; with none, the schema's `@type` annotation of the column decides what
// the Row member's words say. An annotation may narrow `T | null` to `T`: the read then does not allow NULL, which proves the claim on every row.
export function readOf(ctx: EmitCtx, col: OutCol, annotation: string | undefined): ReadSpec {
  const declared = annotation === undefined ? undefined : declaredOf(annotation)
  if (col.type.kind === 'json') return { kind: 'json', check: { kind: 'shape', shape: col.type.shape }, nullable: declared === undefined ? jsonNullable(col.type.shape) : declared.nullable, cast: annotation !== undefined }
  if (col.type.kind === 'annotate') return declared === undefined ? UNREADABLE : readFrom(declared.named, undefined, declared.nullable, false, annotation)
  const solved = solvedOf(ctx, col.type.base)
  const schema = annotationOfBase(ctx, col.type.base)
  const nullable = declared === undefined ? col.type.nullable : declared.nullable
  const shown = declared ?? (schema === undefined ? undefined : declaredOf(schema.type))
  if (solved === undefined) return arrayRead(ctx, col.type.base, annotation ?? schema?.type, nullable, schema !== undefined, annotation) ?? UNREADABLE
  if (schema?.check !== undefined) return { kind: 'json', check: { kind: 'import', ref: schema.check }, nullable, cast: annotation !== undefined } // the schema's check form decides, as the database type does for the others
  return readFrom(shown === undefined ? NONE : shown.named, solved, nullable, schema !== undefined, annotation)
}

export type BindSpec =
  | { readonly kind: 'unreadable' }
  // `takes`: the type that the column takes, set for every plain bind that has an annotation (a brand, an alias, a wrong type): tsc checks the annotation's type against it (check.ts, Takes).
  | { readonly kind: 'bind'; readonly bind: BindKind; readonly nullable: boolean; readonly takes: string | undefined }
  | { readonly kind: 'json'; readonly check: CheckRef; readonly nullable: boolean } // a scalar parameter of a column with the check form
  | { readonly kind: 'jsonAny'; readonly nullable: boolean } // a Postgres json or jsonb parameter that no check function types

// Whether a list of this element type can be written as an array literal: numbers, text, booleans and enum labels.
function listable(solved: Solved | undefined): boolean {
  if (solved === undefined || solved.kind === 'json') return false
  return solved.kind === 'labels' || solved.read === 'real' || solved.read === 'int8' || solved.read === 'bigint' || solved.read === 'text' || solved.read === 'bool'
}

// The bind of one parameter. `annotation` is the text of its `@param` annotation; with none, the schema's `@type` annotation of the column decides.
export function bindOf(ctx: EmitCtx, p: ParamOut, annotation: string | undefined): BindSpec {
  const declared = annotation === undefined ? undefined : declaredOf(annotation)
  const bind = (d: Declared | undefined, list: boolean, nullable: boolean, solved: Solved | undefined): BindSpec => {
    const named = d === undefined ? NONE : d.named
    const word = named.kind === 'read' ? named.read : undefined
    const converted = conversionOf(word, solved)
    const isList = list || d?.list === true
    if (ctx.dialect === 'postgres' && solved === undefined && p.type.kind === 'typed') return { kind: 'unreadable' } // a type with no bind: an array whose element has no read
    if (converted === undefined && isList && ctx.dialect === 'postgres' && !listable(solved) && p.type.kind === 'typed') return { kind: 'unreadable' }
    if (converted === undefined && !isList && solved?.kind === 'json') return { kind: 'jsonAny', nullable }
    const own: BindKind | undefined = solved?.kind === 'read' && isConversion(solved.read) ? solved.read : undefined // a Postgres bool, Date or int8-as-number column converts with no annotation
    const kind: BindKind = converted ?? (isList ? (ctx.dialect === 'postgres' ? 'array' : 'list') : own ?? 'plain')
    return { kind: 'bind', bind: kind, nullable, takes: kind === 'plain' && d !== undefined ? (solved === undefined ? tsOfSqliteKind('scalar') : (bigintOver(word, solved) ?? solved).ts) : undefined }
  }
  if (p.type.kind === 'annotate') return declared === undefined ? { kind: 'unreadable' } : bind(declared, false, declared.nullable, undefined)
  const nullable = declared === undefined ? p.type.nullable : declared.nullable
  const schema = p.type.list === 'scalar' ? annotationOfBase(ctx, p.type.base) : undefined
  if (schema?.check !== undefined) return { kind: 'json', check: schema.check, nullable }
  const solved = solvedOf(ctx, p.type.base)
  // A Postgres parameter of an array type (from the lock, or compared with or assigned to an array column) binds as the list of `ANY(:p)` does, one array literal, when its element can be written (`listable`).
  const element = solved === undefined && p.type.list === 'scalar' ? elementOf(ctx, p.type.base) : undefined
  return bind(declared ?? (schema === undefined ? undefined : declaredOf(schema.type)), p.type.list !== 'scalar' || element !== undefined, nullable, element === undefined ? solved : element.solved)
}
