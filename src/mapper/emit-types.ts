// The types of the virtual modules (spec #files, #mapper): schema.sql.ts, one interface for each table of the lock, and
// the Params and Row interface of a statement. An annotation's type is mapped verbatim and checked with Fits against the type
// that the database solved. Brands are type-only: no value function is written for any type. Every finding is a Problem
// at its place, with `unknown` where its type would stand, so a finding gives one error and no second one. Pure.
import type { DeclareAnnotation, ImportAnnotation } from './annotations.ts'
import type { LockTable, LockTableColumn } from './lock.ts'
import { annotationMessage, annotateMessage, typingMessage } from './problems.ts'
import type { OutCol } from './items.ts'
import type { ParamOut } from './params.ts'
import type { FlagOut, SortOut } from './parts.ts'
import { firstLine } from './place.ts'
import type { Finding, Place } from './place.ts'
import type { ColumnAnnotation, SchemaFile } from './schema.ts'
import type { TypeCtx } from './query.ts'
import { fold } from './scope.ts'
import type { Base } from './scope.ts'
import { VirtualModule } from './spans.ts'
import { propName, quote } from './tsquote.ts'
import type { MappedOutput } from './spans.ts'
import { jsonColumnType } from './reads.ts'
import { conversionsOf, holdsJson, tsOfDbType } from './typemap.ts'

export type ColumnCase = 'preserve' | 'camel'

// What the emitter needs of a project: the typing context, the interface name of each table (by folded name), and row column casing.
export interface EmitCtx extends TypeCtx {
  readonly names: ReadonlyMap<string, string>
  readonly annotations: readonly ColumnAnnotation[] // the `-- @type` annotations of schema.sql, which the reads and binds of a query function follow
  readonly columnCase: ColumnCase
}

// Converts a SQL output column name to the Row interface property name under `columnCase`.
export function columnPropName(columnCase: ColumnCase, name: string): string {
  if (columnCase === 'preserve') return name
  let i = 0
  while (i < name.length && name.charAt(i) === '_') i++
  if (i === name.length) return name
  let out = name.slice(0, i)
  let upper = false
  for (; i < name.length; i++) {
    const ch = name.charAt(i)
    if (ch === '_') {
      let j = i
      while (j < name.length && name.charAt(j) === '_') j++
      if (j === name.length) {
        out += name.slice(i)
        break
      }
      upper = true
      i = j - 1
    } else if (upper) {
      out += ch.toUpperCase()
      upper = false
    } else {
      out += ch
    }
  }
  return out
}

// Names that a table interface may not take: the module reads them (Date through the types option).
const TAKEN = ['Date', 'Fits', 'Guards', 'Problem', 'NonNullable', 'ReadonlyArray', 'Uint8Array']

export function pascal(name: string): string {
  const joined = name.split(/[^A-Za-z0-9]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('')
  if (joined === '') return 'Table'
  return /^[0-9]/.test(joined) ? '_' + joined : joined
}

export function emitCtx(base: TypeCtx, annotations: readonly ColumnAnnotation[], columnCase: ColumnCase = 'preserve'): EmitCtx {
  const used = new Set<string>(TAKEN)
  const names = new Map<string, string>()
  for (const t of base.tables) {
    let n = pascal(t.name)
    while (used.has(n)) n += '_'
    used.add(n)
    names.set(fold(t.name), n)
  }
  return { ...base, names, annotations, columnCase }
}

function tableOf(ctx: TypeCtx, table: string): LockTable | undefined {
  return ctx.tables.find((t) => fold(t.name) === fold(table))
}

function columnOf(ctx: TypeCtx, table: string, column: string): LockTableColumn | undefined {
  const t = tableOf(ctx, table)
  return t === undefined ? undefined : t.columns.find((c) => fold(c.name) === fold(column))
}

// The TS type of a base type that is `nullable` or not. A table column is `S.Users['id']`, so that DDL annotations and
// go-to-definition flow through; the column's own type holds `| null` when the lock allows NULL.
function typeText(ctx: EmitCtx, m: VirtualModule, base: Base, nullable: boolean): string {
  if (base.kind === 'ts') return nullable ? base.text + ' | null' : base.text
  m.useSchema()
  const ref = 'S.' + (ctx.names.get(fold(base.table)) ?? pascal(base.table)) + '[' + quote(base.column) + ']'
  const columnNull = !(columnOf(ctx, base.table, base.column)?.notNull ?? false)
  if (nullable === columnNull) return ref
  return nullable ? ref + ' | null' : 'NonNullable<' + ref + '>'
}

// What an annotation's type is checked against: the solved type, or one of the conversions that an annotation may declare over its database type.
function solvedFor(ctx: EmitCtx, m: VirtualModule, base: Base, nullable: boolean): string {
  const dbType = base.kind === 'ts' ? base.db : columnOf(ctx, base.table, base.column)?.type
  const extra = conversionsOf(ctx.dialect, ctx.types, dbType)
  const solved = typeText(ctx, m, base, nullable)
  return extra === '' ? solved : extra + ' | ' + solved
}

// The member's type with its annotation: `Fits<T, solved>` when the database solved a type, else the annotation's text alone.
function declared(m: VirtualModule, type: Place, solved: string | undefined): void {
  if (solved === undefined) m.body.verbatim(type)
  else m.fits(type, solved)
}

export function annotationOf(annotations: readonly DeclareAnnotation[], name: string): DeclareAnnotation | undefined {
  return annotations.find((n) => fold(n.name) === fold(name))
}

// `-- @import { A } from './x.ts'` is copied verbatim after `import type`, so go-to-definition and rename work on it.
export function importLines(m: VirtualModule, imports: readonly ImportAnnotation[]): void {
  for (const n of imports) {
    m.head.raw('import type ')
    m.head.verbatim(n.text)
    m.head.raw('\n')
  }
}

// One member of a Row: the key is the word that names the column when the SQL has one (so go-to-definition and rename work on it), else an atom over the whole select item.
function rowMember(ctx: EmitCtx, m: VirtualModule, col: OutCol, prop: string, annotations: readonly DeclareAnnotation[], problems: Finding[]): void {
  const annotation = annotationOf(annotations, col.name)
  m.body.raw('  ')
  if (col.ref === undefined) m.body.atom(propName(prop), col.at)
  else m.body.name(propName(prop), col.ref)
  m.body.raw(': ')
  if (col.type.kind === 'annotate') {
    if (annotation === undefined) {
      m.body.raw('unknown')
      problems.push({ at: col.at, message: annotateMessage('col', col.name, col.type.why) })
    } else {
      declared(m, annotation.type, undefined)
    }
  } else if (col.type.kind === 'json') {
    const solved = jsonColumnType(ctx, col.type.shape)
    if (annotation === undefined) m.body.raw(solved)
    else declared(m, annotation.type, solved)
  } else {
    if (annotation === undefined) m.body.raw(typeText(ctx, m, col.type.base, col.type.nullable))
    else declared(m, annotation.type, solvedFor(ctx, m, col.type.base, col.type.nullable))
  }
  m.body.raw('\n')
}

export interface RowMember {
  readonly col: OutCol
  readonly index: number
  readonly prop: string
}

// The columns of a form that get a Row member, each with its place in the result row and its TS property name.
// A SQL duplicate is already a finding in items.ts; a distinct SQL column that collides after columnCase mapping is returned in `collisions`.
export function rowMembers(columnCase: ColumnCase, cols: readonly OutCol[]): { readonly members: readonly RowMember[]; readonly collisions: readonly { readonly col: OutCol; readonly prop: string }[] } {
  const seenSql = new Set<string>()
  const seenProp = new Set<string>()
  const members: RowMember[] = []
  const collisions: { readonly col: OutCol; readonly prop: string }[] = []
  cols.forEach((col, index) => {
    if (col.name === '') return
    const folded = fold(col.name)
    if (seenSql.has(folded)) return
    seenSql.add(folded)
    const prop = columnPropName(columnCase, col.name)
    if (seenProp.has(prop)) {
      collisions.push({ col, prop })
      return
    }
    seenProp.add(prop)
    members.push({ col, index, prop })
  })
  return { members, collisions }
}

// `export interface name { .. }` over the output columns of one form.
export function rowInterface(ctx: EmitCtx, m: VirtualModule, name: string, cols: readonly OutCol[], annotations: readonly DeclareAnnotation[], problems: Finding[]): void {
  const { members, collisions } = rowMembers(ctx.columnCase, cols)
  for (const c of collisions) problems.push({ at: c.col.at, message: typingMessage({ kind: 'duplicate', name: c.prop }) })
  m.body.raw('export interface ' + name + ' {\n')
  for (const { col, prop } of members) rowMember(ctx, m, col, prop, annotations, problems)
  m.body.raw('}\n')
}

// The type that a typed parameter has: a list is an array of the base type (the database binds it once, as JSON or an array).
function paramText(ctx: EmitCtx, m: VirtualModule, p: Extract<ParamOut['type'], { kind: 'typed' }>): string {
  if (p.list === 'scalar') return typeText(ctx, m, p.base, p.nullable)
  return 'ReadonlyArray<' + typeText(ctx, m, p.base, false) + '>' + (p.nullable ? ' | null' : '')
}

// `export interface name { .. }` over the parameters, then the flags and the sorts. The key is the name of the first
// use, verbatim; a parameter of a /*if :p*/ part may be left out; a flag is `f?: boolean`; a sort is `p?:` its choice names.
export function paramsInterface(ctx: EmitCtx, m: VirtualModule, name: string, params: readonly ParamOut[], flags: readonly FlagOut[], sorts: readonly SortOut[], annotations: readonly DeclareAnnotation[], problems: Finding[]): void {
  m.body.raw('export interface ' + name + ' {\n')
  for (const p of params) {
    const annotation = annotationOf(annotations, p.name)
    m.body.raw('  ')
    m.body.name(propName(p.name), { start: p.at.start + 1, length: p.at.length - 1 }) // :name without its colon
    m.body.raw(p.optional ? '?: ' : ': ')
    if (p.type.kind === 'annotate') {
      if (annotation === undefined) {
        m.body.raw('unknown')
        problems.push({ at: p.at, message: annotateMessage('param', p.name, p.type.why) })
      } else {
        declared(m, annotation.type, undefined)
      }
    } else if (annotation === undefined) {
      m.body.raw(paramText(ctx, m, p.type))
    } else {
      declared(m, annotation.type, p.type.list === 'scalar' ? solvedFor(ctx, m, p.type.base, p.type.nullable) : paramText(ctx, m, p.type))
    }
    m.body.raw('\n')
  }
  for (const f of flags) {
    m.body.raw('  ')
    m.body.atom(propName(f.name), f.at)
    m.body.raw('?: boolean\n')
  }
  for (const s of sorts) {
    m.body.raw('  ')
    m.body.atom(propName(s.name), s.at)
    m.body.raw('?: ' + (s.choices.length === 0 ? 'never' : s.choices.map(quote).join(' | ')) + '\n') // no choices: the sort mark is already a Problem
  }
  m.body.raw('}\n')
}

// schema.sql.ts: one interface for each table of the lock. Each column name maps to its DDL token. `findings` are the
// findings of the schema file; the ones that the lock adds (an annotation on no column of the lock, a type with no TS type) are added here.
export function schemaModule(ctx: EmitCtx, source: string, schema: SchemaFile, findings: readonly Finding[]): MappedOutput {
  const m = new VirtualModule(source, undefined)
  const problems: Finding[] = [...findings]
  const text = (at: { readonly start: number; readonly length: number }): string => source.slice(at.start, at.start + at.length)
  const annotations = schema.types.filter((t) => {
    const known = columnOf(ctx, t.table, t.column) !== undefined
    if (!known) problems.push({ at: t.annotation.at, message: annotationMessage({ kind: 'typeNotInSchema', table: t.table, column: t.column }) })
    return known
  })
  const imported = new Map<string, string>() // a type name to the module that gives it
  const reserved = new Set<string>([...TAKEN, ...ctx.names.values()])
  for (const t of annotations) {
    const from = t.annotation.from
    if (from === undefined) continue
    for (const place of t.annotation.check === undefined ? [t.annotation.type] : [t.annotation.type, t.annotation.check]) {
      const name = text(place)
      const had = imported.get(name)
      if (reserved.has(name)) {
        problems.push({ at: t.annotation.at, message: annotationMessage({ kind: 'typeNameTaken', name }) })
      } else if (had === undefined) {
        imported.set(name, text(from))
        m.head.raw('import type { ')
        m.head.verbatim(place)
        m.head.raw(' } from ')
        m.head.verbatim(from)
        m.head.raw('\n')
      } else if (had !== text(from)) {
        problems.push({ at: t.annotation.at, message: annotationMessage({ kind: 'twoSources', name }) })
      }
    }
  }
  for (const table of ctx.tables) {
    m.body.raw('export interface ' + (ctx.names.get(fold(table.name)) ?? pascal(table.name)) + ' {\n')
    for (const col of table.columns) {
      const def = schema.columns.find((d) => fold(d.table) === fold(table.name) && fold(d.column) === fold(col.name))
      const annotation = annotations.find((t) => fold(t.table) === fold(table.name) && fold(t.column) === fold(col.name))
      const solved = tsOfDbType(ctx.dialect, ctx.types, col.type)
      m.body.raw('  ')
      if (def === undefined) m.body.raw(propName(col.name))
      else m.body.name(propName(col.name), def.at)
      m.body.raw(': ')
      if (annotation !== undefined) {
        const extra = conversionsOf(ctx.dialect, ctx.types, col.type)
        if (annotation.annotation.check !== undefined && !holdsJson(ctx.dialect, col.type)) problems.push({ at: annotation.annotation.at, message: annotationMessage({ kind: 'checkColumn', table: table.name, column: col.name, type: col.type }) })
        // The check form declares JSON text as any type: its base type is `unknown`, and the check function proves the type.
        declared(m, annotation.annotation.type, annotation.annotation.check !== undefined ? 'unknown' : solved === undefined || extra === '' ? solved : extra + ' | ' + solved)
      } else if (solved === undefined) {
        m.body.raw('unknown')
        problems.push({ at: def?.at ?? firstLine(source), message: annotationMessage({ kind: 'columnType', table: table.name, column: col.name, type: col.type }) })
      } else {
        m.body.raw(solved)
      }
      m.body.raw((col.notNull ? '' : ' | null') + '\n')
    }
    m.body.raw('}\n')
  }
  for (const t of annotations) if (t.annotation.check !== undefined) m.guards(t.annotation.check, t.annotation.type)
  problems.forEach((f, i) => m.problem(f.message, f.at, i))
  return m.output()
}
