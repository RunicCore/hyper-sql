// The shape walk: the outline of one statement, read from its tokens by bracket depth. It finds the statement kind (after
// any WITH list), each CTE with its column list, the select list of each SELECT (it ends at the first depth-0 FROM that
// does not follow IS [NOT] DISTINCT), and the FROM clause as a join tree: JOINs are left-associative, a comma binds
// looser than a JOIN, and a parenthesised group is one subtree. There is no expression grammar: an expression is the
// token run between its commas. The database parses the rest. Pure.
import { codeTokens, isKeyword, nameOf } from './lexer.ts'
import type { Token } from './lexer.ts'
import type { Finding, Place } from './place.ts'
import { shapeMessage } from './problems.ts'
import type { ShapeProblem } from './problems.ts'

export type JoinType = 'inner' | 'left' | 'right' | 'full' | 'cross' | 'comma'

// `columns` is the column alias list that follows an alias, t(a, b); `lateral`, `natural` and `using` are the places of
// those words when the item or join is written with them. A NATURAL or USING join is refused later, where the columns are known.
export interface FromTable {
  readonly kind: 'table'
  readonly schema: string | undefined
  readonly name: string
  readonly alias: string | undefined
  readonly columns: readonly string[] | undefined
}
export interface FromSubquery {
  readonly kind: 'subquery'
  readonly query: Query
  readonly alias: string | undefined
  readonly columns: readonly string[] | undefined
  readonly lateral: Place | undefined
}
// A table function (json_each(..)) or a VALUES list: its tokens, up to the alias.
export interface FromCall {
  readonly kind: 'call'
  readonly tokens: readonly Token[]
  readonly alias: string | undefined
  readonly lateral: Place | undefined
}
export interface FromJoin {
  readonly kind: 'join'
  readonly type: JoinType
  readonly natural: Place | undefined
  readonly using: Place | undefined
  readonly left: FromTree
  readonly right: FromTree
}
export type FromTree = FromTable | FromSubquery | FromCall | FromJoin

// A select item is its tokens: the expression and its alias, as written.
export type SelectItem = readonly Token[]

export interface Select {
  readonly items: readonly SelectItem[]
  readonly from: FromTree | undefined
  // The tokens of the select, from SELECT to its end: where the parameters of the select are.
  readonly tokens: readonly Token[]
  // The tokens after GROUP BY, up to the next clause; undefined when there is no GROUP BY.
  readonly group: readonly Token[] | undefined
  // A HAVING, LIMIT, OFFSET or FETCH at depth 0: the select can give no row, also when it aggregates with no GROUP BY.
  readonly cut: boolean
}

export type TableTree = FromTable

// One assignment of a data-changing statement: a SET c = value, or one item of a VALUES row (named by the column list
// of the INSERT, else only by its position in the row).
export interface Assignment {
  readonly column: string | undefined
  readonly index: number
  readonly value: SelectItem
}

export interface Dml {
  readonly kind: 'insert' | 'update' | 'delete'
  readonly target: TableTree
  // The column list of an INSERT, in order; undefined for an INSERT without one (the columns of the table, in order), UPDATE and DELETE.
  readonly columns: readonly string[] | undefined
  // UPDATE .. FROM and DELETE .. USING: the other tables of the statement.
  readonly from: FromTree | undefined
  // INSERT .. SELECT: the select that gives the rows.
  readonly source: Query | undefined
  // VALUES by position, SET (also of ON CONFLICT DO UPDATE).
  readonly assignments: readonly Assignment[]
  // The RETURNING list, or undefined when there is none.
  readonly returning: readonly SelectItem[] | undefined
  // The tokens of the statement itself: from its first word to its end, without the tokens of `source`.
  readonly tokens: readonly Token[]
}

// Which rows a WHEN arm of a MERGE handles: a row of both tables, a source row with no target row (NOT MATCHED, BY TARGET
// is the default), or a target row with no source row.
export type MergeWhen = 'matched' | 'notMatchedByTarget' | 'notMatchedBySource'

// One WHEN arm. `assignments` are the SET items of its UPDATE, or the VALUES of its INSERT (named by its column list, else by
// position); a DELETE or DO NOTHING arm has none.
export interface MergeArm {
  readonly when: MergeWhen
  readonly assignments: readonly Assignment[]
}

// MERGE INTO target USING source ON condition, then its WHEN arms. The source is a table or a (subquery).
export interface Merge {
  readonly kind: 'merge'
  readonly target: TableTree
  readonly source: FromTree
  readonly arms: readonly MergeArm[]
  readonly returning: readonly SelectItem[] | undefined
  // The tokens of the statement: from MERGE to its end, the source's own included (its parameters are read with the rest).
  readonly tokens: readonly Token[]
}

// One Select for each arm of UNION, INTERSECT or EXCEPT, in order.
export interface SelectBody {
  readonly kind: 'select'
  readonly arms: readonly Select[]
}

export type Body = SelectBody | Dml | Merge

export interface Cte {
  readonly name: string
  readonly columns: readonly string[] | undefined
  readonly query: Query
}

export interface Query {
  readonly recursive: boolean
  readonly ctes: readonly Cte[]
  readonly body: Body
}

export type ShapeResult =
  | { readonly kind: 'ok'; readonly query: Query }
  | { readonly kind: 'bad'; readonly finding: Finding }

// The tokens of the statement, and for each open bracket the index of its close.
interface Walk {
  readonly c: readonly Token[]
  readonly close: readonly number[]
}

class ShapeError extends Error {
  readonly finding: Finding
  constructor(finding: Finding) {
    super(finding.message)
    this.finding = finding
  }
}

// The words that end a select list that has no FROM. WINDOW is not one: SQLite lets it name a column.
const LIST_END = ['where', 'group', 'having', 'order', 'limit', 'offset', 'fetch', 'for']
// The words that end a FROM clause.
const FROM_END = [...LIST_END, 'window', 'returning']
const CUTS = ['having', 'limit', 'offset', 'fetch']
const SET_OPS = ['union', 'intersect', 'except']
// A word after a FROM item that is not its alias.
const NOT_ALIAS = [...FROM_END, ...SET_OPS, 'on', 'using', 'join', 'inner', 'left', 'right', 'full', 'cross', 'natural', 'outer', 'set', 'values', 'select', 'default', 'when']

function placeOf(t: Token): Place {
  return { start: t.start, length: t.text.length }
}

// The token at i when it lies before `to`.
function tok(w: Walk, i: number, to: number): Token | undefined {
  return i < to ? w.c[i] : undefined
}

function kw(w: Walk, i: number, to: number, word: string): boolean {
  const t = tok(w, i, to)
  return t !== undefined && isKeyword(t, word)
}

// The place of the token at i when it is the keyword `word`.
function wordPlace(w: Walk, i: number, to: number, word: string): Place | undefined {
  const t = tok(w, i, to)
  return t !== undefined && isKeyword(t, word) ? placeOf(t) : undefined
}

function anyKw(w: Walk, i: number, to: number, words: readonly string[]): boolean {
  const t = tok(w, i, to)
  return t !== undefined && words.some((k) => isKeyword(t, k))
}

function fail(w: Walk, i: number, problem: ShapeProblem): never {
  const t = w.c[i] ?? w.c[w.c.length - 1]
  const at: Place = t === undefined ? { start: 0, length: 0 } : placeOf(t)
  throw new ShapeError({ at, message: shapeMessage(problem) })
}

// The first index in [from, to) at depth 0 whose token satisfies `stop`, or `to`.
function scan(w: Walk, from: number, to: number, stop: (i: number) => boolean): number {
  let i = from
  while (i < to) {
    const t = w.c[i]
    if (t === undefined) break
    if (t.kind === 'open') { i = (w.close[i] ?? to) + 1; continue }
    if (stop(i)) return i
    i++
  }
  return to
}

// A word after a dot is part of a name (p.window), not a keyword.
function isKeywordAt(w: Walk, i: number, words: readonly string[]): boolean {
  const before = w.c[i - 1]
  return before?.text !== '.' && anyKw(w, i, w.c.length, words)
}

function commaAt(w: Walk, i: number): boolean {
  const t = w.c[i]
  return t !== undefined && t.kind === 'punct' && t.text === ','
}

// ---- the FROM clause

interface JoinStart { readonly type: JoinType; readonly natural: Place | undefined; readonly next: number }

// A join operator that starts at i: [NATURAL] [INNER | LEFT [OUTER] | RIGHT [OUTER] | FULL [OUTER] | CROSS] JOIN. A function
// named left or right is not one: it has no JOIN after it.
function joinAt(w: Walk, i: number, to: number): JoinStart | undefined {
  let k = i
  const natural = wordPlace(w, k, to, 'natural')
  if (natural !== undefined) k++
  let type: JoinType = 'inner'
  if (kw(w, k, to, 'left')) type = 'left'
  else if (kw(w, k, to, 'right')) type = 'right'
  else if (kw(w, k, to, 'full')) type = 'full'
  else if (kw(w, k, to, 'cross')) type = 'cross'
  if (type !== 'inner' || kw(w, k, to, 'inner')) k++
  if ((type === 'left' || type === 'right' || type === 'full') && kw(w, k, to, 'outer')) k++
  return kw(w, k, to, 'join') ? { type, natural, next: k + 1 } : undefined
}

interface Alias { readonly alias: string | undefined; readonly columns: readonly string[] | undefined; readonly next: number }

function aliasAt(w: Walk, i: number, to: number): Alias {
  let k = i
  const explicit = kw(w, k, to, 'as')
  if (explicit) k++
  const t = tok(w, k, to)
  if (t === undefined || !(t.kind === 'quoted' || (t.kind === 'word' && (explicit || !anyKw(w, k, to, NOT_ALIAS))))) {
    return { alias: undefined, columns: undefined, next: i }
  }
  k++
  const open = tok(w, k, to)
  if (open === undefined || open.kind !== 'open') return { alias: nameOf(t), columns: undefined, next: k }
  const end = w.close[k] ?? k // a column alias list: t(a, b)
  return { alias: nameOf(t), columns: w.c.slice(k + 1, end).filter((c) => c.kind === 'word' || c.kind === 'quoted').map(nameOf), next: end + 1 }
}

// Does a statement start at i (before `to`)? A SELECT or WITH does, and so does a bracketed group that is followed by a set
// operator, an ORDER BY or LIMIT clause, or the end: ((SELECT 1) UNION (SELECT 2)). A bracket group followed by an alias or
// a JOIN is a join tree that starts with a subquery.
function queryAt(w: Walk, i: number, to: number): boolean {
  const t = tok(w, i, to)
  if (t === undefined) return false
  if (t.kind !== 'open') return anyKw(w, i, to, ['select', 'with'])
  const after = (w.close[i] ?? to) + 1
  return queryAt(w, i + 1, to) && (after >= to || anyKw(w, after, to, [...SET_OPS, 'order', 'limit', 'offset', 'fetch']))
}

// A name with its schema parts: a.b.c, and the index after it.
function readQualified(w: Walk, i: number, to: number): { readonly names: readonly string[]; readonly next: number } {
  const t = tok(w, i, to)
  if (t === undefined || (t.kind !== 'word' && t.kind !== 'quoted')) return fail(w, i, { kind: 'from' })
  const names: string[] = [nameOf(t)]
  let k = i + 1
  while (tok(w, k, to)?.text === '.') {
    const part = tok(w, k + 1, to)
    if (part === undefined || (part.kind !== 'word' && part.kind !== 'quoted')) return fail(w, k, { kind: 'from' })
    names.push(nameOf(part))
    k += 2
  }
  return { names, next: k }
}

function tableOf(names: readonly string[], alias: string | undefined, columns: readonly string[] | undefined): TableTree {
  return { kind: 'table', schema: names.length > 1 ? names[names.length - 2] : undefined, name: names[names.length - 1] ?? '', alias, columns }
}

// One FROM item at i, and the index after it and its alias.
function readItem(w: Walk, i: number, to: number): { readonly tree: FromTree; readonly next: number } {
  let k = i
  const lateral = wordPlace(w, k, to, 'lateral')
  if (lateral !== undefined) k++
  const t = tok(w, k, to)
  if (t === undefined) return fail(w, k, { kind: 'from' })
  if (t.kind === 'open') {
    const end = w.close[k] ?? to
    const inner = k + 1
    if (queryAt(w, inner, end)) {
      const { alias, columns, next } = aliasAt(w, end + 1, to)
      return { tree: { kind: 'subquery', query: readQuery(w, inner, end), alias, columns, lateral }, next }
    }
    if (anyKw(w, inner, end, ['values'])) {
      const { alias, next } = aliasAt(w, end + 1, to)
      return { tree: { kind: 'call', tokens: w.c.slice(k, end + 1), alias, lateral }, next }
    }
    return { tree: readFromList(w, inner, end), next: end + 1 } // a parenthesised join tree
  }
  const qualified = readQualified(w, k, to)
  const names = qualified.names
  k = qualified.next
  const args = tok(w, k, to)
  if (args !== undefined && args.kind === 'open') {
    const end = w.close[k] ?? to
    const { alias, next } = aliasAt(w, end + 1, to)
    return { tree: { kind: 'call', tokens: w.c.slice(i, end + 1), alias, lateral }, next }
  }
  const { alias, columns, next } = aliasAt(w, k, to)
  return { tree: tableOf(names, alias, columns), next }
}

// A chain of JOINs: left-associative, each ON or USING condition skipped. A join nested without brackets, which
// would give its right item two conditions, is refused.
function readChain(w: Walk, from: number, to: number): FromTree {
  const first = readItem(w, from, to)
  let tree = first.tree
  let k = first.next
  for (;;) {
    const at = scan(w, k, to, (i) => joinAt(w, i, to) !== undefined)
    // Between an item and the next join there is at most one condition; a second one belongs to a join nested without brackets.
    const isCondition = (i: number): boolean => isKeywordAt(w, i, ['on', 'using'])
    const second = scan(w, scan(w, k, at, isCondition) + 1, at, isCondition)
    if (second < at) return fail(w, second, { kind: 'nestedJoin' })
    const join = joinAt(w, at, to)
    if (join === undefined) return tree
    const right = readItem(w, join.next, to)
    tree = { kind: 'join', type: join.type, natural: join.natural, using: wordPlace(w, right.next, to, 'using'), left: tree, right: right.tree }
    k = right.next
  }
}

// The items of a FROM clause, or of a parenthesised group: chains joined by commas, left-associative.
function readFromList(w: Walk, from: number, to: number): FromTree {
  let tree: FromTree | undefined
  let start = from
  for (;;) {
    const comma = scan(w, start, to, (i) => commaAt(w, i))
    const chain = readChain(w, start, comma)
    tree = tree === undefined ? chain : { kind: 'join', type: 'comma', natural: undefined, using: undefined, left: tree, right: chain }
    if (comma >= to) return tree
    start = comma + 1
  }
}

// ---- SELECT and the statement

// SELECT at i, up to `to`: the select list, and the FROM clause when there is one.
function readSelect(w: Walk, i: number, to: number): Select {
  let k = i + 1
  if (kw(w, k, to, 'all')) k++
  else if (kw(w, k, to, 'distinct')) {
    k++
    if (kw(w, k, to, 'on') && tok(w, k + 1, to)?.kind === 'open') k = (w.close[k + 1] ?? k) + 1
  }
  const listEnd = scan(w, k, to, (j) => isFromAt(w, j) || isKeywordAt(w, j, LIST_END))
  const items = listItems(w, k, listEnd)
  const group = groupAt(w, listEnd, to)
  const tokens = w.c.slice(i, to)
  const cut = scan(w, listEnd, to, (j) => isKeywordAt(w, j, CUTS)) < to
  if (!kw(w, listEnd, to, 'from')) return { items, from: undefined, tokens, group, cut }
  const fromEnd = scan(w, listEnd + 1, to, (j) => isKeywordAt(w, j, FROM_END) || w.c[j]?.text === ';')
  return { items, from: readFromList(w, listEnd + 1, fromEnd), tokens, group, cut }
}

// The index ranges of the runs between the depth-0 commas of [from, to).
function listRanges(w: Walk, from: number, to: number): readonly (readonly [number, number])[] {
  const ranges: (readonly [number, number])[] = []
  let start = from
  while (start < to) {
    const comma = scan(w, start, to, (j) => commaAt(w, j))
    ranges.push([start, comma])
    start = comma + 1
  }
  return ranges
}

function listItems(w: Walk, from: number, to: number): readonly SelectItem[] {
  return listRanges(w, from, to).map(([a, b]) => w.c.slice(a, b))
}

// The GROUP BY list of the select that spans [from, to), or undefined.
function groupAt(w: Walk, from: number, to: number): readonly Token[] | undefined {
  const at = scan(w, from, to, (j) => isKeywordAt(w, j, ['group']))
  if (!kw(w, at + 1, to, 'by')) return undefined
  const end = scan(w, at + 2, to, (j) => isKeywordAt(w, j, ['having', 'window', 'order', 'limit', 'offset', 'fetch', 'for']))
  return w.c.slice(at + 2, end)
}

// Is the word at i the FROM of a select or an UPDATE, and not the end of IS [NOT] DISTINCT FROM?
function isFromAt(w: Walk, i: number): boolean {
  return isKeywordAt(w, i, ['from']) && !followsIsDistinct(w, i)
}

// FROM at i is the end of IS DISTINCT FROM or IS NOT DISTINCT FROM, not of the select list.
function followsIsDistinct(w: Walk, i: number): boolean {
  if (!kw(w, i - 1, i, 'distinct')) return false
  return kw(w, i - 2, i, 'is') || (kw(w, i - 2, i, 'not') && kw(w, i - 3, i, 'is'))
}

// The arms of a SELECT that UNION, INTERSECT or EXCEPT join. A bracketed arm gives its own arms in its place: the typing
// of a set operation does not depend on how its arms are grouped.
function readArms(w: Walk, from: number, to: number): readonly Select[] {
  const arms: Select[] = []
  let start = from
  for (;;) {
    const end = scan(w, start, to, (i) => isKeywordAt(w, i, SET_OPS))
    const open = tok(w, start, to)
    if (open !== undefined && open.kind === 'open') arms.push(...readArms(w, start + 1, w.close[start] ?? to))
    else if (kw(w, start, to, 'select')) arms.push(readSelect(w, start, end))
    else return fail(w, start, { kind: 'statement', word: w.c[start]?.text ?? '' })
    if (end >= to) return arms
    start = end + 1
    if (anyKw(w, start, to, ['all', 'distinct'])) start++
  }
}

// ---- INSERT, UPDATE and DELETE

// The target table at i: [schema.]name [[AS] alias]. A column list after it is not a column alias list (INSERT INTO t (a, b)).
function readTarget(w: Walk, i: number, to: number): { readonly tree: TableTree; readonly next: number } {
  const { names, next } = readQualified(w, i, to)
  const explicit = kw(w, next, to, 'as')
  const t = tok(w, explicit ? next + 1 : next, to)
  if (t === undefined || !(t.kind === 'quoted' || (t.kind === 'word' && (explicit || !anyKw(w, next, to, NOT_ALIAS))))) return { tree: tableOf(names, undefined, undefined), next }
  return { tree: tableOf(names, nameOf(t), undefined), next: (explicit ? next + 1 : next) + 1 }
}

// The assignments `c = value, d = value` of [from, to); a tuple on the left, (a, b) = (..), is not read.
function readSet(w: Walk, from: number, to: number): readonly Assignment[] {
  const out: Assignment[] = []
  listItems(w, from, to).forEach((item, index) => {
    const eq = item.findIndex((t) => t.kind === 'punct' && t.text === '=')
    const name = item[eq - 1]
    if (eq > 0 && name !== undefined && (name.kind === 'word' || name.kind === 'quoted')) out.push({ column: nameOf(name), index, value: item.slice(eq + 1) })
  })
  return out
}

// The RETURNING list of the statement tail at [from, to), or undefined.
function returningAt(w: Walk, from: number, to: number): readonly SelectItem[] | undefined {
  const at = scan(w, from, to, (j) => isKeywordAt(w, j, ['returning']))
  return at < to ? listItems(w, at + 1, to) : undefined
}

// The tail of an INSERT or UPDATE from `at`: ON CONFLICT .. DO UPDATE SET c = value gives more assignments.
function readConflict(w: Walk, from: number, to: number): readonly Assignment[] {
  const set = scan(w, from, to, (j) => isKeywordAt(w, j, ['set']))
  if (set >= to) return []
  return readSet(w, set + 1, scan(w, set + 1, to, (j) => isKeywordAt(w, j, ['where', 'returning'])))
}

function readInsert(w: Walk, i: number, to: number): Dml {
  let k = i + 1
  if (kw(w, k, to, 'or')) k += 2
  if (!kw(w, k, to, 'into')) return fail(w, k, { kind: 'from' })
  const target = readTarget(w, k + 1, to)
  k = target.next
  let columns: readonly string[] | undefined
  const open = tok(w, k, to)
  if (open !== undefined && open.kind === 'open' && !queryAt(w, k + 1, w.close[k] ?? to)) {
    const end = w.close[k] ?? to
    columns = w.c.slice(k + 1, end).filter((t) => t.kind === 'word' || t.kind === 'quoted').map(nameOf)
    k = end + 1
  }
  const srcEnd = scan(w, k, to, (j) => isKeywordAt(w, j, ['returning']) || (isKeywordAt(w, j, ['on']) && kw(w, j + 1, to, 'conflict')))
  const assignments: Assignment[] = []
  let source: Query | undefined
  if (kw(w, k, to, 'values')) {
    for (const [start] of listRanges(w, k + 1, srcEnd)) {
      const close = w.close[start] ?? -1
      if (close < 0) continue // a row is a bracket: VALUES (a, b), (c, d)
      listItems(w, start + 1, close).forEach((value, index) => assignments.push({ column: columns?.[index], index, value }))
    }
  } else if (queryAt(w, k, srcEnd)) {
    source = readQuery(w, k, srcEnd)
  }
  assignments.push(...readConflict(w, srcEnd, to))
  const tokens = source === undefined ? w.c.slice(i, to) : [...w.c.slice(i, k), ...w.c.slice(srcEnd, to)]
  return { kind: 'insert', target: target.tree, columns, from: undefined, source, assignments, returning: returningAt(w, srcEnd, to), tokens }
}

function readUpdate(w: Walk, i: number, to: number): Dml {
  let k = i + 1
  if (kw(w, k, to, 'or')) k += 2
  const target = readTarget(w, k, to)
  k = target.next
  if (!kw(w, k, to, 'set')) return fail(w, k, { kind: 'from' })
  const setEnd = scan(w, k + 1, to, (j) => isFromAt(w, j) || isKeywordAt(w, j, ['where', 'returning']))
  const assignments = readSet(w, k + 1, setEnd)
  const from = kw(w, setEnd, to, 'from') ? readFromList(w, setEnd + 1, scan(w, setEnd + 1, to, (j) => isKeywordAt(w, j, ['where', 'returning']))) : undefined
  return { kind: 'update', target: target.tree, columns: undefined, from, source: undefined, assignments, returning: returningAt(w, setEnd, to), tokens: w.c.slice(i, to) }
}

function readDelete(w: Walk, i: number, to: number): Dml {
  if (!kw(w, i + 1, to, 'from')) return fail(w, i + 1, { kind: 'from' })
  const target = readTarget(w, i + 2, to)
  const k = target.next
  const from = kw(w, k, to, 'using') ? readFromList(w, k + 1, scan(w, k + 1, to, (j) => isKeywordAt(w, j, ['where', 'returning']))) : undefined
  return { kind: 'delete', target: target.tree, columns: undefined, from, source: undefined, assignments: [], returning: returningAt(w, k, to), tokens: w.c.slice(i, to) }
}

// ---- MERGE

// WHEN [NOT] MATCHED [BY SOURCE | BY TARGET] at i: which arm it is and the index after its words, or undefined when i is no arm.
function armAt(w: Walk, i: number, to: number): { readonly when: MergeWhen; readonly next: number } | undefined {
  if (!isKeywordAt(w, i, ['when'])) return undefined
  const not = kw(w, i + 1, to, 'not')
  const k = not ? i + 2 : i + 1
  if (!kw(w, k, to, 'matched')) return undefined
  if (!not) return { when: 'matched', next: k + 1 }
  if (kw(w, k + 1, to, 'by') && kw(w, k + 2, to, 'source')) return { when: 'notMatchedBySource', next: k + 3 }
  return { when: 'notMatchedByTarget', next: kw(w, k + 1, to, 'by') && kw(w, k + 2, to, 'target') ? k + 3 : k + 1 }
}

// The first index in [from, to) at depth 0, outside any CASE .. END, whose token satisfies `stop`, or `to`: a WHEN or a THEN of a
// CASE expression is not the one of an arm.
function scanArm(w: Walk, from: number, to: number, stop: (i: number) => boolean): number {
  let cases = 0
  return scan(w, from, to, (i) => {
    if (isKeywordAt(w, i, ['case'])) cases++
    else if (cases > 0 && isKeywordAt(w, i, ['end'])) cases--
    return cases === 0 && stop(i)
  })
}

// One arm of a MERGE: [from, to) starts at its WHEN.
function readArm(w: Walk, from: number, to: number): MergeArm {
  const start = armAt(w, from, to)
  if (start === undefined) return fail(w, from, { kind: 'merge' })
  const then = scanArm(w, start.next, to, (j) => kw(w, j, to, 'then'))
  const act = then + 1
  if (then >= to || !anyKw(w, act, to, ['update', 'insert', 'delete', 'do'])) return fail(w, then, { kind: 'merge' })
  if (kw(w, act, to, 'update')) {
    if (!kw(w, act + 1, to, 'set')) return fail(w, act + 1, { kind: 'merge' })
    return { when: start.when, assignments: readSet(w, act + 2, to) }
  }
  if (!kw(w, act, to, 'insert')) return { when: start.when, assignments: [] }
  let k = act + 1
  let columns: readonly string[] | undefined
  const list = tok(w, k, to)
  if (list !== undefined && list.kind === 'open') {
    const end = w.close[k] ?? to
    columns = w.c.slice(k + 1, end).filter((t) => t.kind === 'word' || t.kind === 'quoted').map(nameOf)
    k = end + 1
  }
  const values = scan(w, k, to, (j) => kw(w, j, to, 'values'))
  const row = tok(w, values + 1, to)
  if (row === undefined || row.kind !== 'open') return { when: start.when, assignments: [] } // INSERT DEFAULT VALUES
  const assignments = listItems(w, values + 2, w.close[values + 1] ?? to).map((value, index): Assignment => ({ column: columns?.[index], index, value }))
  return { when: start.when, assignments }
}

function readMerge(w: Walk, i: number, to: number): Merge {
  if (!kw(w, i + 1, to, 'into')) return fail(w, i + 1, { kind: 'merge' })
  const target = readTarget(w, i + 2, to)
  if (!kw(w, target.next, to, 'using')) return fail(w, target.next, { kind: 'merge' })
  const source = readItem(w, target.next + 1, to)
  if (!kw(w, source.next, to, 'on')) return fail(w, source.next, { kind: 'merge' })
  const first = scanArm(w, source.next + 1, to, (j) => armAt(w, j, to) !== undefined)
  if (first >= to) return fail(w, source.next, { kind: 'merge' })
  const armsEnd = scan(w, first, to, (j) => isKeywordAt(w, j, ['returning']))
  const arms: MergeArm[] = []
  for (let start = first; start < armsEnd;) {
    const end = scanArm(w, start + 1, armsEnd, (j) => armAt(w, j, armsEnd) !== undefined)
    arms.push(readArm(w, start, end))
    start = end
  }
  return { kind: 'merge', target: target.tree, source: source.tree, arms, returning: returningAt(w, armsEnd, to), tokens: w.c.slice(i, to) }
}

function readBody(w: Walk, i: number, to: number): Body {
  const t = tok(w, i, to)
  const word = t === undefined || t.kind !== 'word' ? '' : t.text.toLowerCase()
  if (t !== undefined && t.kind === 'open') return { kind: 'select', arms: readArms(w, i, to) }
  switch (word) {
    case 'select': return { kind: 'select', arms: readArms(w, i, to) }
    case 'insert': return readInsert(w, i, to)
    case 'update': return readUpdate(w, i, to)
    case 'delete': return readDelete(w, i, to)
    case 'merge': return readMerge(w, i, to)
    default: return fail(w, i, { kind: 'statement', word: t === undefined ? '' : t.text })
  }
}

// A statement at [from, to): [WITH [RECURSIVE] name [(columns)] AS [[NOT] MATERIALIZED] (statement), ...] then its body.
function readQuery(w: Walk, from: number, to: number): Query {
  let i = from
  const ctes: Cte[] = []
  let recursive = false
  if (kw(w, i, to, 'with')) {
    i++
    recursive = kw(w, i, to, 'recursive')
    if (recursive) i++
    for (;;) {
      const nameToken = tok(w, i, to)
      if (nameToken === undefined || (nameToken.kind !== 'word' && nameToken.kind !== 'quoted')) return fail(w, i, { kind: 'with' })
      i++
      let columns: string[] | undefined
      const list = tok(w, i, to)
      if (list !== undefined && list.kind === 'open') {
        const end = w.close[i] ?? to
        columns = w.c.slice(i + 1, end).filter((t) => t.kind === 'word' || t.kind === 'quoted').map(nameOf)
        i = end + 1
      }
      if (!kw(w, i, to, 'as')) return fail(w, i, { kind: 'with' })
      i++
      if (kw(w, i, to, 'not')) i++
      if (kw(w, i, to, 'materialized')) i++
      const open = tok(w, i, to)
      if (open === undefined || open.kind !== 'open') return fail(w, i, { kind: 'with' })
      const end = w.close[i] ?? to
      ctes.push({ name: nameOf(nameToken), columns, query: readQuery(w, i + 1, end) })
      i = end + 1
      if (!commaAt(w, i)) break
      i++
    }
  }
  return { recursive, ctes, body: readBody(w, i, to) }
}

// The close index of each open bracket (-1 for any other token). A bracket with no match is a finding.
function matchBrackets(c: readonly Token[]): number[] {
  const close: number[] = c.map(() => -1)
  const open: number[] = []
  const unmatched = (t: Token): ShapeError => new ShapeError({ at: placeOf(t), message: shapeMessage({ kind: 'unbalanced', bracket: t.text }) })
  for (let i = 0; i < c.length; i++) {
    const t = c[i]
    if (t === undefined) continue
    if (t.kind === 'open') {
      open.push(i)
    } else if (t.kind === 'close') {
      const o = open.pop()
      if (o === undefined) throw unmatched(t)
      close[o] = i
    }
  }
  const left = open[0]
  const t = left === undefined ? undefined : c[left]
  if (t !== undefined) throw unmatched(t)
  return close
}

export function readShape(tokens: readonly Token[]): ShapeResult {
  let c = codeTokens(tokens)
  while (c.length > 0 && c[c.length - 1]?.text === ';') c = c.slice(0, -1)
  try {
    return { kind: 'ok', query: readQuery({ c, close: matchBrackets(c) }, 0, c.length) }
  } catch (e) {
    if (e instanceof ShapeError) return { kind: 'bad', finding: e.finding }
    throw e
  }
}
