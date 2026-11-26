// schema.sql: the columns of its CREATE TABLE and CREATE VIEW statements, and the `-- @type` annotation of each. An annotation belongs to the column
// whose definition starts on its line. A view column is a name of the view's column list, or else an item of its select list that is
// a column or has an AS name. Pure.
import type { Dialect } from './dialect.ts'
import { columnOf, isName, split } from './items.ts'
import { codeTokens, isKeyword, lex, nameOf } from './lexer.ts'
import type { Token } from './lexer.ts'
import { annotationFinding, readAnnotation, tagOf } from './annotations.ts'
import type { TypeAnnotation } from './annotations.ts'
import type { Finding, Place } from './place.ts'

export interface ColumnDef {
  readonly table: string
  readonly column: string
  readonly at: Place // the column's name token
}

export interface ColumnType {
  readonly table: string
  readonly column: string
  readonly annotation: TypeAnnotation
}

export interface SchemaFile {
  readonly columns: readonly ColumnDef[]
  readonly types: readonly ColumnType[]
  readonly findings: readonly Finding[]
}

const NOT_A_COLUMN = ['constraint', 'primary', 'foreign', 'unique', 'check', 'exclude', 'like']

function isAny(t: Token | undefined, keywords: readonly string[]): boolean {
  return t !== undefined && keywords.some((k) => isKeyword(t, k))
}

// The index after `CREATE [OR REPLACE] [TEMP | MATERIALIZED ..] TABLE | VIEW [IF NOT EXISTS] [schema.]name`, and whether it is a view;
// undefined when the tokens at i are no such start.
function afterRelationName(c: readonly Token[], i: number): { readonly after: number; readonly view: boolean } | undefined {
  let j = i + 1
  while (isAny(c[j], ['or', 'replace', 'temp', 'temporary', 'unlogged', 'materialized', 'recursive'])) j++
  const view = isAny(c[j], ['view'])
  if (!view && !isAny(c[j], ['table'])) return undefined
  j++
  if (isAny(c[j], ['if'])) j += 3
  for (;;) {
    const name = c[j]
    if (name === undefined || !isName(name)) return undefined
    const dot = c[j + 1]
    if (dot === undefined || dot.text !== '.') return { after: j + 1, view }
    j += 2
  }
}

// The columns of `AS SELECT items ..` at c[from] for the view `table`: an item that is a column (named as it is) or has an AS name. The
// list ends at the FROM or the `;` outside brackets.
function viewDefs(c: readonly Token[], from: number, table: string): readonly ColumnDef[] {
  if (!isAny(c[from], ['as']) || !isAny(c[from + 1], ['select'])) return []
  let start = from + 2
  if (isAny(c[start], ['distinct', 'all'])) start++
  let end = start
  for (let depth = 0; end < c.length; end++) {
    const t = c[end]
    if (t === undefined) break
    if (t.kind === 'open') depth++
    else if (t.kind === 'close') depth--
    else if (depth === 0 && (isKeyword(t, 'from') || t.text === ';')) break
  }
  const defs: ColumnDef[] = []
  for (const item of split(c, start, end)) {
    const last = item[item.length - 1]
    const named = item.length >= 3 && last !== undefined && isName(last) && isAny(item[item.length - 2], ['as'])
    const column = columnOf(item)
    if (last !== undefined && (named || column !== undefined)) defs.push({ table, column: nameOf(last), at: { start: last.start, length: last.text.length } })
  }
  return defs
}

function columnDefs(tokens: readonly Token[]): readonly ColumnDef[] {
  const c = codeTokens(tokens)
  const defs: ColumnDef[] = []
  for (let i = 0; i < c.length; i++) {
    if (!isAny(c[i], ['create'])) continue
    const relation = afterRelationName(c, i)
    if (relation === undefined) continue
    const { after } = relation
    const table = c[after - 1]
    const open = c[after]
    if (table === undefined) continue
    if (open?.text !== '(') {
      if (relation.view) defs.push(...viewDefs(c, after, nameOf(table)))
      continue
    }
    let depth = 1
    let itemStart = true
    for (let k = after + 1; k < c.length && depth > 0; k++) {
      const t = c[k]
      if (t === undefined) break
      if (t.kind === 'close') { depth--; continue }
      if (depth === 1 && itemStart) {
        itemStart = false
        if (isName(t) && !(t.kind === 'word' && NOT_A_COLUMN.includes(t.text.toLowerCase()))) {
          defs.push({ table: nameOf(table), column: nameOf(t), at: { start: t.start, length: t.text.length } })
        }
      }
      if (t.kind === 'open') depth++
      else if (depth === 1 && t.text === ',') itemStart = true
    }
  }
  return defs
}

export function readSchemaFile(sql: string, tokens: readonly Token[]): SchemaFile {
  const defs = columnDefs(tokens)
  const types: ColumnType[] = []
  const findings: Finding[] = []
  for (const token of tokens) {
    const read = readAnnotation(token)
    if (read.kind === 'bad') findings.push(read.finding)
    if (read.kind !== 'annotation') continue
    const n = read.annotation
    if (n.kind !== 'type') {
      findings.push(annotationFinding(n.at, { kind: 'unknownTag', tag: tagOf(n) })) // the annotations of a query file mean nothing here
      continue
    }
    // The last column that starts before the annotation on the same line.
    let owner: ColumnDef | undefined
    for (const d of defs) {
      if (d.at.start < n.at.start && !sql.slice(d.at.start, n.at.start).includes('\n')) owner = d
    }
    if (owner === undefined) findings.push(annotationFinding(n.at, { kind: 'typeNoColumn' }))
    else types.push({ table: owner.table, column: owner.column, annotation: n })
  }
  return { columns: defs, types, findings }
}

// The check function of a `-- @type T check f from path` annotation: `from` is the module as the annotation writes it, with no quotes.
export interface CheckRef {
  readonly name: string
  readonly from: string
}

// What a query reads of the `-- @type` annotation of a column (spec #runtime): the type as written and the check function, if the annotation has one.
export interface ColumnAnnotation {
  readonly table: string
  readonly column: string
  readonly type: string
  readonly check: CheckRef | undefined
}

// The annotations of a schema text, for the query modules. A text that does not lex has none: its own Problem is the one that shows.
export function schemaAnnotations(sql: string, dialect: Dialect): readonly ColumnAnnotation[] {
  const lexed = lex(sql, dialect)
  if (lexed.kind === 'unclosed') return []
  const text = (at: Place): string => sql.slice(at.start, at.start + at.length)
  return readSchemaFile(sql, lexed.tokens).types.map((t) => ({
    table: t.table,
    column: t.column,
    type: text(t.annotation.type),
    check: t.annotation.check === undefined || t.annotation.from === undefined ? undefined : { name: text(t.annotation.check), from: text(t.annotation.from).slice(1, -1) },
  }))
}
