// The module of a query file (spec #files, #runtime): for each statement a Params interface, a Row interface (one for
// each form when a flag changes the row) and the declared function that the program calls. Every finding of the
// statement is a Problem at its SQL position. The function has its body: the text that it sends comes from `sqlPieces` and
// `renderSql` (sqltext.ts), each column is read and each parameter bound by the functions that reads.ts picks (run time:
// src/runtime). On SQLite the function is synchronous over a SqlDb; on Postgres it is async over a PgDb and returns a Promise. Pure.
import type { MapperHost } from '../host.ts'
import { staleFinding, sqlHash } from './hash.ts'
import type { LockStatement } from './lockfile.ts'
import { NAME, annotationFinding } from './annotations.ts'
import { annotationMessage } from './problems.ts'
import { importLines, annotationOf, paramsInterface, pascal, rowInterface, rowMembers } from './emit-types.ts'
import { memberOf, propName, quote } from './tsquote.ts'
import type { EmitCtx } from './emit-types.ts'
import { isKeyword } from './lexer.ts'
import type { Token } from './lexer.ts'
import type { OutCol } from './items.ts'
import { statementKey } from './paths.ts'
import { firstLine } from './place.ts'
import type { Finding, Place } from './place.ts'
import { resolvePath } from './paths.ts'
import { fold } from './scope.ts'
import { RUNTIME_NAMES, arrayType, bindFunction, bindOf, jsonOf, readFunction, readOf, returnType } from './reads.ts'
import type { JsonCheck, Label } from './reads.ts'
import type { Dialect } from './dialect.ts'
import { readShape } from './shape.ts'
import type { Query } from './shape.ts'
import { readQueryFile } from './statements.ts'
import type { Statement } from './statements.ts'
import type { CheckRef } from './schema.ts'
import type { DeclareAnnotation } from './annotations.ts'
import { assertNever } from '../never.ts'
import { sqlPieces } from './sqltext.ts'
import { renderSql, sortsOf, switchesOf } from '../runtime/render.ts'
import type { Piece } from '../runtime/render.ts'
import type { FlagOut } from './parts.ts'
import { typeStatement } from './query.ts'
import type { StatementTyping } from './query.ts'
import { VirtualModule } from './spans.ts'
import type { MappedOutput } from './spans.ts'

// What a project gives to the module of each query file.
export interface QueryEnv {
  readonly emit: EmitCtx
  readonly statements: ReadonlyMap<string, LockStatement> // the lock's statements, by key (file path from the tsconfig folder, `#name` for a named statement)
  readonly configDir: string
  readonly schemaPath: string // the file that holds schema.sql, for the import of its module
  readonly schemaSuffix: string // what the import of that module adds to the path ('' for the mapper's virtual file, '.gen.ts' for an emitted one)
}

// Words that a function cannot be named in a module (reserved words, strict-mode words, the two names that strict mode refuses, and the type names that the module imports).
const RESERVED = new Set([
  'arguments', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum',
  'eval', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'let',
  'new', 'null', 'package', 'private', 'protected', 'public', 'return', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try',
  'typeof', 'var', 'void', 'while', 'with', 'yield',
  'Checked', 'Fits', 'PgDb', 'Problem', 'Proves', 'QueryOptions', 'SqlDb', 'SqlValue', 'Takes', // the names that the module imports from the check module
  ...RUNTIME_NAMES, // and from the run time
])

// What @exec gives: the count of rows that changed, and on SQLite the row id of the last insert (Postgres has none).
const EXEC_RESULT: { readonly [dialect in Dialect]: string } = { sqlite: '{ changes: number; lastInsertRowid: number | bigint }', postgres: '{ changes: number }' }

function dirOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/'))
}

// The import path of `file` from the folder `from` (both absolute): './x' or '../x'.
function importPath(from: string, file: string): string {
  const a = from.split('/')
  const b = file.split('/')
  let i = 0
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++
  const up = a.length - i
  return (up === 0 ? './' : '../'.repeat(up)) + b.slice(i).join('/')
}

// The quoted module of a check function, as the query file at `fileName` imports it: the schema's `from` is written for schema.sql, so a relative path is moved to this file's folder.
function checkModule(env: QueryEnv, fileName: string, check: CheckRef): string {
  return quote(check.from.startsWith('.') ? importPath(dirOf(fileName), resolvePath(dirOf(env.schemaPath), check.from)) : check.from)
}

// The export name that a file gives to its one statement: userByEmail.sql gives userByEmail. '' when the file name has no letter or digit.
function nameOfFile(fileName: string): string {
  const base = fileName.slice(fileName.lastIndexOf('/') + 1)
  const stem = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base
  const type = /[A-Za-z0-9]/.test(stem) ? pascal(stem) : ''
  return type.charAt(0).toLowerCase() + type.slice(1)
}

// May `fn` be an export name here: an identifier that is not a reserved word.
// The query of a function is the module's `sql_` + its name, so no export name starts with `sql_`.
function exportable(fn: string): boolean {
  return NAME.test(fn) && !RESERVED.has(fn) && !fn.startsWith('sql_')
}

// Does the statement change data: a DML body, or a DML in a WITH list.
function changesData(q: Query): boolean {
  return q.body.kind !== 'select' || q.ctes.some((c) => changesData(c.query))
}

// Does a SELECT arm (including nested sub-SELECTs) carry a Postgres row-locking clause (FOR [NO KEY] UPDATE / FOR [KEY] SHARE)?
function armLocksRows(tokens: readonly Token[]): boolean {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === undefined || !isKeyword(t, 'for')) continue
    const a = tokens[i + 1]
    const b = tokens[i + 2]
    const c = tokens[i + 3]
    if (a !== undefined && (isKeyword(a, 'update') || isKeyword(a, 'share'))) return true
    if (a !== undefined && b !== undefined && isKeyword(a, 'key') && isKeyword(b, 'share')) return true
    if (a !== undefined && b !== undefined && c !== undefined && isKeyword(a, 'no') && isKeyword(b, 'key') && isKeyword(c, 'update')) return true
  }
  return false
}

// Does the statement write data or acquire row locks (so routing adapters send it to primary / mark dirty)?
function statementWrites(q: Query): boolean {
  if (changesData(q)) return true
  if (q.body.kind === 'select' && q.body.arms.some((a) => armLocksRows(a.tokens))) return true
  return q.ctes.some((c) => statementWrites(c.query))
}

// The result of a statement with no result annotation: @exec for an INSERT, UPDATE or DELETE with no RETURNING (there is no row to give), else @many.
function defaultResult(q: Query): 'many' | 'exec' {
  return q.body.kind !== 'select' && q.body.returning === undefined ? 'exec' : 'many'
}

// The result type of a function. With flags that change the row (`byFlags`) the rows are read-only: forms are rows of different shapes, and a
// writable array of one form is no array of another (a native build refuses the widening), so the caller reads them and never adds to them.
function resultText(dialect: Dialect, result: 'one' | 'many' | 'exec', row: string, forms: 'oneForm' | 'byFlags'): string {
  return result === 'one' ? row + ' | undefined' : result === 'many' ? (forms === 'byFlags' ? 'readonly ' : '') + row + '[]' : EXEC_RESULT[dialect]
}

// The return type of a function whose result is `result`: a Postgres call is asynchronous.
function returnsText(dialect: Dialect, result: string): string {
  return dialect === 'postgres' ? 'Promise<' + result + '>' : result
}

// One statement: `fn` is its export name and `at` the place that stands for it (its @name annotation, else line 1).
function emitStatement(host: Pick<MapperHost, 'sha256'>, env: QueryEnv, m: VirtualModule, content: string, fileName: string, st: Statement, fn: string, at: Place, add: (f: Finding) => void): void {
  const type = pascal(fn)
  const entry = env.statements.get(statementKey(env.configDir, fileName, st.name))
  const typing: StatementTyping = typeStatement(env.emit, st.tokens, entry?.lock ?? { forms: [], params: [] }) // a statement that the lock lacks is stale in every form
  if (entry !== undefined) {
    const stale = staleFinding(content, entry.hash, sqlHash(host, st.tokens))
    if (stale !== undefined) add(stale)
  }
  typing.findings.forEach(add)
  unreadFindings(env, st, content, typing, add)
  const shaped = readShape(st.tokens)
  const result = st.result?.result ?? (shaped.kind === 'ok' ? defaultResult(shaped.query) : 'many')
  if (st.result?.result === 'one' && shaped.kind === 'ok' && changesData(shaped.query)) add(annotationFinding(st.result.at, { kind: 'oneOnDml' }))

  const forms = typing.rows.kind === 'one' ? [{ name: type + 'Row', values: undefined, cols: typing.rows.cols }] : typing.rows.forms.map((f, i) => ({ name: type + 'Row' + String(i), values: f.values, cols: f.cols }))
  const problems: Finding[] = []
  paramsInterface(env.emit, m, type + 'Params', typing.params, typing.flags, typing.sorts, st.params, problems)
  if (result !== 'exec') for (const f of forms) rowInterface(env.emit, m, f.name, f.cols, st.cols, problems)
  problems.forEach(add)
  if (result !== 'exec' && typing.rows.kind === 'byFlags') m.body.raw('export type ' + type + 'Row = ' + forms.map((f) => f.name).join(' | ') + '\n')

  // Each annotation is checked by name: an annotation that names nothing is a Problem, never ignored. A statement that has no usable
  // form has no names to check against: its shape Problem is the one that shows.
  if (typing.usable) {
    for (const n of st.params) {
      if (!typing.params.some((p) => fold(p.name) === fold(n.name))) add(annotationFinding(n.at, { kind: 'noParam', name: n.name, statement: fn }))
    }
    for (const n of st.cols) {
      if (result === 'exec' || !forms.some((f) => f.cols.some((c) => fold(c.name) === fold(n.name)))) add(annotationFinding(n.at, { kind: 'noColumn', name: n.name, statement: fn }))
    }
  }

  const dialect = env.emit.dialect
  const dbType = m.useDb(dialect)
  m.useQueryOptions()
  const pieces = sqlPieces(env.emit.dialect, st.tokens)
  const writes = st.write !== undefined || (shaped.kind === 'ok' && statementWrites(shaped.query))
  const b: BodyOf = { fn, at, file: fileName, key: statementKey(env.configDir, fileName, st.name), pieces, result, writes, type, forms, flags: typing.flags }
  const own = type + 'Params'
  const byFlags = result !== 'exec' && typing.rows.kind === 'byFlags'
  // One signature, or one for each form of the flags and a last one for flags that are plain booleans.
  const signature = (head: string, params: string, returns: string, tail: string): void => {
    m.body.raw(head)
    m.body.atom(fn, at)
    m.body.raw('(db: ' + dbType + ', p: ' + params + ', options?: QueryOptions): ' + returns + tail)
  }
  const overloads = (): void => {
    if (!byFlags) return
    for (const f of forms) {
      const flags = typing.flags.map((flag, i) => propName(flag.name) + (f.values?.[i] === true ? ': true' : '?: false'))
      signature('export function ', own + ' & { ' + flags.join('; ') + ' }', returnsText(dialect, resultText(dialect, result, f.name, 'byFlags')), '\n')
    }
  }
  functionBody(env, m, content, st, typing, b, overloads, signature)
}

// A column or parameter that has a type but no run-time read or bind (a Postgres array): the statement is a Problem, not a call that throws.
// A column that only an annotation types has its own Problem when the annotation is missing (annotate), so only a typed one is a finding here.
function unreadFindings(env: QueryEnv, st: Statement, content: string, typing: StatementTyping, add: (f: Finding) => void): void {
  if (typing.rows.kind === 'one') readFindings(env, st, content, typing.rows.cols, add)
  else for (const f of typing.rows.forms) readFindings(env, st, content, f.cols, add)
  for (const p of typing.params) {
    if (p.type.kind === 'typed' && bindOf(env.emit, p, textOfAnnotation(content, annotationOf(st.params, p.name))).kind === 'unreadable') add(annotationFinding(p.at, { kind: 'noRead', target: 'param', name: p.name }))
  }
}

function readFindings(env: QueryEnv, st: Statement, content: string, cols: readonly OutCol[], add: (f: Finding) => void): void {
  for (const { col } of rowMembers(env.emit.columnCase, cols).members) {
    if (col.type.kind === 'typed' && readOf(env.emit, col, textOfAnnotation(content, annotationOf(st.cols, col.name))).kind === 'unreadable') add(annotationFinding(col.at, { kind: 'noRead', target: 'col', name: col.name }))
  }
}

// What the body of one function is written from.
interface BodyOf {
  readonly fn: string
  readonly at: Place
  readonly file: string // the query file, for the path of an import
  readonly key: string // the statement as the lock and a message name it
  readonly pieces: readonly Piece[]
  readonly result: 'one' | 'many' | 'exec'
  readonly writes: boolean
  readonly type: string // the Pascal name of the statement: its Params and Row types
  readonly forms: readonly { readonly name: string; readonly values: readonly boolean[] | undefined; readonly cols: readonly OutCol[] }[]
  readonly flags: readonly FlagOut[]
}

function textOfAnnotation(content: string, annotation: DeclareAnnotation | undefined): string | undefined {
  return annotation === undefined ? undefined : content.slice(annotation.type.start, annotation.type.start + annotation.type.length)
}

// A member of the parameters object.
function access(name: string): string {
  return memberOf('p', name)
}

// The value that one parameter binds: bound as reads.ts says; a parameter of a part that is on is not undefined (nor null, in a filter).
function bindExpr(env: QueryEnv, m: VirtualModule, st: Statement, typing: StatementTyping, content: string, b: BodyOf, proofs: Map<string, Proof>, name: string): string {
  const p = typing.params.find((x) => x.name === name)
  const annotation = annotationOf(st.params, name)
  const spec = p === undefined ? undefined : bindOf(env.emit, p, textOfAnnotation(content, annotation))
  if (p === undefined || spec === undefined || spec.kind === 'unreadable') {
    m.useRuntime('unreadable')
    return 'unreadable(q, ' + quote('parameter ' + name) + ')'
  }
  let value = access(name)
  if (p.optional) {
    const guard = spec.nullable ? 'onItem' : 'onFilter'
    m.useRuntime(guard)
    value = guard + '(' + value + ', q, ' + quote(name) + ')'
  }
  switch (spec.kind) {
    case 'bind': {
      if (spec.takes !== undefined) addProof(proofs, { check: 'Takes', value: b.type + 'Params[' + quote(name) + ']', own: spec.takes, at: annotation === undefined ? p.at : annotation.type })
      if (spec.bind === 'plain') return value
      const f = bindFunction(spec.bind, spec.nullable)
      m.useRuntime(f)
      return f + '(' + value + ', q, ' + quote(name) + ')'
    }
    case 'json': {
      const f = bindFunction('json', spec.nullable)
      m.useRuntime(f)
      return f + '(' + value + ', q, ' + quote(name) + ', ' + m.useCheck(spec.check.name, checkModule(env, b.file, spec.check)) + ')'
    }
    case 'jsonAny': {
      const f = bindFunction('jsonAny', spec.nullable)
      m.useRuntime(f)
      return f + '(' + value + ', q, ' + quote(name) + ')'
    }
    default: return assertNever(spec)
  }
}

// A type that tsc is asked to allow (check.ts): the member of a Row that a read is cast to (`Proves`), or of a Params that a plain bind passes on (`Takes`), over what the
// database gives or takes.
interface Proof {
  readonly check: 'Proves' | 'Takes'
  readonly value: string // `Row['x']` or `Params['x']`
  readonly own: string
  readonly at: Place // the type of the annotation, else the select item or the first use of the parameter
}

// Once for each place, type and rule: a column read in two forms, or a parameter bound twice, asks once.
function addProof(proofs: Map<string, Proof>, proof: Proof): void {
  const key = proof.check + ':' + String(proof.at.start) + ':' + String(proof.at.length) + ':' + proof.own
  if (!proofs.has(key)) proofs.set(key, proof)
}

// The literals of a union as an array literal.
function labelsText(labels: readonly Label[]): string {
  return '[' + labels.map((l) => (typeof l === 'string' ? quote(l) : String(l))).join(', ') + ']'
}

// The local name of the check function of a JSON read: the imported one that a schema annotation names, or the one that the mapper writes into the module.
function jsonCheck(m: VirtualModule, env: QueryEnv, fileName: string, check: JsonCheck): string {
  if (check.kind === 'import') return m.useCheck(check.ref.name, checkModule(env, fileName, check.ref))
  const written = jsonOf(env.emit, check.shape)
  return m.shape(written.type, written.test)
}

// The object of one Row: each member read from its place in the result row `r`. A read that is cast is added to `proofs`. `readsRow` is false when no member
// reads `r` (every column is unreadable), so that a loop over the rows does not bind a name that nothing uses.
function rowLiteral(m: VirtualModule, env: QueryEnv, st: Statement, content: string, b: BodyOf, proofs: Map<string, Proof>, form: BodyOf['forms'][number], indent: string): { readonly text: string; readonly readsRow: boolean } {
  let readsRow = false
  const members = rowMembers(env.emit.columnCase, form.cols).members.map(({ col, index, prop }) => {
    const annotation = annotationOf(st.cols, col.name)
    const spec = readOf(env.emit, col, textOfAnnotation(content, annotation))
    let value: string
    if (spec.kind === 'unreadable') {
      m.useRuntime('unreadable')
      value = 'unreadable(q, ' + quote('column ' + col.name) + ')'
    } else {
      readsRow = true
      const f = readFunction(spec)
      m.useRuntime(f)
      let extra = ''
      let own: string | undefined // what the read proves, when its value is cast to the member
      let call: string | undefined // the whole read, for a column that is read by more than one call
      switch (spec.kind) {
        case 'read': own = spec.cast ? returnType(spec.read) : undefined; break
        case 'label': extra = ', ' + labelsText(spec.labels); break
        case 'json': {
          const check = jsonCheck(m, env, b.file, spec.check)
          extra = ', ' + check
          own = spec.cast ? m.checkedType(check) : undefined
          break
        }
        case 'jsonAny':
          if (spec.cast) {
            m.useRuntime('anyJson') // only its type is used: what the read proves
            own = m.checkedType('anyJson')
          }
          break
        case 'array': {
          // The cells of the elements, each read as the element type is read outside an array: `pgCells(r[0], q, 'col', 'text').map((item) => text(item, q, 'col'))`; a label read takes its labels as it does there.
          const e = spec.element
          const ef = readFunction(e)
          m.useRuntime(ef)
          const each = '(item) => ' + ef + '(item, q, ' + quote(col.name) + (e.kind === 'label' ? ', ' + labelsText(e.labels) : '') + ')'
          const cells = f + '(r[' + String(index) + '], q, ' + quote(col.name) + ', ' + quote(spec.cell) + ')'
          call = spec.nullable ? '(' + cells + '?.map(' + each + ') ?? null)' : cells + '.map(' + each + ')'
          own = spec.cast ? arrayType(spec.element) : undefined
          break
        }
        default: return assertNever(spec)
      }
      const member = form.name + '[' + quote(prop) + ']'
      value = (call ?? f + '(r[' + String(index) + '], q, ' + quote(col.name) + extra + ')') + (own === undefined ? '' : ' as ' + member)
      if (own !== undefined) addProof(proofs, { check: 'Proves', value: member, own, at: annotation === undefined ? col.at : annotation.type })
    }
    return indent + '  ' + propName(prop) + ': ' + value + ',\n'
  })
  return { text: '{\n' + members.join('') + indent + '}', readsRow }
}

// The condition under which the flags of a call select `form`.
function formWhen(b: BodyOf, form: BodyOf['forms'][number]): string {
  return b.flags.map((flag, j) => access(flag.name) + (form.values?.[j] === true ? ' === true' : ' !== true')).join(' && ')
}

// The Row of a result row, one statement for each form: `if (flags select the form) return` the Row of that form, and the last form with no condition.
function rowReturns(m: VirtualModule, env: QueryEnv, st: Statement, content: string, b: BodyOf, proofs: Map<string, Proof>): string {
  const last = b.forms.length - 1
  return b.forms.map((f, i) => {
    const { text } = rowLiteral(m, env, st, content, b, proofs, f, '  ')
    return i === last ? '  return ' + text + '\n' : '  if (' + formWhen(b, f) + ') return ' + text + '\n'
  }).join('')
}

// The array of the Rows of a call, one block for each form: its own array type, so that no array of a union is built and no Row is cast to a union.
function rowArrays(m: VirtualModule, env: QueryEnv, st: Statement, content: string, b: BodyOf, proofs: Map<string, Proof>): string {
  const last = b.forms.length - 1
  return b.forms.map((f, i) => {
    const indent = i === last ? '  ' : '    '
    const { text, readsRow } = rowLiteral(m, env, st, content, b, proofs, f, indent)
    const body = indent + 'const out: ' + f.name + '[] = []\n' + indent + 'for (const ' + (readsRow ? 'r' : '_') + ' of rows) out.push(' + text + ')\n' + indent + 'return out\n'
    return i === last ? body : '  if (' + formWhen(b, f) + ') {\n' + body + '  }\n'
  }).join('')
}

// The piece as the object that `defineForms` takes.
function pieceLiteral(p: Piece): string {
  switch (p.kind) {
    case 'sql': return '{ kind: ' + quote('sql') + ', text: ' + quote(p.text) + ' }'
    case 'param': return '{ kind: ' + quote('param') + ', name: ' + quote(p.name) + ' }'
    case 'sort': return '{ kind: ' + quote('sort') + ', name: ' + quote(p.name) + ', choices: [' + p.choices.map((c) => '{ name: ' + quote(c.name) + ', text: ' + quote(c.text) + ' }').join(', ') + '] }'
    case 'if': return '{ kind: ' + quote('if') + ', name: ' + quote(p.name) + ', pieces: [' + p.pieces.map(pieceLiteral).join(', ') + '] }'
    case 'flag': return '{ kind: ' + quote('flag') + ', name: ' + quote(p.name) + ', polarity: ' + quote(p.polarity) + ', pieces: [' + p.pieces.map(pieceLiteral).join(', ') + '] }'
    default: return assertNever(p)
  }
}

// Every parameter that a piece list names, once.
function paramNames(pieces: readonly Piece[], into: string[]): readonly string[] {
  for (const p of pieces) {
    if (p.kind === 'param' && !into.includes(p.name)) into.push(p.name)
    else if (p.kind === 'if' || p.kind === 'flag') paramNames(p.pieces, into)
  }
  return into
}

// Does a SQLite statement require 64-bit bigint reads (any write / @exec statement, or any output column that is bigint/int64, untyped ANY/scalar, or unreadable)?
// When false (read-only queries with safe output columns), SQLite can disable setReadBigInts so INTEGER columns return unboxed IEEE-754 numbers on the fast path.
function needsReadBigInts(env: QueryEnv, st: Statement, content: string, b: BodyOf): boolean {
  if (b.writes || b.result === 'exec') return true
  for (const form of b.forms) {
    for (const { col } of rowMembers(env.emit.columnCase, form.cols).members) {
      const spec = readOf(env.emit, col, textOfAnnotation(content, annotationOf(st.cols, col.name)))
      if (spec.kind === 'unreadable') return true
      if (spec.kind === 'read' && (spec.read === 'bigint' || spec.read === 'int64' || spec.read === 'scalar')) return true
    }
  }
  return false
}

// The text and the parameters of the statement, the overloads, then `export function x(..) { .. }`. With no marks the text is fixed;
// with marks the call picks a form (a bit for each part and the choice of each sort) and the parameters follow its numbers.
function functionBody(env: QueryEnv, m: VirtualModule, content: string, st: Statement, typing: StatementTyping, b: BodyOf, overloads: () => void, signature: (head: string, params: string, returns: string, tail: string) => void): void {
  const dynamic = b.pieces.some((p) => p.kind !== 'sql' && p.kind !== 'param')
  const proofs = new Map<string, Proof>()
  const sql = 'sql_' + b.fn
  const fastSqlite = env.emit.dialect === 'sqlite' && !needsReadBigInts(env, st, content, b)
  const queryTail = fastSqlite ? ', ' + (b.writes ? 'true' : 'false') + ', false' : (b.writes ? ', true' : '')
  let args: string
  let setup: string
  if (dynamic) {
    m.useRuntime('defineForms')
    m.body.raw('const ' + sql + ' = defineForms(' + quote(b.key) + ', ' + quote(env.emit.dialect) + ', [\n' + b.pieces.map((p) => '  ' + pieceLiteral(p) + ',\n').join('') + ']' + queryTail + ')\n')
    const on = switchesOf(b.pieces).map((x) => (x.kind === 'if' ? access(x.name) + ' !== undefined' : access(x.name) + ' === true'))
    const picks = sortsOf(b.pieces).map((x) => access(x.name))
    setup = '  const f = ' + sql + '.form([' + on.join(', ') + '], [' + picks.join(', ') + '])\n  const q = f.query\n'
    const cases = paramNames(b.pieces, []).map((name) => '      case ' + quote(name) + ': return ' + bindExpr(env, m, st, typing, content, b, proofs, name) + '\n')
    args = 'f.params.map((name): SqlValue => {\n    switch (name) {\n' + cases.join('') + "      default: return unreadable(q, 'parameter ' + name)\n    }\n  })"
    m.useRuntime('unreadable')
    m.useSqlValue() // the callback's own return type: the never of `unreadable` then joins no union, which a native build refuses
  } else {
    const rendered = renderSql(env.emit.dialect, b.pieces, { values: [], flags: [], sorts: new Map<string, string>() })
    m.useRuntime('defineQuery')
    m.body.raw('const ' + sql + ' = defineQuery(' + quote(b.key) + ', ' + quote(rendered.text) + queryTail + ')\n')
    setup = '  const q = ' + sql + '\n'
    args = '[' + rendered.params.map((name) => bindExpr(env, m, st, typing, content, b, proofs, name)).join(', ') + ']'
  }
  overloads() // they follow the module's const and stand right before the implementation
  // With flags that change the row the implementation returns one of the overloads' own types (a read-only array of one form, never an array of the union), so no array widens.
  const byFlags = b.forms.length > 1
  const dialect = env.emit.dialect
  const returns = byFlags && b.result === 'many' ? b.forms.map((f) => resultText(dialect, 'many', f.name, 'byFlags')).join(' | ') : resultText(dialect, b.result, b.type + 'Row', 'oneForm')
  signature(dialect === 'postgres' ? 'export async function ' : 'export function ', b.type + 'Params', returnsText(dialect, returns), ' {\n')
  m.body.raw(setup)
  const wait = dialect === 'postgres' ? 'await ' : '' // a Postgres handle answers with a Promise
  switch (b.result) {
    case 'exec':
      m.body.raw('  return ' + wait + 'db.run(q, ' + args + ', options)\n')
      break
    case 'one':
      m.body.raw('  const r = ' + wait + 'db.one(q, ' + args + ', options)\n  if (r === undefined) return undefined\n' + rowReturns(m, env, st, content, b, proofs))
      break
    case 'many':
      m.body.raw('  const rows = ' + wait + 'db.all(q, ' + args + ', options)\n' + rowArrays(m, env, st, content, b, proofs))
      break
    default: return assertNever(b.result)
  }
  m.body.raw('}\n')
  for (const c of proofs.values()) m.proof(c.check, c.value, c.own, annotationMessage({ kind: 'unproven' }), c.at)
}

// The module of the query file `content` (its tokens are `tokens`) at `fileName`.
export function queryModule(host: Pick<MapperHost, 'sha256'>, env: QueryEnv, fileName: string, content: string, tokens: readonly Token[]): MappedOutput {
  const file = readQueryFile(tokens)
  const m = new VirtualModule(content, quote(importPath(dirOf(fileName), env.schemaPath) + env.schemaSuffix))
  const problems: Finding[] = []
  const seen = new Set<string>()
  const add = (f: Finding): void => {
    const k = String(f.at.start) + ':' + String(f.at.length) + ':' + f.message
    if (!seen.has(k)) {
      seen.add(k)
      problems.push(f)
    }
  }
  file.findings.forEach(add)
  importLines(m, file.imports)
  const taken = new Map<string, string>() // the type name of an export, to the statement that has it
  for (const st of file.statements) {
    const fn = st.name === undefined ? nameOfFile(fileName) : st.name.name
    const at = st.name === undefined ? firstLine(content) : st.name.at
    const had = taken.get(pascal(fn))
    if (!exportable(fn) || (had !== undefined && had !== fn)) {
      add(annotationFinding(at, { kind: 'exportName', name: fn === '' ? fileName.slice(fileName.lastIndexOf('/') + 1) : fn }))
    } else if (had === undefined) { // a name that two statements share is the finding "second statement named x" already
      taken.set(pascal(fn), fn)
      emitStatement(host, env, m, content, fileName, st, fn, at, add)
    }
  }
  problems.forEach((f, i) => m.problem(f.message, f.at, i))
  return m.output()
}

const NAMED = /^[ \t]*--[ \t]*@name[ \t]+([A-Za-z_$][\w$]*)[ \t]*$/gm // a -- @name line, as annotations.ts reads it

// A query file that cannot be typed (text that the lexer cannot read, or a project with no lock): its one Problem and the
// names that the file would export, typed `any`, so that its callers add no second error. The names are read from the
// text by line, as the lexer cannot be trusted here: each -- @name x line, else the one that the file name gives.
export function unreadableQueryModule(fileName: string, content: string, finding: Finding): MappedOutput {
  const m = new VirtualModule(content, undefined)
  const written = [...content.matchAll(NAMED)].map((x) => x[1] ?? '')
  const names = new Set<string>()
  for (const fn of written.length > 0 ? written : [nameOfFile(fileName)]) if (exportable(fn)) names.add(fn)
  const at = firstLine(content)
  for (const fn of names) {
    const type = pascal(fn)
    m.body.raw('export type ' + type + 'Params = any\nexport type ' + type + 'Row = any\n')
    m.body.raw('export declare function ')
    m.body.atom(fn, at)
    m.body.raw('(db: any, p: any, options?: any): any\n') // any handle: the project has no lock, so its dialect is not known, and the one Problem is the lock
  }
  m.problem(finding.message, finding.at, 0)
  return m.output()
}
