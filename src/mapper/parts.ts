// The dynamic marks of one statement (spec #dynamic): /*if :p*/ … /*end*/ and the rest. The marks are comments, so the
// statement still reads as plain SQL; this module finds each part, checks that it stands where turning it off cannot
// break the statement, and gives the parts to the typing. A mistaken part is a finding with its rewrite. Pure.
import type { Dialect } from './dialect.ts'
import { isComment, isKeyword } from './lexer.ts'
import type { Token } from './lexer.ts'
import type { Finding, Place } from './place.ts'
import { partMessage } from './problems.ts'
import type { PartProblem } from './problems.ts'
import { readChoices } from './sort.ts'

// The clause that a mark stands in, from the nearest clause word before it at its own bracket depth.
export type PartContext = 'where' | 'having' | 'select' | 'set' | 'insertColumns' | 'insertRow' | 'order' | 'other'

// The scanner also tells INSERT INTO t ( from VALUES ( : a bracket after them is a column list or a row.
type Clause = PartContext | 'into' | 'values'

const CLAUSES = new Map<string, Clause>([
  ['select', 'select'], ['where', 'where'], ['having', 'having'], ['set', 'set'], ['insert', 'into'], ['values', 'values'],
  ['with', 'other'], ['from', 'other'], ['group', 'other'], ['order', 'order'], ['limit', 'other'], ['offset', 'other'],
  ['window', 'other'], ['returning', 'other'], ['fetch', 'other'], ['union', 'other'], ['intersect', 'other'], ['except', 'other'],
  ['conflict', 'other'],
])

// The context of each mark, by the index of its token. A bracket takes the clause of the text around it, except the
// bracket after INSERT INTO and the one after VALUES.
function contexts(tokens: readonly Token[]): ReadonlyMap<number, PartContext> {
  const out = new Map<number, PartContext>()
  const stack: Clause[] = ['other']
  let previous: Token | undefined
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === undefined) continue
    const current = stack[stack.length - 1] ?? 'other'
    if (t.kind === 'mark') {
      out.set(i, current === 'into' || current === 'values' ? 'other' : current)
    } else if (t.kind === 'open') {
      stack.push(current === 'into' ? 'insertColumns' : current === 'values' ? 'insertRow' : current)
    } else if (t.kind === 'close') {
      if (stack.length > 1) stack.pop()
    } else if (t.kind === 'word' && previous?.text !== '.' && !(previous !== undefined && isKeyword(previous, 'distinct') && isKeyword(t, 'from'))) {
      const clause = CLAUSES.get(t.text.toLowerCase())
      if (clause !== undefined) stack[stack.length - 1] = clause
    }
    if (!isComment(t)) previous = t
  }
  return out
}

export type Opener =
  | { readonly kind: 'if' | 'on' | 'off'; readonly name: string }
  | { readonly kind: 'sort'; readonly name: string; readonly choices: string } // the text after the name
  | { readonly kind: 'bad' } // a block comment that starts like a mark and is not written as one
export type Mark = Opener | { readonly kind: 'end' }

const NAME = /^[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*$/

// A mark token as a mark. The lexer made it a mark, so it starts /*if :, /*on :, /*off :, /*sort :, or is /*end*/.
export function markOf(text: string): Mark {
  const body = text.slice(2, text.length - 2).trim()
  if (body === 'end') return { kind: 'end' }
  const space = body.search(/\s/)
  const word = body.slice(0, space)
  const after = body.slice(space).trim() // :name and what follows
  const gap = after.search(/\s/)
  const name = gap < 0 ? after.slice(1) : after.slice(1, gap)
  const rest = gap < 0 ? '' : after.slice(gap).trim()
  if (!NAME.test(name)) return { kind: 'bad' }
  if (word === 'sort') return { kind: 'sort', name, choices: rest }
  if (rest !== '') return { kind: 'bad' }
  return word === 'if' ? { kind: 'if', name } : word === 'on' ? { kind: 'on', name } : { kind: 'off', name }
}

function markText(kind: 'if' | 'on' | 'off' | 'sort', name: string): string {
  return kind === 'sort' ? '/*sort :' + name + ' …*/' : '/*' + kind + ' :' + name + '*/'
}

// What an /*if :p*/ part does with p: a filter leaves rows out (p is never null); a column part sets a column (p is null when the column allows it).
export type Gate = 'filter' | 'column'

export function gateOf(context: PartContext): Gate {
  switch (context) {
    case 'set': case 'insertColumns': case 'insertRow': return 'column'
    case 'where': case 'having': case 'select': case 'order': case 'other': return 'filter'
  }
}

export interface IfPart {
  readonly name: string
  readonly at: Place // the opening mark
  readonly context: PartContext
  readonly open: number // the indexes of the two marks in the statement's tokens
  readonly close: number
  readonly code: readonly Token[] // the SQL between them, comments left out
}

// /*on :f*/ … /*end*/ and /*off :f*/ … /*end*/: the text is in the form when the flag is true (on) or false (off).
export interface FlagPart {
  readonly name: string
  readonly polarity: 'on' | 'off'
  readonly at: Place
  readonly open: number
  readonly close: number
}

// A flag is named by its marks. `at` is its first mark.
export interface FlagOut {
  readonly name: string
  readonly at: Place
}

// /*sort :p a = x | b = y*/ x /*end*/: p is one of the names, and undefined is the first.
export interface SortOut {
  readonly name: string
  readonly at: Place
  readonly choices: readonly string[]
}

export const MAX_FLAGS = 3 // 8 forms: the pull prepares each of them

// The finding about a statement with more flags than it may have, at its first flag over the limit.
export function flagLimitFinding(flags: readonly FlagOut[]): Finding | undefined {
  const extra = flags[MAX_FLAGS]
  return extra === undefined ? undefined : { at: extra.at, message: partMessage({ kind: 'tooManyFlags', name: extra.name, max: MAX_FLAGS }) }
}

export interface PartsRead {
  readonly ifs: readonly IfPart[]
  readonly flagParts: readonly FlagPart[]
  readonly flags: readonly FlagOut[] // each flag once, in the order of its first mark
  readonly sorts: readonly SortOut[]
  readonly findings: readonly Finding[]
}

function placeOf(t: Token): Place {
  return { start: t.start, length: t.text.length }
}

function codeBefore(tokens: readonly Token[], index: number): Token | undefined {
  for (let i = index - 1; i >= 0; i--) {
    const t = tokens[i]
    if (t !== undefined && !isComment(t)) return t
  }
  return undefined
}

function codeAfter(tokens: readonly Token[], index: number): Token | undefined {
  for (let i = index + 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (t !== undefined && !isComment(t)) return t
  }
  return undefined
}

function isOneOf(t: Token | undefined, words: readonly string[]): boolean {
  return t !== undefined && words.some((w) => isKeyword(t, w))
}

// The words that start a clause: one at bracket depth 0 inside a part means the part runs into the next clause.
const CLAUSE_WORDS = ['order', 'group', 'limit', 'offset', 'fetch', 'having', 'union', 'intersect', 'except', 'returning', 'for']

// What one walk over the code of a part shows at bracket depth 0: the commas (as indexes), an OR, a clause word, and
// whether the brackets close inside the part (depth never below 0, and 0 at its end).
interface Outline {
  readonly commas: readonly number[]
  readonly or: boolean
  readonly clause: boolean
  readonly whole: boolean
}

function outlineOf(code: readonly Token[]): Outline {
  const commas: number[] = []
  let or = false
  let clause = false
  let depth = 0
  let whole = true
  for (let i = 0; i < code.length; i++) {
    const t = code[i]
    if (t === undefined) continue
    const named = code[i + 2]
    if (t.kind === 'open') {
      depth++
    } else if (t.kind === 'close') {
      depth--
      if (depth < 0) whole = false
    } else if (depth === 0) {
      if (t.kind === 'punct' && t.text === ',') commas.push(i)
      else if (isKeyword(t, 'or')) or = true
      else if (isOneOf(t, CLAUSE_WORDS) || (isKeyword(t, 'window') && named !== undefined && isKeyword(named, 'as'))) clause = true
    }
  }
  return { commas, or, clause, whole: whole && depth === 0 }
}

// Does an OR stand before the index at its bracket depth, back to the WHERE or HAVING word or the open bracket? The part's AND
// would bind to the last term of that OR only.
function orBefore(tokens: readonly Token[], index: number): boolean {
  let depth = 0
  for (let i = index - 1; i >= 0; i--) {
    const t = tokens[i]
    if (t === undefined) continue
    if (t.kind === 'close') {
      depth++
    } else if (t.kind === 'open') {
      if (depth === 0) return false
      depth--
    } else if (depth === 0 && isOneOf(t, ['where', 'having'])) {
      return false
    } else if (depth === 0 && isKeyword(t, 'or')) {
      return true
    }
  }
  return false
}

// The index of the open bracket around tokens[index], or -1 when there is none.
function openAround(tokens: readonly Token[], index: number): number {
  let depth = 0
  for (let i = index - 1; i >= 0; i--) {
    const t = tokens[i]
    if (t === undefined) continue
    if (t.kind === 'close') depth++
    else if (t.kind === 'open') {
      if (depth === 0) return i
      depth--
    }
  }
  return -1
}

// The index of the close bracket of the open bracket at `open`.
function closeOfOpen(tokens: readonly Token[], open: number): number {
  let depth = 0
  for (let i = open; i < tokens.length; i++) {
    const t = tokens[i]
    if (t?.kind === 'open') depth++
    else if (t?.kind === 'close' && --depth === 0) return i
  }
  return tokens.length
}

// The tokens [from, to) of the SET list that the token at `index` stands in, or undefined.
function setList(tokens: readonly Token[], index: number): { readonly from: number; readonly to: number } | undefined {
  let depth = 0
  let from = -1
  for (let i = index - 1; i >= 0 && from < 0; i--) {
    const t = tokens[i]
    if (t === undefined) continue
    if (t.kind === 'close') depth++
    else if (t.kind === 'open') {
      if (depth === 0) return undefined
      depth--
    } else if (depth === 0 && isKeyword(t, 'set') && tokens[i - 1]?.text !== '.') from = i + 1
  }
  if (from < 0) return undefined
  let to = from
  depth = 0
  for (; to < tokens.length; to++) {
    const t = tokens[to]
    if (t === undefined) continue
    if (t.kind === 'open') depth++
    else if (t.kind === 'close') {
      if (depth === 0) break
      depth--
    } else if (depth === 0 && (isOneOf(t, ['from', 'where', 'returning']) || t.text === ';')) break
  }
  return { from, to }
}

// Is there a token in tokens[from, to) that is code, is not a comma, and that no part holds? It is a fixed item of the list.
function hasFixedToken(tokens: readonly Token[], from: number, to: number, spans: readonly (readonly [number, number])[]): boolean {
  for (let i = from; i < to; i++) {
    const t = tokens[i]
    if (t === undefined || isComment(t) || t.text === ',' || spans.some(([a, b]) => i >= a && i <= b)) continue
    return true
  }
  return false
}

// Does the SET list around the part keep an item that is always on, on the side of the part's comma: before the part for a
// comma at its start, after it for a comma at its end? Else some form has a comma with no item beside it.
function hasFixedItem(tokens: readonly Token[], p: IfPart, side: 'before' | 'after', spans: readonly (readonly [number, number])[]): boolean {
  const list = setList(tokens, p.open)
  if (list === undefined) return false
  return side === 'before' ? hasFixedToken(tokens, list.from, p.open, spans) : hasFixedToken(tokens, p.close + 1, list.to, spans)
}

// Why the part of /*if :p*/ is not what its place wants: one whole AND term of a WHERE or HAVING clause, one SET item with
// its comma, or one item of an INSERT list with its comma in front. Undefined when it is.
function formProblem(tokens: readonly Token[], p: IfPart, spans: readonly (readonly [number, number])[]): PartProblem | undefined {
  const mark = markText('if', p.name)
  const first = p.code[0]
  const last = p.code[p.code.length - 1]
  if (isOneOf(first, ['where', 'having'])) return { kind: 'firstTerm', mark }
  const o = outlineOf(p.code)
  const commas = o.commas
  switch (p.context) {
    case 'where': case 'having':
      if (!o.whole || o.clause) return { kind: 'notWhole', mark }
      break
    case 'select': return { kind: 'select', mark }
    case 'order': case 'other': return { kind: 'elsewhere', mark }
    case 'set': {
      const [comma] = commas
      if (!o.whole) return { kind: 'notWhole', mark }
      if (commas.length !== 1 || (comma !== 0 && comma !== p.code.length - 1) || p.code.length < 2) return { kind: 'setItem', mark }
      return hasFixedItem(tokens, p, comma === 0 ? 'before' : 'after', spans) ? undefined : { kind: 'setAlone', mark }
    }
    case 'insertColumns': case 'insertRow': {
      if (!o.whole) return { kind: 'notWhole', mark }
      if (commas.length !== 1 || commas[0] !== 0 || p.code.length < 2) return { kind: 'insertItem', mark }
      const open = openAround(tokens, p.open)
      if (!hasFixedToken(tokens, open + 1, p.open, spans)) return { kind: 'insertFirst', mark }
      if (p.context === 'insertColumns') return undefined
      const before = codeBefore(tokens, open)
      return before !== undefined && isKeyword(before, 'values') && codeAfter(tokens, closeOfOpen(tokens, open))?.text !== ',' ? undefined : { kind: 'insertRows', mark }
    }
  }
  if (isOneOf(codeBefore(tokens, p.open), ['where', 'having'])) return { kind: 'firstTerm', mark }
  if (p.code.length > 0 && isOneOf(last, ['and'])) return { kind: 'trailingAnd', mark }
  if (!isOneOf(first, ['and'])) return isOneOf(first, ['or']) ? { kind: 'orPart', mark } : { kind: 'notTerm', mark }
  if (o.or || isOneOf(codeAfter(tokens, p.close), ['or'])) return { kind: 'orPart', mark }
  if (orBefore(tokens, p.open)) return { kind: 'orBefore', mark }
  return undefined
}

// A sort part: its choices must read, have their own names, stand in an ORDER BY, and the text between the marks must be the first one.
function sortOf(dialect: Dialect, name: string, text: string, at: Place, context: PartContext, code: readonly Token[]): { readonly out: SortOut | undefined; readonly findings: readonly Finding[] } {
  const mark = markText('sort', name)
  const choices = readChoices(dialect, text)
  const first = choices?.[0]
  if (choices === undefined || first === undefined) return { out: undefined, findings: [{ at, message: partMessage({ kind: 'sortForm', mark }) }] }
  const problems: PartProblem[] = []
  const twice = choices.find((c, i) => choices.findIndex((x) => x.name === c.name) !== i)
  if (twice !== undefined) problems.push({ kind: 'sortDuplicate', mark, choice: twice.name })
  if (context !== 'order') problems.push({ kind: 'sortPlace', mark })
  if (code.length !== first.sql.length || code.some((t, i) => t.text !== first.sql[i])) problems.push({ kind: 'sortDrift', mark, first: first.text })
  return { out: { name, at, choices: choices.map((c) => c.name) }, findings: problems.map((p) => ({ at, message: partMessage(p) })) }
}

// Is the statement a MERGE? Its first words are MERGE INTO, after any WITH list.
function isMerge(tokens: readonly Token[]): boolean {
  return tokens.some((t, i) => t.kind === 'word' && isKeyword(t, 'merge') && codeBefore(tokens, i)?.text !== '.' && isOneOf(codeAfter(tokens, i), ['into']))
}

// The marks of a statement's tokens (comments and marks included): its parts and the findings about them.
export function readParts(dialect: Dialect, tokens: readonly Token[]): PartsRead {
  const findings: Finding[] = []
  const where = contexts(tokens)
  const ifs: IfPart[] = []
  const flagParts: FlagPart[] = []
  const sortMarks: SortOut[] = [] // every sort mark; a name that is marked twice is one parameter
  const report = (t: Token, problem: PartProblem): void => {
    findings.push({ at: placeOf(t), message: partMessage(problem) })
  }
  // The part that is open: its mark, and how many marks opened inside it (they are reported, and their /*end*/ is not a stray one).
  let open: { readonly mark: Opener; readonly index: number } | undefined
  let inside = 0
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === undefined || t.kind !== 'mark') continue
    const mark = markOf(t.text)
    if (mark.kind === 'end') {
      if (inside > 0) {
        inside--
      } else if (open === undefined) {
        report(t, { kind: 'strayEnd' })
      } else {
        const from = open.index
        const opener = tokens[from]
        const kind = open.mark
        open = undefined
        if (opener === undefined || kind.kind === 'bad') continue // a malformed mark is already reported
        const at = placeOf(opener)
        const code = tokens.slice(from + 1, i).filter((x) => !isComment(x))
        if (kind.kind === 'sort') {
          const sort = sortOf(dialect, kind.name, kind.choices, at, where.get(from) ?? 'other', code)
          findings.push(...sort.findings)
          if (sort.out !== undefined) sortMarks.push(sort.out)
        } else if (kind.kind === 'if') {
          ifs.push({ name: kind.name, at, context: where.get(from) ?? 'other', open: from, close: i, code })
        } else {
          flagParts.push({ name: kind.name, polarity: kind.kind, at, open: from, close: i })
        }
      }
      continue
    }
    if (mark.kind === 'bad') report(t, { kind: 'malformed' })
    if (open !== undefined) {
      inside++
      report(t, { kind: 'nested' })
    } else {
      open = { mark, index: i }
    }
  }
  const left = open === undefined ? undefined : tokens[open.index]
  if (open !== undefined && left !== undefined && open.mark.kind !== 'bad') report(left, { kind: 'unclosed', mark: markText(open.mark.kind, open.mark.name) })
  const spans = [...ifs, ...flagParts].map((p): readonly [number, number] => [p.open, p.close])
  const merge = isMerge(tokens)
  const placed: IfPart[] = [] // the parts that stand where they may
  for (const p of ifs) {
    const mark = markText('if', p.name)
    const problem = merge ? undefined : formProblem(tokens, p, spans) // a MERGE refuses every part below, whatever its place
    if (problem !== undefined) {
      findings.push({ at: p.at, message: partMessage(problem) })
      continue
    }
    placed.push(p)
    // A column part holds no parameter: its value part has it.
    if (p.context === 'insertColumns') continue
    const names = new Set(p.code.filter((x) => x.kind === 'param').map((x) => x.text))
    if (!names.has(':' + p.name)) findings.push({ at: p.at, message: partMessage({ kind: 'noUse', mark }) })
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (t !== undefined && t.kind === 'param' && (i < p.open || i > p.close) && names.has(t.text)) report(t, { kind: 'outside', param: t.text, mark })
    }
  }
  // A column part and its value part have the same name at the same place in their lists.
  const columns = placed.filter((p) => p.context === 'insertColumns')
  const values = placed.filter((p) => p.context === 'insertRow')
  const unpaired = (mine: readonly IfPart[], other: readonly IfPart[]): readonly IfPart[] => mine.filter((p, k) => other[k]?.name !== p.name)
  for (const p of [...unpaired(columns, values), ...unpaired(values, columns)]) {
    findings.push({ at: p.at, message: partMessage({ kind: 'insertPair', mark: markText('if', p.name) }) })
  }
  const flags: FlagOut[] = []
  for (const f of flagParts) if (!flags.some((x) => x.name === f.name)) flags.push({ name: f.name, at: f.at })
  const tooMany = flagLimitFinding(flags)
  if (tooMany !== undefined) findings.push(tooMany)
  const sorts: SortOut[] = []
  for (const m of sortMarks) {
    const first = sorts.find((x) => x.name === m.name)
    if (first === undefined) sorts.push(m)
    else if (first.choices.join('|') !== m.choices.join('|')) findings.push({ at: m.at, message: partMessage({ kind: 'sortChoices', name: m.name }) })
  }
  // A flag or a sort has no value: its name stands in its marks only.
  const valueless = [
    ...flags.map((f) => ({ name: f.name, marks: '/*on :' + f.name + '*/ or /*off :' + f.name + '*/' })),
    ...sorts.map((s) => ({ name: s.name, marks: markText('sort', s.name) })),
  ]
  for (const v of valueless) {
    for (const t of tokens) {
      if (t.kind === 'param' && t.text === ':' + v.name) report(t, { kind: 'markValue', name: v.name, marks: v.marks })
    }
  }
  for (const p of ifs) if (valueless.some((v) => v.name === p.name)) findings.push({ at: p.at, message: partMessage({ kind: 'twoRoles', name: p.name }) })
  for (const s of sorts) if (flags.some((f) => f.name === s.name)) findings.push({ at: s.at, message: partMessage({ kind: 'twoRoles', name: s.name }) })
  // A MERGE takes no part yet: each one is refused where it opens (the rest of the statement is typed as it is written).
  if (merge) {
    const opened: readonly (readonly [Place, string])[] = [
      ...ifs.map((p): readonly [Place, string] => [p.at, markText('if', p.name)]),
      ...flagParts.map((p): readonly [Place, string] => [p.at, markText(p.polarity, p.name)]),
      ...sortMarks.map((m): readonly [Place, string] => [m.at, markText('sort', m.name)]),
    ]
    for (const [at, mark] of opened) findings.push({ at, message: partMessage({ kind: 'merge', mark }) })
  }
  return { ifs, flagParts, flags, sorts, findings }
}
