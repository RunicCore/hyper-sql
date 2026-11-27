// Every message the mapper shows, with its code, in one table. A message names the fix.
// The option messages go to TypeScript as optionDiagnostics (path inside the mapper's options, code, text).
import { asString } from '../json.ts'
import { assertNever } from '../never.ts'

export const ERROR_PREFIX = 'HSQL'

export function errorCode(code: number): string {
  return ERROR_PREFIX + String(code)
}

export function coded(code: number, text: string): string {
  return errorCode(code) + ': ' + text
}

export type OptionProblemKind = 'notObject' | 'dialect' | 'schema' | 'lock' | 'types' | 'sqliteStrict' | 'columnCase' | 'unknown'

export interface OptionProblem {
  readonly path: readonly string[]
  readonly code: number
  readonly messageText: string
}

const optionMessages: { readonly [K in OptionProblemKind]: { readonly code: number; readonly text: string } } = {
  notObject: { code: 9001, text: 'options must be an object: { "dialect": "sqlite" | "postgres", "schema": "db/schema.sql", "lock": "sql.lock" }' },
  dialect: { code: 9002, text: 'dialect is required and must be "sqlite" or "postgres"' },
  schema: { code: 9003, text: 'schema must be a file path, for example "db/schema.sql"' },
  lock: { code: 9004, text: 'lock must be a file path, for example "sql.lock"' },
  unknown: { code: 9005, text: 'unknown option: the options are dialect, schema, lock, sqliteStrict, columnCase and types' },
  sqliteStrict: { code: 9007, text: 'sqliteStrict must be true or false: false lets the SQLite pull accept a table that is not STRICT' },
  columnCase: { code: 9008, text: 'columnCase must be "preserve" or "camel": "camel" turns snake_case output column names into camelCase' },
  types: { code: 9006, text: 'types must be an object that sets int8 to "bigint" or "number" and timestamp to "string" or "Date", for example { "int8": "number", "timestamp": "Date" }' },
}

export function optionProblem(kind: OptionProblemKind, path: readonly string[]): OptionProblem {
  const m = optionMessages[kind]
  return { path, code: m.code, messageText: m.text }
}

// The message of a Problem, from the text of TypeScript's error for it (src/check.ts: Problem<"message"> fails its constraint `never`), or undefined when the error is another.
const PROBLEM_ERROR = /^Type '("(?:[^"\\]|\\.)*")' does not satisfy the constraint 'never'\.$/
export function problemMessage(errorText: string): string | undefined {
  const found = PROBLEM_ERROR.exec(errorText)
  const quoted = found?.[1]
  if (quoted === undefined) return undefined
  try {
    return asString(JSON.parse(quoted))
  } catch {
    return undefined
  }
}

type LockKind = 'missing' | 'unreadable' | 'stale'

const LOCK_CODES: { readonly [K in LockKind]: number } = { missing: 1001, unreadable: 1002, stale: 1003 }

// The one Problem of a project that has no lock file; lock is the path as the options write it.
export function noLockMessage(lock: string): string {
  return coded(LOCK_CODES.missing, lock + ' not found: run hyper-sql pull')
}

// The one Problem of a project whose lock file cannot be read; `why` says where.
export function badLockMessage(lock: string, why: string): string {
  return coded(LOCK_CODES.unreadable, lock + ' is not a lock file (' + why + '): run hyper-sql pull')
}

// What the lexer found open at the end of the text: a quote or a comment with no closer.
export type UnclosedKind = 'string' | 'quoted name' | 'comment'

const UNCLOSED_CODES: { readonly [K in UnclosedKind]: number } = { string: 2001, 'quoted name': 2002, comment: 2003 }

export function unclosedMessage(what: UnclosedKind, closer: string): string {
  return coded(UNCLOSED_CODES[what], 'unclosed ' + what + ': add the closing ' + closer)
}

// The findings about the annotations of a file (-- @name, -- @col, ...) and about the lock being stale.
export type AnnotationProblem =
  | { readonly kind: 'unknownTag'; readonly tag: string }
  | { readonly kind: 'form'; readonly usage: string } // the annotation is not written as its usage line says
  | { readonly kind: 'secondResult' } // two of @one, @many, @exec
  | { readonly kind: 'secondWrite' } // two @write annotations
  | { readonly kind: 'secondName'; readonly name: string }
  | { readonly kind: 'secondDeclare'; readonly target: 'param' | 'col'; readonly name: string }
  | { readonly kind: 'beforeName' } // a statement annotation before the first @name of a file that has @name
  | { readonly kind: 'sqlBeforeName' }
  | { readonly kind: 'typeNoColumn' }
  | { readonly kind: 'typeNotInSchema'; readonly table: string; readonly column: string } // a @type on a column that the lock has no table or column for
  | { readonly kind: 'typeNameTaken'; readonly name: string } // a type name that schema.sql.ts already uses: a table interface or a check type
  | { readonly kind: 'twoSources'; readonly name: string } // one type name imported from two files by @type annotations
  | { readonly kind: 'columnType'; readonly table: string; readonly column: string; readonly type: string } // a column whose database type has no TS type
  | { readonly kind: 'noColumn'; readonly name: string; readonly statement: string } // a @col that names no output column
  | { readonly kind: 'noParam'; readonly name: string; readonly statement: string } // a @param that names no parameter
  | { readonly kind: 'oneOnDml' } // @one on a statement that changes data
  | { readonly kind: 'exportName'; readonly name: string } // a statement name that cannot be an export
  | { readonly kind: 'checkColumn'; readonly table: string; readonly column: string; readonly type: string } // the check form on a column that holds no JSON text
  | { readonly kind: 'unproven' } // an annotation's type that the read or the bind does not prove: a conversion in an alias, a type wider or narrower than the database value
  | { readonly kind: 'noRead'; readonly target: 'col' | 'param'; readonly name: string } // a column or parameter that has a type but no run-time read or bind (an array parameter whose element has no bind, or a column that is an array of json or jsonb)

function annotationCode(p: AnnotationProblem): number {
  switch (p.kind) {
    case 'unknownTag': return 3001
    case 'form': return 3002
    case 'secondResult': return 3003
    case 'secondName': return 3004
    case 'secondDeclare': return 3005
    case 'beforeName': return 3006
    case 'sqlBeforeName': return 3007
    case 'typeNoColumn': return 3008
    case 'typeNotInSchema': return 3009
    case 'typeNameTaken': return 3010
    case 'twoSources': return 3011
    case 'columnType': return 3012
    case 'noColumn': return 3013
    case 'noParam': return 3014
    case 'oneOnDml': return 3015
    case 'exportName': return 3016
    case 'checkColumn': return 3017
    case 'unproven': return 3018
    case 'noRead': return p.target === 'col' ? 3019 : 3020
    case 'secondWrite': return 3021
    default: return assertNever(p)
  }
}

function annotationBody(p: AnnotationProblem): string {
  switch (p.kind) {
    case 'unknownTag': return 'unknown annotation @' + p.tag
    case 'form': return 'malformed annotation: write ' + p.usage
    case 'secondResult': return 'second result annotation'
    case 'secondWrite': return 'second @write annotation: keep only one'
    case 'secondName': return 'second statement named ' + p.name
    case 'secondDeclare': return 'second annotation for ' + (p.target === 'col' ? 'column' : 'parameter') + ' ' + p.name
    case 'beforeName': return 'annotation before the first @name'
    case 'sqlBeforeName': return 'SQL before the first @name: start the statement with -- @name x'
    case 'typeNoColumn': return '@type is on no column: write it on the line where the column starts'
    case 'typeNotInSchema': return 'no column ' + p.table + '.' + p.column + ' in the schema: run hyper-sql pull, or write the annotation on a column that the lock has'
    case 'typeNameTaken': return p.name + ' is already a name in schema.sql.ts (a table interface or a check type): give the type another name'
    case 'twoSources': return p.name + ' is imported from two files: import each type name from one file'
    case 'columnType': return 'column ' + p.table + '.' + p.column + ': ' + (p.type === '' ? 'the column has no declared type' : 'the database type ' + p.type + ' has no TypeScript type here') + '; add -- @type <type> on the column'
    case 'noColumn': return 'no column ' + p.name + ' in ' + p.statement
    case 'noParam': return 'no parameter :' + p.name + ' in ' + p.statement
    case 'oneOnDml': return '@one on a statement that changes data: the change is made before a second row shows, so use @many'
    case 'exportName': return p.name + ' cannot be an export name (it is a TypeScript reserved word, a name that the module imports, a name that starts with sql_, or its type names belong to another statement): write -- @name x with another name'
    case 'checkColumn': return 'column ' + p.table + '.' + p.column + ' is ' + p.type + ', and the check form reads JSON text: write the annotation on a TEXT (SQLite) or json or jsonb (Postgres) column, or write it without check'
    case 'noRead':
      return p.target === 'col'
        ? 'column ' + p.name + ': the run time has no read for its type (a Postgres array of json or jsonb): select it as JSON, to_jsonb(' + p.name + '), or as text, ' + p.name + '::text'
        : 'parameter ' + p.name + ': the run time has no bind for its type (a Postgres array whose elements are not numbers, text, booleans or enum labels): pass the elements as text and cast, :' + p.name + '::text[]'
    case 'unproven': return "the annotation's type is not proven by the database type: write the type itself, a brand over it or a union of string or number literals, and write boolean, Date or the JSON check form in the annotation itself"
    default: return assertNever(p)
  }
}

export function annotationMessage(p: AnnotationProblem): string {
  return coded(annotationCode(p), annotationBody(p))
}

export const STALE_MESSAGE = coded(LOCK_CODES.stale, 'changed since the last sql pull: run hyper-sql pull')

// The findings of the shape walk: a statement whose outline cannot be read.
export type ShapeProblem =
  | { readonly kind: 'unbalanced'; readonly bracket: string }
  | { readonly kind: 'statement'; readonly word: string } // the first word after any WITH list ('' for no word)
  | { readonly kind: 'with' }
  | { readonly kind: 'from' }
  | { readonly kind: 'nestedJoin' } // a second ON or USING after one right item
  | { readonly kind: 'merge' } // a MERGE whose outline is not MERGE INTO t USING s ON c, then WHEN arms

function shapeCode(p: ShapeProblem): number {
  switch (p.kind) {
    case 'unbalanced': return 4001
    case 'statement': return p.word === '' ? 4007 : 4002
    case 'with': return 4003
    case 'from': return 4004
    case 'nestedJoin': return 4005
    case 'merge': return 4006
    default: return assertNever(p)
  }
}

function shapeBody(p: ShapeProblem): string {
  switch (p.kind) {
    case 'unbalanced': return 'bracket ' + p.bracket + ' has no match: add the matching bracket'
    case 'statement':
      return p.word === ''
        ? 'empty statement: write a SELECT, INSERT, UPDATE, DELETE or MERGE'
        : 'a statement is a SELECT, INSERT, UPDATE, DELETE or MERGE (Postgres), after any WITH list, not ' + p.word + ': run it on the raw database handle'
    case 'merge': return 'MERGE: write MERGE INTO t [AS a] USING s [AS b] ON condition, then one or more WHEN [NOT] MATCHED [BY SOURCE | BY TARGET] [AND condition] THEN UPDATE SET …, INSERT … VALUES (…), DELETE or DO NOTHING'
    case 'with': return 'WITH list: write name [(columns)] AS (statement), one for each CTE'
    case 'nestedJoin': return 'a join has a second ON or USING here: write the nested join in brackets, a LEFT JOIN (b JOIN c ON ..) ON ..'
    case 'from': return 'FROM item: write a table, a function call or a (subquery), then its alias'
    default: return assertNever(p)
  }
}

export function shapeMessage(p: ShapeProblem): string {
  return coded(shapeCode(p), shapeBody(p))
}

// The findings of the type rules: a form that is refused with its rewrite, a Problem no annotation removes.
export type TypingProblem =
  | { readonly kind: 'natural' }
  | { readonly kind: 'using' }
  | { readonly kind: 'ambiguous'; readonly name: string } // a bare column that two FROM items have
  | { readonly kind: 'star'; readonly what: string } // a * or t.* over a FROM item whose columns are not known
  | { readonly kind: 'duplicate'; readonly name: string } // two output columns with one name: a row has one key for each name

const TYPING_CODES: { readonly [K in TypingProblem['kind']]: number } = { natural: 5001, using: 5002, ambiguous: 5003, star: 5004, duplicate: 5005 }

function typingBody(p: TypingProblem): string {
  switch (p.kind) {
    case 'natural': return 'NATURAL JOIN: use ON with qualified columns'
    case 'using': return 'JOIN .. USING: use ON with qualified columns'
    case 'ambiguous': return 'column ' + p.name + ' is in more than one FROM item: qualify it, a.' + p.name
    case 'star': return '* cannot list the columns of ' + p.what + ': write the columns by name'
    case 'duplicate': return 'two output columns are named ' + p.name + ': give one of them an alias, AS another_name'
    default: return assertNever(p)
  }
}

export function typingMessage(p: TypingProblem): string {
  return coded(TYPING_CODES[p.kind], typingBody(p))
}

// Why the rules cannot type a value: the user adds an annotation (-- @col or -- @param) that claims the type.
export type AnnotateWhy =
  | { readonly kind: 'call' } // a table function, VALUES list or LATERAL subquery whose columns the mapper does not know: at the top of a Postgres statement the lock gives the type, so this is SQLite's other table functions
  | { readonly kind: 'table'; readonly name: string } // a table that the lock does not have
  | { readonly kind: 'unresolved'; readonly name: string } // a column that no FROM item of the query has
  | { readonly kind: 'expression' } // SQLite gives no base type for an expression
  | { readonly kind: 'origin' } // the lock has another source column than the one that the query text gives
  | { readonly kind: 'dbType'; readonly type: string | undefined } // Postgres: the lock has no type here, or none that maps to TS
  | { readonly kind: 'shape' } // a parameter that no accepted shape types: it is not compared with a column the mapper resolves
  | { readonly kind: 'conflict' } // a parameter whose uses give different types
  | { readonly kind: 'mixed' } // the arguments of coalesce have different TS types, and SQLite gives no type for the call
  | { readonly kind: 'arms' } // the arms of a set operation have different types, and SQLite does not say which one wins

const ANNOTATE_CODES: { readonly [K in AnnotateWhy['kind']]: number } = { call: 6001, table: 6002, unresolved: 6003, expression: 6004, origin: 6005, dbType: 6006, shape: 6007, conflict: 6008, mixed: 6009, arms: 6010 }

function whyText(why: AnnotateWhy): string {
  switch (why.kind) {
    case 'call': return 'it may come from a table function or a VALUES list, whose columns the mapper does not know'
    case 'table': return 'table ' + why.name + ' is not in the lock'
    case 'unresolved': return why.name + ' is no column of one FROM item'
    case 'expression': return 'the database cannot solve the type of an expression'
    case 'origin': return 'the lock has another source column than the one that the query text gives'
    case 'shape': return 'it is not compared with a column of the query, so its type is not known'
    case 'conflict': return 'its uses give different types'
    case 'mixed': return 'its arguments have different types, and the database cannot solve the type of a call'
    case 'arms': return 'its UNION, INTERSECT or EXCEPT arms have different types'
    case 'dbType': return why.type === undefined ? 'the lock has no type for it' : 'the database type ' + why.type + ' has no TypeScript type here'
    default: return assertNever(why)
  }
}

// The Problem over a select item or a parameter that the rules cannot type; `name` is the annotation's name.
export function annotateMessage(target: 'col' | 'param', name: string, why: AnnotateWhy): string {
  return coded(ANNOTATE_CODES[why.kind], (target === 'col' ? 'column ' : 'parameter ') + name + ': ' + whyText(why) + '; add -- @' + target + ' ' + name + ': <type>')
}

// The findings of the dynamic marks (spec #dynamic). `name` is the name of the mark, `mark` the mark as written, so a
// message shows the rewrite in the user's own words.
export type PartProblem =
  | { readonly kind: 'malformed' } // a block comment that starts like a mark and is not written as one
  | { readonly kind: 'nested' }
  | { readonly kind: 'strayEnd' }
  | { readonly kind: 'unclosed'; readonly mark: string }
  | { readonly kind: 'select'; readonly mark: string } // a value part in a select list
  | { readonly kind: 'elsewhere'; readonly mark: string } // a value part where no rule lets one stand
  | { readonly kind: 'firstTerm'; readonly mark: string } // the WHERE or HAVING word is in the part, or stands before it with no term between
  | { readonly kind: 'trailingAnd'; readonly mark: string }
  | { readonly kind: 'notTerm'; readonly mark: string }
  | { readonly kind: 'orPart'; readonly mark: string }
  | { readonly kind: 'orBefore'; readonly mark: string } // an OR earlier in the same clause
  | { readonly kind: 'notWhole'; readonly mark: string } // a part whose brackets do not close in it, or that runs into the next clause
  | { readonly kind: 'outside'; readonly param: string; readonly mark: string } // a parameter of a part that is used outside it
  | { readonly kind: 'noUse'; readonly mark: string } // p of /*if :p*/ is not in its part
  | { readonly kind: 'setItem'; readonly mark: string } // a SET part that is not one item with its comma
  | { readonly kind: 'setAlone'; readonly mark: string } // a SET list with no item that is always on
  | { readonly kind: 'insertItem'; readonly mark: string } // a part of an INSERT list that is not one item with its comma in front
  | { readonly kind: 'insertFirst'; readonly mark: string } // a part of an INSERT list with no item that is always on before it
  | { readonly kind: 'insertPair'; readonly mark: string } // a column part or a value part with no partner at its place in the other list
  | { readonly kind: 'insertRows'; readonly mark: string } // a value part in a VALUES list of more than one row
  | { readonly kind: 'noDefault'; readonly mark: string; readonly column: string } // an optional INSERT column that has no default and is NOT NULL
  | { readonly kind: 'merge'; readonly mark: string } // any part inside a MERGE
  | { readonly kind: 'sortForm'; readonly mark: string } // choices that are not name = SQL, split by |
  | { readonly kind: 'sortDuplicate'; readonly mark: string; readonly choice: string }
  | { readonly kind: 'sortChoices'; readonly name: string } // one sort name, two lists of choices
  | { readonly kind: 'sortPlace'; readonly mark: string } // a sort mark outside an ORDER BY
  | { readonly kind: 'sortDrift'; readonly mark: string; readonly first: string } // the text between the marks is not the first choice
  | { readonly kind: 'markValue'; readonly name: string; readonly marks: string } // :p in the SQL, where p is the name of a flag or a sort
  | { readonly kind: 'twoRoles'; readonly name: string } // one name for marks of two kinds
  | { readonly kind: 'tooManyFlags'; readonly name: string; readonly max: number } // the flag that is one too many

const PART_CODES: { readonly [K in PartProblem['kind']]: number } = {
  malformed: 7001, nested: 7002, strayEnd: 7003, unclosed: 7004, select: 7005, elsewhere: 7006,
  firstTerm: 7007, trailingAnd: 7008, notTerm: 7009, orPart: 7010, orBefore: 7011, notWhole: 7012,
  outside: 7013, noUse: 7014, setItem: 7015, setAlone: 7016, insertItem: 7017, insertFirst: 7018,
  insertPair: 7019, insertRows: 7020, merge: 7021, noDefault: 7022, sortForm: 7023, sortDuplicate: 7024,
  sortChoices: 7025, sortPlace: 7026, sortDrift: 7027, markValue: 7028, twoRoles: 7029, tooManyFlags: 7030,
}

function partBody(p: PartProblem): string {
  switch (p.kind) {
    case 'malformed': return 'malformed mark: write /*if :p*/, /*on :f*/, /*off :f*/, /*sort :p a = x | b = y*/ or /*end*/'
    case 'nested': return 'a mark inside a part: marks do not nest, so close the part with /*end*/ first'
    case 'strayEnd': return '/*end*/ closes no part: remove it, or open the part with /*if :p*/'
    case 'unclosed': return p.mark + ' has no /*end*/: add /*end*/ after the last token of the part'
    case 'select': return p.mark + ' is around a select item: use a flag, /*on :f*/ … /*end*/, or write two named statements'
    case 'elsewhere': return p.mark + ' stands where no part may: it is one AND term of a WHERE or HAVING clause, one item of a SET list, or one INSERT column with its value; for other text use a flag, /*on :f*/ … /*end*/'
    case 'setItem': return p.mark + ' must be one whole SET item with its comma: write SET /*if :p*/ c = :p, /*end*/ updated = now()'
    case 'setAlone': return p.mark + ' leaves a comma with no item beside it in some form: keep an item outside every part after it when its comma is last, before it when its comma is first, SET /*if :p*/ c = :p, /*end*/ updated = now()'
    case 'insertFirst': return p.mark + ' has no item that is always on before it in its list, so its comma would stand first: write the first column and its value outside every part'
    case 'insertItem': return p.mark + ' must be one item of the list with its comma in front: (a /*if :c*/, c /*end*/) VALUES (:a /*if :c*/, :c /*end*/)'
    case 'insertPair': return p.mark + ' needs the part with the same name at the same place in the other list: (a /*if :c*/, c /*end*/) VALUES (:a /*if :c*/, :c /*end*/)'
    case 'insertRows': return p.mark + ' is in a VALUES list of more than one row: an optional column needs a single-row VALUES, so write one statement for each row'
    case 'merge': return p.mark + ' is in a MERGE, which takes no optional part: write the MERGE without it, or one named MERGE statement for each form'
    case 'noDefault': return p.mark + ': column ' + p.column + ' is NOT NULL and has no default, so it cannot be left out: write it outside the part, or give the column a DEFAULT in schema.sql and run hyper-sql pull'
    case 'firstTerm': return p.mark + ' must follow another term: write WHERE 1 = 1 /*if :p*/ AND … /*end*/ (HAVING 1 = 1 for HAVING), and keep the WHERE word outside the part'
    case 'trailingAnd': return p.mark + ' ends with AND: move the AND to the front, /*if :p*/ AND … /*end*/'
    case 'notTerm': return p.mark + ' must be one whole AND term: start the part with AND'
    case 'orPart': return p.mark + ' would change how the other terms bind with OR: put the OR terms in brackets, /*if :p*/ AND (a OR b) /*end*/'
    case 'orBefore': return p.mark + ' follows an OR in the same clause, so its AND would bind to the last term only: put the OR terms in brackets before it, WHERE (a OR b) /*if :p*/ AND … /*end*/'
    case 'notWhole': return p.mark + ' must be one whole term: its brackets must close inside it, and it must not run into the next clause (ORDER BY, GROUP BY, LIMIT, UNION, …)'
    case 'outside': return 'parameter ' + p.param + ' is used in ' + p.mark + ' and outside it: use it in one place'
    case 'noUse': return p.mark + ' does not use its parameter: write the parameter in the part, or use a flag, /*on :f*/ … /*end*/'
    case 'sortForm': return p.mark + ' must list its choices as name = SQL, split by |: /*sort :p newest = t.created_at DESC | title = t.title, t.id*/ t.created_at DESC /*end*/ (a lone | of the SQL goes in brackets)'
    case 'sortDuplicate': return p.mark + ' has two choices named ' + p.choice + ': give each choice its own name'
    case 'sortChoices': return p.name + ' is the name of two sorts with different choices: give each its own name, or write the same choices'
    case 'sortPlace': return p.mark + ' stands outside an ORDER BY: write ORDER BY /*sort :p a = x | b = y*/ x /*end*/'
    case 'sortDrift': return p.mark + ' must hold its first choice between the marks, so that the file still runs as plain SQL: write ' + p.first
    case 'markValue': return p.name + ' is the name of ' + p.marks + ', which has no value: take :' + p.name + ' out of the SQL, or give the value its own name'
    case 'twoRoles': return p.name + ' is the name of marks of two kinds (a value /*if :' + p.name + '*/, a flag /*on :' + p.name + '*/, a sort /*sort :' + p.name + ' …*/): give each its own name'
    case 'tooManyFlags': return 'flag ' + p.name + ' is one flag too many: a statement has at most ' + String(p.max) + ' flags, one form for each combination, so split it into named statements'
    default: return assertNever(p)
  }
}

export function partMessage(p: PartProblem): string {
  return coded(PART_CODES[p.kind], partBody(p))
}

// ---- the list

// Every message that the mapper shows, in one list, as a sample of each kind (the placeholders x, p and f stand for the
// user's names). A skill or a page reads this list to know each Problem and its fix. Each record has a member for every
// kind of its union, so a new kind does not compile until it has a sample here.
const MARK = '/*if :p*/'

const annotationSamples: { readonly [K in AnnotationProblem['kind']]: Extract<AnnotationProblem, { kind: K }> } = {
  unknownTag: { kind: 'unknownTag', tag: 'colm' },
  form: { kind: 'form', usage: '-- @one' },
  secondResult: { kind: 'secondResult' },
  secondWrite: { kind: 'secondWrite' },
  secondName: { kind: 'secondName', name: 'x' },
  secondDeclare: { kind: 'secondDeclare', target: 'col', name: 'x' },
  beforeName: { kind: 'beforeName' },
  sqlBeforeName: { kind: 'sqlBeforeName' },
  typeNoColumn: { kind: 'typeNoColumn' },
  typeNotInSchema: { kind: 'typeNotInSchema', table: 't', column: 'c' },
  typeNameTaken: { kind: 'typeNameTaken', name: 'x' },
  twoSources: { kind: 'twoSources', name: 'x' },
  columnType: { kind: 'columnType', table: 't', column: 'c', type: 'geometry' },
  noColumn: { kind: 'noColumn', name: 'x', statement: 'q' },
  noParam: { kind: 'noParam', name: 'x', statement: 'q' },
  oneOnDml: { kind: 'oneOnDml' },
  exportName: { kind: 'exportName', name: 'x' },
  checkColumn: { kind: 'checkColumn', table: 't', column: 'c', type: 'INTEGER' },
  unproven: { kind: 'unproven' },
  noRead: { kind: 'noRead', target: 'col', name: 'x' },
}

const shapeSamples: { readonly [K in ShapeProblem['kind']]: Extract<ShapeProblem, { kind: K }> } = {
  unbalanced: { kind: 'unbalanced', bracket: '(' },
  statement: { kind: 'statement', word: 'PRAGMA' },
  with: { kind: 'with' },
  from: { kind: 'from' },
  nestedJoin: { kind: 'nestedJoin' },
  merge: { kind: 'merge' },
}

const typingSamples: { readonly [K in TypingProblem['kind']]: Extract<TypingProblem, { kind: K }> } = {
  natural: { kind: 'natural' },
  using: { kind: 'using' },
  ambiguous: { kind: 'ambiguous', name: 'x' },
  star: { kind: 'star', what: 'x' },
  duplicate: { kind: 'duplicate', name: 'x' },
}

const annotateSamples: { readonly [K in AnnotateWhy['kind']]: Extract<AnnotateWhy, { kind: K }> } = {
  call: { kind: 'call' },
  table: { kind: 'table', name: 't' },
  unresolved: { kind: 'unresolved', name: 'x' },
  expression: { kind: 'expression' },
  origin: { kind: 'origin' },
  dbType: { kind: 'dbType', type: 'geometry' },
  shape: { kind: 'shape' },
  conflict: { kind: 'conflict' },
  mixed: { kind: 'mixed' },
  arms: { kind: 'arms' },
}

const partSamples: { readonly [K in PartProblem['kind']]: Extract<PartProblem, { kind: K }> } = {
  malformed: { kind: 'malformed' },
  nested: { kind: 'nested' },
  strayEnd: { kind: 'strayEnd' },
  unclosed: { kind: 'unclosed', mark: MARK },
  select: { kind: 'select', mark: MARK },
  elsewhere: { kind: 'elsewhere', mark: MARK },
  firstTerm: { kind: 'firstTerm', mark: MARK },
  trailingAnd: { kind: 'trailingAnd', mark: MARK },
  notTerm: { kind: 'notTerm', mark: MARK },
  orPart: { kind: 'orPart', mark: MARK },
  orBefore: { kind: 'orBefore', mark: MARK },
  notWhole: { kind: 'notWhole', mark: MARK },
  outside: { kind: 'outside', param: 'p', mark: MARK },
  noUse: { kind: 'noUse', mark: MARK },
  setItem: { kind: 'setItem', mark: MARK },
  setAlone: { kind: 'setAlone', mark: MARK },
  insertItem: { kind: 'insertItem', mark: MARK },
  insertFirst: { kind: 'insertFirst', mark: MARK },
  insertPair: { kind: 'insertPair', mark: MARK },
  insertRows: { kind: 'insertRows', mark: MARK },
  merge: { kind: 'merge', mark: MARK },
  noDefault: { kind: 'noDefault', mark: MARK, column: 'c' },
  sortForm: { kind: 'sortForm', mark: '/*sort :p a = x*/' },
  sortDuplicate: { kind: 'sortDuplicate', mark: '/*sort :p a = x | a = y*/', choice: 'a' },
  sortChoices: { kind: 'sortChoices', name: 'p' },
  sortPlace: { kind: 'sortPlace', mark: '/*sort :p a = x*/' },
  sortDrift: { kind: 'sortDrift', mark: '/*sort :p a = x*/', first: 'x' },
  markValue: { kind: 'markValue', name: 'f', marks: '/*on :f*/' },
  twoRoles: { kind: 'twoRoles', name: 'p' },
  tooManyFlags: { kind: 'tooManyFlags', name: 'f', max: 3 },
}

// One message of the list: `code` is its numeric error code, `id` is the folder of its example under examples/errors/, `text` the message as the samples above render it.
export interface MessageRow {
  readonly code: number
  readonly id: string
  readonly text: string
}

// The one rule of the folder name: <family>-<kind in kebab-case>; a space in the kind is a dash too (a variant of a kind, 'noRead param').
export function idOf(family: string, kind: string): string {
  return family + '-' + kind.replace(/[A-Z]/g, '-$&').replace(/ /g, '-').toLowerCase()
}

// The rows of one family, one for each sample. Every list below is a Record over its kind union, so a new kind does not compile until it has a sample.
export function messageRows<S extends { readonly kind: string }>(
  family: string,
  samples: readonly S[],
  code: (sample: S) => number,
  text: (sample: S) => string,
): readonly MessageRow[] {
  return samples.map((s) => ({ code: code(s), id: idOf(family, s.kind), text: text(s) }))
}

const lockSamples: { readonly [K in LockKind]: { readonly kind: K; readonly text: string } } = {
  missing: { kind: 'missing', text: noLockMessage('sql.lock') },
  unreadable: { kind: 'unreadable', text: badLockMessage('sql.lock', 'the file is not an object') },
  stale: { kind: 'stale', text: STALE_MESSAGE },
}

const unclosedSamples: { readonly [K in UnclosedKind]: { readonly kind: K; readonly closer: string } } = {
  string: { kind: 'string', closer: "'" },
  'quoted name': { kind: 'quoted name', closer: ']' },
  comment: { kind: 'comment', closer: '*/' },
}

const NO_READ_PARAM: AnnotationProblem = { kind: 'noRead', target: 'param', name: 'x' }
const STATEMENT_EMPTY: ShapeProblem = { kind: 'statement', word: '' }

// A message function of this file or of the pull joins the list through its kind union and its sample record. A variant of a kind has a row of its own only when its text
// differs in more than a placeholder (annotation-no-read-param, shape-statement-empty).
export const MESSAGES: readonly MessageRow[] = [
  ...Object.entries(optionMessages).map(([kind, m]) => ({ code: m.code, id: idOf('option', kind), text: coded(m.code, m.text) })),
  ...messageRows('lock', Object.values(lockSamples), (s) => LOCK_CODES[s.kind], (s) => s.text),
  ...messageRows('unclosed', Object.values(unclosedSamples), (s) => UNCLOSED_CODES[s.kind], (s) => unclosedMessage(s.kind, s.closer)),
  ...messageRows('annotation', Object.values(annotationSamples), annotationCode, annotationMessage),
  { code: annotationCode(NO_READ_PARAM), id: idOf('annotation', 'noRead param'), text: annotationMessage(NO_READ_PARAM) },
  ...messageRows('shape', Object.values(shapeSamples), shapeCode, shapeMessage),
  { code: shapeCode(STATEMENT_EMPTY), id: idOf('shape', 'statement empty'), text: shapeMessage(STATEMENT_EMPTY) },
  ...messageRows('typing', Object.values(typingSamples), (p) => TYPING_CODES[p.kind], typingMessage),
  ...messageRows('annotate', Object.values(annotateSamples), (why) => ANNOTATE_CODES[why.kind], (why) => annotateMessage('col', 'x', why)),
  ...messageRows('part', Object.values(partSamples), (p) => PART_CODES[p.kind], partMessage),
]
