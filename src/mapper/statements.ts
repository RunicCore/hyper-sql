// A query file as statements. A file with no @name is one statement; with @name, each `-- @name x` starts a statement
// and the annotations after it belong to it. Every annotation is read here and checked for form: what it does is wrong or it is
// a finding at the annotation ("An annotation that does nothing is an error, never ignored", R-8). Pure.
import { assertNever } from '../never.ts'
import type { Token } from './lexer.ts'
import { annotationFinding, readAnnotation, tagOf } from './annotations.ts'
import type { DeclareAnnotation, ImportAnnotation, NameAnnotation, AnnotationRead, ResultAnnotation, WriteAnnotation } from './annotations.ts'
import type { Finding } from './place.ts'

export interface Statement {
  // The @name annotation, or undefined for the one statement of a file that has none (the file names it).
  readonly name: NameAnnotation | undefined
  readonly result: ResultAnnotation | undefined
  readonly write: WriteAnnotation | undefined
  readonly params: readonly DeclareAnnotation[]
  readonly cols: readonly DeclareAnnotation[]
  // Every token of the statement, comments and marks included (the hash and the shape walk each take what they need).
  readonly tokens: readonly Token[]
}

export interface QueryFile {
  // @import is an annotation of the module: it may stand anywhere, since the virtual module imports at its top.
  readonly imports: readonly ImportAnnotation[]
  readonly statements: readonly Statement[]
  readonly findings: readonly Finding[]
}

interface Draft {
  readonly name: NameAnnotation | undefined
  result: ResultAnnotation | undefined
  write: WriteAnnotation | undefined
  readonly params: DeclareAnnotation[]
  readonly cols: DeclareAnnotation[]
  readonly tokens: Token[]
}

function draftOf(name: NameAnnotation | undefined): Draft {
  return { name, result: undefined, write: undefined, params: [], cols: [], tokens: [] }
}

export function readQueryFile(tokens: readonly Token[]): QueryFile {
  const reads = tokens.map((token): { readonly token: Token; readonly read: AnnotationRead } => ({ token, read: readAnnotation(token) }))
  const named = reads.some((r) => r.read.kind === 'annotation' && r.read.annotation.kind === 'name')
  const findings: Finding[] = []
  const imports: ImportAnnotation[] = []
  const drafts: Draft[] = []
  const names = new Set<string>()
  let current: Draft | undefined
  if (!named) {
    current = draftOf(undefined)
    drafts.push(current)
  }
  let sqlBeforeName = false
  for (const { token, read } of reads) {
    if (read.kind === 'bad') findings.push(read.finding)
    if (read.kind === 'annotation') {
      const n = read.annotation
      switch (n.kind) {
        case 'name':
          if (names.has(n.name)) findings.push(annotationFinding(n.at, { kind: 'secondName', name: n.name }))
          names.add(n.name)
          current = draftOf(n)
          drafts.push(current)
          break
        case 'import':
          imports.push(n)
          break
        case 'result':
          if (current === undefined) findings.push(annotationFinding(n.at, { kind: 'beforeName' }))
          else if (current.result !== undefined) findings.push(annotationFinding(n.at, { kind: 'secondResult' }))
          else current.result = n
          break
        case 'write':
          if (current === undefined) findings.push(annotationFinding(n.at, { kind: 'beforeName' }))
          else if (current.write !== undefined) findings.push(annotationFinding(n.at, { kind: 'secondWrite' }))
          else current.write = n
          break
        case 'declare': {
          const own = current === undefined ? undefined : n.target === 'col' ? current.cols : current.params
          if (own === undefined) findings.push(annotationFinding(n.at, { kind: 'beforeName' }))
          else if (own.some((d) => d.name === n.name)) findings.push(annotationFinding(n.at, { kind: 'secondDeclare', target: n.target, name: n.name }))
          else own.push(n)
          break
        }
        case 'type':
          findings.push(annotationFinding(n.at, { kind: 'unknownTag', tag: tagOf(n) })) // @type is an annotation of schema.sql
          break
        default: return assertNever(n)
      }
    }
    if (current !== undefined) current.tokens.push(token)
    else if (!sqlBeforeName && token.kind !== 'lineComment' && token.kind !== 'blockComment') { // a mark is SQL
      sqlBeforeName = true
      findings.push(annotationFinding({ start: token.start, length: token.text.length }, { kind: 'sqlBeforeName' }))
    }
  }
  return { imports, statements: drafts, findings }
}
