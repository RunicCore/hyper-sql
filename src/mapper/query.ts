// Typing of a whole statement (spec #rules): the WITH list, subqueries and set operations over the select typing of
// items.ts. A CTE or subquery gives its columns to the outer query by name; the arms of UNION, INTERSECT and EXCEPT are
// typed one by one and joined by position; a recursive CTE is typed again with its own columns until none changes. Pure.
import { assertNever } from '../never.ts'
import type { Dialect } from './dialect.ts'
import { formsOf } from './forms.ts'
import { lockBase, sameItemType, typeItems } from './items.ts'
import type { ItemType, OutCol, SubScope, Typing } from './items.ts'
import type { LockColumn, LockTable, LockTableColumn, StatementLock } from './lock.ts'
import { gateOf, readParts } from './parts.ts'
import type { FlagOut, Gate, PartsRead, SortOut } from './parts.ts'
import { assignedUse, sameUse, typeParams, usesIn } from './params.ts'
import type { Found, ParamOut, ParamUse, Use } from './params.ts'
import { nameOf } from './lexer.ts'
import type { Token } from './lexer.ts'
import type { Finding, Place } from './place.ts'
import { STALE_MESSAGE, partMessage } from './problems.ts'
import { fold, renamed, resolve, sameBase, scopeOf } from './scope.ts'
import type { Base, Col, Scope, ScopeBuild, Sources } from './scope.ts'
import { readShape } from './shape.ts'
import type { Assignment, Body, Cte, Dml, FromTree, Merge, Query, Select, SelectItem } from './shape.ts'
import { sourceUses } from './source.ts'
import { dbReadOf, tsOfDbType } from './typemap.ts'
import type { TypeMap } from './typemap.ts'

export interface TypeCtx {
  readonly dialect: Dialect
  readonly types: TypeMap
  readonly tables: readonly LockTable[]
}

// The typing of a query: its output columns, its findings, and each use of a parameter in it.
export interface QueryTyping extends Typing {
  readonly uses: readonly ParamUse[]
}

// The typing of the source of an INSERT: its findings, and each use of a parameter in it.
export interface SourceTyping {
  readonly findings: readonly Finding[]
  readonly uses: readonly ParamUse[]
}

// The CTEs that a query can read, by folded name.
export type Visible = ReadonlyMap<string, readonly Col[]>

// An output column as a column of a scope entry. A column that needs an annotation is nullable with no base type: the lock
// decides the base type (Postgres) or the user does.
function colOf(c: OutCol): Col {
  return c.type.kind === 'typed' ? { name: c.name, nullable: c.type.nullable, base: c.type.base } : { name: c.name, nullable: true, base: undefined }
}

// The lock's column that a column base names.
export function lockColumnOf(ctx: TypeCtx, base: Extract<Base, { kind: 'column' }>): LockTableColumn | undefined {
  const table = ctx.tables.find((t) => fold(t.name) === fold(base.table))
  if (table === undefined) return undefined
  return table.columns.find((c) => fold(c.name) === fold(base.column))
}

// The TS type of a base type, for comparing the arms of a set operation.
function textOf(ctx: TypeCtx, base: Base): string | undefined {
  if (base.kind === 'ts') return base.text
  const column = lockColumnOf(ctx, base)
  return column === undefined ? undefined : tsOfDbType(ctx.dialect, ctx.types, column.type)
}

// The database type of a base type, for comparing the arms of a set operation (SQLite has none: its type names carry no read).
function dbOf(ctx: TypeCtx, base: Base): string | undefined {
  if (ctx.dialect === 'sqlite') return undefined
  if (base.kind === 'ts') return base.db
  const column = lockColumnOf(ctx, base)
  return column === undefined ? undefined : column.type
}

// The column of a set operation whose arms do not decide its type: Postgres takes the lock's type, SQLite needs an annotation.
function lockType(ctx: TypeCtx, lock: LockColumn | undefined, nullable: boolean): ItemType {
  if (ctx.dialect === 'sqlite') return { kind: 'annotate', why: { kind: 'arms' } }
  const base = lockBase(ctx.dialect, ctx.types, lock)
  if (base === undefined) return { kind: 'annotate', why: { kind: 'dbType', type: lock?.type } }
  return { kind: 'typed', base, nullable }
}

// One column of a set operation, from its arm columns (one for each arm, in order). Nullable when nullable in any arm.
// The base type is the one of the arms when they agree. Arms that agree on the TS type keep their database type when it is the same,
// and drop it when no arm's read depends on it (int2 and int4); a read that does depend on it (int8 as a number, an enum) cannot
// take the type of one arm for all, so those arms are decided like arms that differ: Postgres takes the lock's type, and SQLite, which does not
// say which arm decides, needs an annotation. The lock's origin (SQLite names the origin of one arm) must be an arm column.
function combine(ctx: TypeCtx, arms: readonly (ItemType | undefined)[], lock: LockColumn | undefined): ItemType {
  const typed: Extract<ItemType, { kind: 'typed' }>[] = []
  for (const t of arms) {
    if (t === undefined) return { kind: 'annotate', why: { kind: 'arms' } }
    if (t.kind === 'annotate') return t
    if (t.kind === 'json') return lockType(ctx, lock, true) // the arms' JSON shapes are not joined: the lock's type, as for any other expression
    typed.push(t)
  }
  const [first] = typed
  if (first === undefined) return { kind: 'annotate', why: { kind: 'arms' } }
  const nullable = typed.some((t) => t.nullable)
  const origin = lock?.origin
  if (ctx.dialect === 'sqlite' && origin !== undefined && !typed.some((t) => t.base.kind === 'column' && fold(t.base.table) === fold(origin.table) && fold(t.base.column) === fold(origin.column))) {
    return { kind: 'annotate', why: { kind: 'origin' } }
  }
  if (typed.every((t) => sameBase(t.base, first.base))) return { kind: 'typed', base: first.base, nullable }
  const texts = typed.map((t) => textOf(ctx, t.base))
  const [text] = texts
  if (text !== undefined && texts.every((x) => x === text)) {
    const dbs = typed.map((t) => dbOf(ctx, t.base))
    const [db] = dbs
    if (dbs.every((x) => x === db)) return { kind: 'typed', base: { kind: 'ts', text, db }, nullable }
    if (dbs.every((x) => dbReadOf(ctx.types, x) === undefined)) return { kind: 'typed', base: { kind: 'ts', text, db: undefined }, nullable }
  }
  return lockType(ctx, lock, nullable)
}

// The parameters that one select or statement reads, with the scope that its columns resolve in. `add` keeps the first use of
// a parameter: a form of the outer select (an IN list over json_each) wins over a reading of the same tokens in a subquery.
function readUses(ctx: TypeCtx, found: Found, visible: Visible, add: (u: ParamUse) => void, findings: Finding[]): void {
  found.uses.forEach(add)
  for (const inner of found.nested) {
    const r = readShape(inner)
    if (r.kind === 'bad') {
      findings.push(r.finding)
      continue
    }
    const t = typeQuery(ctx, r.query, [], visible)
    findings.push(...t.findings)
    t.uses.forEach(add)
  }
}

// The column of the target that a value goes to: the one that the column list or the SET names, else the one at its position.
function targetColumn(target: Scope, column: string | undefined, index: number): Col | undefined {
  const entry = target[0]
  if (column === undefined) return entry?.kind === 'known' ? entry.cols[index] : undefined
  const named = resolve(target.slice(0, 1), undefined, column)
  return named.kind === 'found' ? named.col : undefined
}

// The columns that an INSERT gives its values to, in order: its column list, else the columns of the table.
function insertColumns(target: Scope, body: Dml): readonly (Col | undefined)[] {
  const entry = target[0]
  if (body.columns === undefined) return entry?.kind === 'known' ? entry.cols : []
  return body.columns.map((name, i) => targetColumn(target, name, i))
}

// A parameter that is the whole value of an assignment takes the type of the column of the target that it is assigned to.
function assignedColumns(target: Scope, assignments: readonly Assignment[]): ReadonlyMap<number, Use> {
  const out = new Map<number, Use>()
  for (const a of assignments) {
    const [only] = a.value
    if (a.value.length === 1 && only !== undefined && only.kind === 'param') out.set(only.start, assignedUse(targetColumn(target, a.column, a.index)))
  }
  return out
}

// What the typing of one select or statement collects on the way: the findings of its parts, and the first use of each parameter.
class Collector {
  readonly findings: Finding[] = []
  readonly uses = new Map<number, ParamUse>()
  readonly add = (u: ParamUse): void => {
    if (!this.uses.has(u.at.start)) this.uses.set(u.at.start, u)
  }
  sources(ctx: TypeCtx, visible: Visible): Sources {
    return {
      tables: ctx.tables,
      ctes: visible,
      derived: (sub) => {
        const t = typeQuery(ctx, sub, [], visible)
        this.findings.push(...t.findings)
        t.uses.forEach(this.add)
        return t.cols.map(colOf)
      },
    }
  }
}

// The scope of the FROM of a subquery in a select item. Its findings and parameters are not kept: the parameters of a subquery are read by
// readUses, and a finding of a table inside it is no finding today, so it is none now.
function subScopeOf(ctx: TypeCtx, visible: Visible): SubScope {
  return (from) => scopeOf(from, new Collector().sources(ctx, visible))
}

// The scope of one select, with the parameters of the select read in it. `assigned` holds the parameters that are a whole value
// for a column; the other parameters are read from their shapes.
function readArm(ctx: TypeCtx, c: Collector, a: Select, assigned: ReadonlyMap<number, Use>, visible: Visible): ScopeBuild {
  const built = scopeOf(a.from, c.sources(ctx, visible))
  readUses(ctx, usesIn(ctx.dialect, a.tokens, built.scope, assigned, (start) => c.uses.has(start)), visible, c.add, c.findings)
  return built
}

function typeArms(ctx: TypeCtx, arms: readonly Select[], lock: readonly LockColumn[], visible: Visible): QueryTyping {
  const c = new Collector()
  // With several arms the lock's origin belongs to one of them, so the arms are typed without it and `combine` checks it.
  const armLock = arms.length > 1 ? lock.map((x) => ({ ...x, origin: undefined })) : lock
  const typings = arms.map((a) => {
    const built = readArm(ctx, c, a, new Map(), visible)
    return typeItems(ctx.dialect, ctx.types, (b) => textOf(ctx, b), subScopeOf(ctx, visible), a.items, a.group, built, armLock)
  })
  const [first] = typings
  const uses = [...c.uses.values()]
  if (first === undefined) return { cols: [], findings: c.findings, uses }
  c.findings.push(...typings.flatMap((t) => t.findings))
  if (typings.length === 1) return { cols: first.cols, findings: c.findings, uses }
  const cols = first.cols.map((col, i): OutCol => ({ name: col.name, at: col.at, ref: col.ref, type: combine(ctx, typings.map((t) => t.cols[i]?.type), lock[i]) }))
  return { cols, findings: c.findings, uses }
}

// What the three kinds of data-changing statement (INSERT, UPDATE and DELETE; MERGE) share: the parameters are read in `built`,
// the scope of the target table and the other tables of the statement; `assigned` holds the parameters that are a whole value.
function readChange(ctx: TypeCtx, c: Collector, built: ScopeBuild, assigned: ReadonlyMap<number, Use>, tokens: readonly Token[], visible: Visible): void {
  c.findings.push(...built.findings)
  readUses(ctx, usesIn(ctx.dialect, tokens, built.scope, assigned, (start) => c.uses.has(start)), visible, c.add, c.findings)
}

// The row of the RETURNING list: a select list over the scope of the statement. Postgres gives the columns of a DML CTE no
// origin, so no origin is checked.
function returnedRow(ctx: TypeCtx, c: Collector, scope: Scope, returning: readonly SelectItem[] | undefined, lock: readonly LockColumn[], visible: Visible): QueryTyping {
  const returned = typeItems(ctx.dialect, ctx.types, (b) => textOf(ctx, b), subScopeOf(ctx, visible), returning ?? [], undefined, { scope, findings: [] }, lock)
  return { cols: returned.cols, findings: [...c.findings, ...returned.findings], uses: [...c.uses.values()] }
}

// INSERT, UPDATE and DELETE: the parameters are read in the scope of the target table and the other tables of the statement.
function typeDml(ctx: TypeCtx, body: Dml, lock: readonly LockColumn[], visible: Visible): QueryTyping {
  const c = new Collector()
  const sources = c.sources(ctx, visible)
  const target = scopeOf(body.target, sources)
  const others = scopeOf(body.from, sources)
  const built: ScopeBuild = { scope: [...target.scope, ...others.scope], findings: [...target.findings, ...others.findings] }
  readChange(ctx, c, built, assignedColumns(target.scope, body.assignments), body.tokens, visible)
  if (body.source !== undefined) {
    const t = typeSource(ctx, body.source, insertColumns(target.scope, body), visible)
    c.findings.push(...t.findings)
    t.uses.forEach(c.add)
  }
  return returnedRow(ctx, c, built.scope, body.returning, lock, visible)
}

// MERGE: the scope is the target and the source. A WHEN NOT MATCHED BY SOURCE arm runs on target rows that have no source row, so
// the source is the null side of a left join from the target; a target column keeps the nullability of its table. The SET items and
// INSERT values of the arms are assignments to the target, as in an UPDATE and an INSERT.
function typeMerge(ctx: TypeCtx, body: Merge, lock: readonly LockColumn[], visible: Visible): QueryTyping {
  const c = new Collector()
  const bySource = body.arms.some((a) => a.when === 'notMatchedBySource')
  const pair: FromTree = { kind: 'join', type: bySource ? 'left' : 'comma', natural: undefined, using: undefined, left: body.target, right: body.source }
  const built = scopeOf(pair, c.sources(ctx, visible))
  readChange(ctx, c, built, assignedColumns(built.scope, body.arms.flatMap((a) => a.assignments)), body.tokens, visible)
  return returnedRow(ctx, c, built.scope, body.returning, lock, visible)
}

function typeBody(ctx: TypeCtx, body: Body, lock: readonly LockColumn[], visible: Visible): QueryTyping {
  switch (body.kind) {
    case 'select': return typeArms(ctx, body.arms, lock, visible)
    case 'insert': case 'update': case 'delete': return typeDml(ctx, body, lock, visible)
    case 'merge': return typeMerge(ctx, body, lock, visible)
    default: return assertNever(body)
  }
}

function typeSourceBody(ctx: TypeCtx, body: Body, targets: readonly (Col | undefined)[], visible: Visible): SourceTyping {
  switch (body.kind) {
    case 'select': {
      const c = new Collector()
      for (const a of body.arms) c.findings.push(...readArm(ctx, c, a, sourceUses(ctx.dialect, a, targets), visible).findings)
      return { findings: c.findings, uses: [...c.uses.values()] }
    }
    case 'insert': case 'update': case 'delete': case 'merge': {
      const t = typeBody(ctx, body, [], visible)
      return { findings: t.findings, uses: t.uses }
    }
    default: return assertNever(body)
  }
}

function sameCols(a: readonly Col[], b: readonly Col[]): boolean {
  return a.every((c, i) => c.nullable === b[i]?.nullable && sameBase(c.base, b[i]?.base))
}

// The columns of a CTE. A recursive CTE starts from its first arm, then is typed again with its own columns in scope,
// each pass joined to the one before (nullable in any pass; a base type that changes becomes none), until nothing
// changes. A pass only adds nullability or drops a base type, so the loop ends.
function cteCols(ctx: TypeCtx, cte: Cte, recursive: boolean, visible: Visible, findings: Finding[], uses: ParamUse[]): readonly Col[] {
  const body = cte.query.body
  if (!recursive || body.kind !== 'select') {
    const t = typeQuery(ctx, cte.query, [], visible)
    findings.push(...t.findings)
    uses.push(...t.uses)
    return renamed(t.cols.map(colOf), cte.columns)
  }
  const anchor: Query = { ...cte.query, body: { kind: 'select', arms: body.arms.slice(0, 1) } }
  let cols = renamed(typeQuery(ctx, anchor, [], visible).cols.map(colOf), cte.columns)
  for (;;) {
    const self = new Map(visible).set(fold(cte.name), cols)
    const t = typeQuery(ctx, cte.query, [], self)
    const pass = renamed(t.cols.map(colOf), cte.columns)
    const next = cols.map((c, i): Col => {
      const p = pass[i]
      return p === undefined ? c : { name: c.name, nullable: c.nullable || p.nullable, base: sameBase(c.base, p.base) ? c.base : undefined }
    })
    if (sameCols(cols, next)) {
      findings.push(...t.findings)
      uses.push(...t.uses)
      return next
    }
    cols = next
  }
}

// The CTEs that the body of a query reads (its own and those around it), with the findings and parameter uses of their queries.
function withList(ctx: TypeCtx, q: Query, visible: Visible): { readonly ctes: Visible; readonly findings: readonly Finding[]; readonly uses: readonly ParamUse[] } {
  const ctes = new Map(visible)
  const findings: Finding[] = []
  const uses: ParamUse[] = []
  for (const cte of q.ctes) ctes.set(fold(cte.name), cteCols(ctx, cte, q.recursive, ctes, findings, uses))
  return { ctes, findings, uses }
}

// The output columns of a statement, its findings and the uses of its parameters. `lock` is the lock's output columns of
// the statement ([] for a CTE or subquery, which the lock does not describe); `visible` holds the CTEs of the queries around it.
export function typeQuery(ctx: TypeCtx, q: Query, lock: readonly LockColumn[], visible: Visible): QueryTyping {
  const w = withList(ctx, q, visible)
  const body = typeBody(ctx, q.body, lock, w.ctes)
  return { cols: body.cols, findings: [...w.findings, ...body.findings], uses: [...w.uses, ...body.uses] }
}

// The findings and parameter uses of the source of an INSERT. The source gives no row, so no check of an output row runs on it
// (two items of one name, a `*`), and an item takes the type of its target column: `targets` are the columns of the INSERT in order.
export function typeSource(ctx: TypeCtx, q: Query, targets: readonly (Col | undefined)[], visible: Visible): SourceTyping {
  const w = withList(ctx, q, visible)
  const body = typeSourceBody(ctx, q.body, targets, w.ctes)
  return { findings: [...w.findings, ...body.findings], uses: [...w.uses, ...body.uses] }
}

// The row of one form of a statement with flags: `values` is the value of each flag, in the order of PartsRead.flags.
export interface FormRow {
  readonly values: readonly boolean[]
  readonly cols: readonly OutCol[]
}

// The row of a statement: one for all forms, or (when a flag changes the row) one for each form.
export type Rows =
  | { readonly kind: 'one'; readonly cols: readonly OutCol[] }
  | { readonly kind: 'byFlags'; readonly forms: readonly FormRow[] }

export interface StatementTyping {
  readonly rows: Rows
  readonly params: readonly ParamOut[]
  readonly flags: readonly FlagOut[] // each is `f?: boolean`
  readonly sorts: readonly SortOut[] // each is `p?:` its choice names, and undefined is the first
  readonly findings: readonly Finding[]
  readonly usable: boolean // some form has a shape that was read; when none has, rows and params are empty and its Problem is in findings
}

export function sameRow(a: readonly OutCol[], b: readonly OutCol[]): boolean {
  return a.length === b.length && a.every((c, i) => c.name === b[i]?.name && sameItemType(c.type, b[i]?.type ?? c.type))
}

// An optional INSERT column is left out of the statement when its part is off, so the column takes its default: a NOT NULL
// column with no default cannot be one. The columns come from the lock's table of the INSERT that holds the part.
function columnFindings(ctx: TypeCtx, q: Query, parts: PartsRead): readonly Finding[] {
  const inserts = insertsOf(q)
  const out: Finding[] = []
  for (const p of parts.ifs) {
    const named = p.context === 'insertColumns' ? p.code[1] : undefined
    const insert = inserts.find((d) => {
      const first = d.tokens[0]
      const last = d.tokens[d.tokens.length - 1]
      return first !== undefined && last !== undefined && first.start < p.at.start && p.at.start < last.start
    })
    const table = insert === undefined ? undefined : ctx.tables.find((t) => fold(t.name) === fold(insert.target.name))
    const column = named === undefined || table === undefined ? undefined : table.columns.find((c) => fold(c.name) === fold(nameOf(named)))
    if (column !== undefined && column.notNull && !column.hasDefault) {
      out.push({ at: p.at, message: partMessage({ kind: 'noDefault', mark: '/*if :' + p.name + '*/', column: column.name }) })
    }
  }
  return out
}

function insertsOf(q: Query): readonly Dml[] {
  const own = q.body.kind === 'insert' ? [q.body] : []
  return [...q.ctes.flatMap((c) => insertsOf(c.query)), ...own]
}

// Where a finding about the whole statement sits: its first token.
function firstPlace(tokens: readonly Token[]): Place {
  const first = tokens[0]
  return first === undefined ? { start: 0, length: 0 } : { start: first.start, length: first.text.length }
}

function sameValues(a: readonly boolean[], b: readonly boolean[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

// The whole typing of one statement from its tokens (marks and comments included): the front door of the mapper's rules.
// Every form is typed on its own: the parameters are the uses of all forms, the row is one when all forms agree.
export function typeStatement(ctx: TypeCtx, tokens: readonly Token[], lock: StatementLock): StatementTyping {
  const parts = readParts(ctx.dialect, tokens)
  const findings = new Map<string, Finding>() // by place and message: a part's text is read in every form that holds it
  const keep = (f: Finding): void => {
    findings.set(String(f.at.start) + ':' + String(f.at.length) + ':' + f.message, f)
  }
  parts.findings.forEach(keep)
  // The uses of the parameters in all forms. A place that two forms read differently (the FROM item that a flag swaps
  // gives the column another type) is kept twice, and the two uses make the parameter annotate.
  const uses: ParamUse[] = []
  const rows: FormRow[] = []
  let firstQuery: Query | undefined
  for (const form of formsOf(tokens, parts)) {
    const shaped = readShape(form.tokens)
    if (shaped.kind === 'bad') {
      keep(shaped.finding)
      continue
    }
    firstQuery ??= shaped.query
    const locked = lock.forms.find((f) => sameValues(f.flags, form.values))
    // A form that the lock does not hold was added after the pull.
    if (locked === undefined) keep({ at: firstPlace(tokens), message: STALE_MESSAGE })
    const columns = locked?.columns ?? []
    const t = typeQuery(ctx, shaped.query, columns, new Map())
    t.findings.forEach(keep)
    for (const u of t.uses) if (!uses.some((x) => x.at.start === u.at.start && sameUse(x.use, u.use))) uses.push(u)
    rows.push({ values: form.values, cols: t.cols })
  }
  const [first] = rows
  const same = first === undefined || rows.every((r) => sameRow(r.cols, first.cols))
  const gates = new Map<string, Gate>(parts.ifs.map((p) => [p.name, gateOf(p.context)]))
  if (firstQuery !== undefined) columnFindings(ctx, firstQuery, parts).forEach(keep)
  return {
    rows: same ? { kind: 'one', cols: first?.cols ?? [] } : { kind: 'byFlags', forms: rows },
    params: typeParams(ctx.dialect, ctx.types, (b) => textOf(ctx, b), uses, lock.params, gates),
    flags: parts.flags,
    sorts: parts.sorts,
    findings: [...findings.values()],
    usable: firstQuery !== undefined,
  }
}
