// The annotations: `-- @tag text` line comments. An annotation is read from one comment into a typed value that keeps the places of
// its parts, or it is a finding at the comment: an unknown tag, or a text that is not written as the usage line says.
// Which annotations a file may hold, and what each one means there, is decided by the reader of the file (statements.ts, schema.ts).
import { assertNever } from '../never.ts'
import type { Token } from './lexer.ts'
import type { Finding, Place } from './place.ts'
import { annotationMessage } from './problems.ts'
import type { AnnotationProblem } from './problems.ts'

export interface NameAnnotation { readonly kind: 'name'; readonly at: Place; readonly name: string }
export interface ResultAnnotation { readonly kind: 'result'; readonly at: Place; readonly result: 'one' | 'many' | 'exec' }
export interface WriteAnnotation { readonly kind: 'write'; readonly at: Place }
// @param or @col: the TS text `type` is mapped verbatim, so tsc checks it at the annotation.
export interface DeclareAnnotation {
  readonly kind: 'declare'
  readonly at: Place
  readonly target: 'param' | 'col'
  readonly name: string
  readonly type: Place
}
export interface ImportAnnotation { readonly kind: 'import'; readonly at: Place; readonly text: Place }
// @type: `type` is the TS type text, mapped verbatim; with `from`, it is one name that the annotation imports from the module in `from` (quotes included).
// With `check`, the annotation is `T check f from path`: `f` is the function in that module that proves a JSON value is a `T` (the
// run time calls it on each read and bind, spec #runtime, Fits (5)); it is never set without `from`.
export interface TypeAnnotation { readonly kind: 'type'; readonly at: Place; readonly type: Place; readonly from: Place | undefined; readonly check: Place | undefined }
export type Annotation = NameAnnotation | ResultAnnotation | WriteAnnotation | DeclareAnnotation | ImportAnnotation | TypeAnnotation

export type AnnotationRead =
  | { readonly kind: 'plain' } // an ordinary comment
  | { readonly kind: 'annotation'; readonly annotation: Annotation }
  | { readonly kind: 'bad'; readonly finding: Finding }

const PLAIN: AnnotationRead = { kind: 'plain' }

// The one list of annotation tags, with how each is written: the usage line of a finding.
const USAGE = {
  name: '-- @name x',
  one: '-- @one',
  many: '-- @many',
  exec: '-- @exec',
  write: '-- @write',
  param: '-- @param name: T',
  col: '-- @col name: T',
  import: "-- @import { A } from './x.ts'",
  type: "-- @type UserId from '../src/ids.ts', or -- @type Settings check isSettings from './settings.ts'",
}

type AnnotationTag = keyof typeof USAGE

function isTag(s: string): s is AnnotationTag {
  return Object.hasOwn(USAGE, s)
}

// The tag as written, for a message about an annotation in a file that does not take it.
export function tagOf(n: Annotation): string {
  switch (n.kind) {
    case 'result': return n.result
    case 'declare': return n.target
    case 'name': case 'write': case 'import': case 'type': return n.kind
    default: return assertNever(n)
  }
}

export function annotationFinding(at: Place, problem: AnnotationProblem): Finding {
  return { at, message: annotationMessage(problem) }
}

export const NAME = /^[A-Za-z_$][\w$]*$/
const IMPORTED = /^([A-Za-z_$][\w$]*)[ \t]+from[ \t]+('[^']*'|"[^"]*")$/
const CHECKING = /^[A-Za-z_$][\w$]*[ \t]+check(?![\w$])/ // the start of the check form: the rest of the form is then required
const CHECKED = /^([A-Za-z_$][\w$]*)([ \t]+check[ \t]+)([A-Za-z_$][\w$]*)([ \t]+from[ \t]+)('[^']*'|"[^"]*")$/
const DECLARE = /^(\w+)[ \t]*:[ \t]*(\S.*)$/

export function readAnnotation(comment: Token): AnnotationRead {
  if (comment.kind !== 'lineComment') return PLAIN
  const head = /^--[ \t]*@(\w+)/.exec(comment.text)
  const written = head === null ? undefined : head[1]
  if (head === null || written === undefined) return PLAIN
  const at: Place = { start: comment.start, length: comment.text.length }
  const bad = (problem: AnnotationProblem): AnnotationRead => ({ kind: 'bad', finding: annotationFinding(at, problem) })
  if (!isTag(written)) return bad({ kind: 'unknownTag', tag: written })
  const tag = written
  const rest = comment.text.slice(head[0].length)
  const text = rest.trim()
  const textAt: Place = { start: comment.start + head[0].length + rest.length - rest.trimStart().length, length: text.length }
  const form = bad({ kind: 'form', usage: USAGE[tag] })
  switch (tag) {
    case 'name': return NAME.test(text) ? { kind: 'annotation', annotation: { kind: 'name', at, name: text } } : form
    case 'one': case 'many': case 'exec': return text === '' ? { kind: 'annotation', annotation: { kind: 'result', at, result: tag } } : form
    case 'write': return text === '' ? { kind: 'annotation', annotation: { kind: 'write', at } } : form
    case 'param': case 'col': {
      const m = DECLARE.exec(text)
      const name = m === null ? undefined : m[1]
      const type = m === null ? undefined : m[2]
      if (name === undefined || type === undefined) return form
      return { kind: 'annotation', annotation: { kind: 'declare', at, target: tag, name, type: { start: textAt.start + text.length - type.length, length: type.length } } }
    }
    case 'import': return text === '' ? form : { kind: 'annotation', annotation: { kind: 'import', at, text: textAt } }
    case 'type': {
      if (text === '') return form
      if (CHECKING.test(text)) {
        const c = CHECKED.exec(text)
        const [, type, toCheck, fn, toFrom, from] = c === null ? [] : c
        if (type === undefined || toCheck === undefined || fn === undefined || toFrom === undefined || from === undefined) return form
        const checkAt = type.length + toCheck.length
        const place = (offset: number, length: number): Place => ({ start: textAt.start + offset, length })
        return { kind: 'annotation', annotation: { kind: 'type', at, type: place(0, type.length), from: place(checkAt + fn.length + toFrom.length, from.length), check: place(checkAt, fn.length) } }
      }
      const m = IMPORTED.exec(text)
      const from = m === null ? undefined : m[2]
      if (m === null || m[1] === undefined || from === undefined) return { kind: 'annotation', annotation: { kind: 'type', at, type: textAt, from: undefined, check: undefined } }
      return { kind: 'annotation', annotation: { kind: 'type', at, type: { start: textAt.start, length: m[1].length }, from: { start: textAt.start + text.length - from.length, length: from.length }, check: undefined } }
    }
    default: return assertNever(tag)
  }
}
