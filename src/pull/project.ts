// The options of a project for the pull: the entry of `contentMappers` in its tsconfig that names this package (spec
// #mapper, "Project tsconfig"), read through the same parseOptions as the mapper, so the pull and the build see one set of
// options. A tsconfig is JSON with comments and trailing commas; stripJsonc makes it plain JSON. Pure.
import { asArray, asObject, asString, field } from '../json.ts'
import type { Covers } from './files.ts'
import { COVERS_ALL } from './files.ts'
import { coded } from '../mapper/problems.ts'
import { parseOptions } from '../mapper/protocol.ts'
import type { MapperOptions } from '../mapper/protocol.ts'

export const PACKAGE_NAME = '@exprtlabs/hyper-sql'

// The text with its // and /* */ comments and the commas before a } or ] taken out; strings are kept as they are.
export function stripJsonc(text: string): string {
  const out: string[] = []
  let comma = -1 // the index in `out` of a comma that only white space has followed
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i)
    const next = text.charAt(i + 1)
    if (c === '"') {
      let j = i + 1
      while (j < text.length && text.charAt(j) !== '"') j += text.charAt(j) === '\\' ? 2 : 1
      out.push(text.slice(i, j + 1))
      i = j
      comma = -1
    } else if (c === '/' && next === '/') {
      while (i < text.length && text.charAt(i) !== '\n') i++
      out.push('\n')
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 1
    } else {
      if ((c === '}' || c === ']') && comma >= 0) out[comma] = ''
      if (c === ',') comma = out.length
      else if (!/\s/.test(c)) comma = -1
      out.push(c)
    }
  }
  return out.join('')
}

export type ProjectOptions =
  | { readonly kind: 'ok'; readonly options: MapperOptions; readonly covers: Covers }
  | { readonly kind: 'unmapped'; readonly lines: readonly string[] } // no contentMappers entry for this package (or no JSON to read one from): not a project of this package
  | { readonly kind: 'bad'; readonly lines: readonly string[] } // the entry is there and its options are wrong

// A list of file patterns from the tsconfig, `fallback` when it is left out, or undefined when it is not a list of strings.
function patterns(root: object, key: string, fallback: readonly string[]): readonly string[] | undefined {
  const v = field(root, key)
  if (v === undefined) return fallback
  const list = asArray(v)
  const strings = list?.map(asString)
  return strings === undefined || strings.some((x) => x === undefined) ? undefined : strings.map((x) => x ?? '')
}

// `text` is the tsconfig, `name` how a line calls it.
export function readProjectOptions(text: string, name: string): ProjectOptions {
  let root: unknown
  try {
    root = JSON.parse(stripJsonc(text))
  } catch (e) {
    return { kind: 'unmapped', lines: [name + ' is not JSON: ' + (e instanceof Error ? e.message : String(e))] }
  }
  const mappers = asArray(field(asObject(root) ?? {}, 'contentMappers')) ?? []
  const entry = mappers.map(asObject).find((m) => m !== undefined && asString(field(m, 'package')) === PACKAGE_NAME)
  if (entry === undefined) return { kind: 'unmapped', lines: [name + ' has no contentMappers entry for "' + PACKAGE_NAME + '"'] }
  const parsed = parseOptions(field(entry, 'options'))
  const top = asObject(root) ?? {}
  const include = patterns(top, 'include', COVERS_ALL.include)
  const exclude = patterns(top, 'exclude', COVERS_ALL.exclude)
  if (include === undefined || exclude === undefined) return { kind: 'bad', lines: [name + ': include and exclude must be lists of file patterns, for example ["src"]'] }
  if (parsed.kind === 'ok') return { kind: 'ok', options: parsed.options, covers: { include, exclude } }
  return { kind: 'bad', lines: parsed.problems.map((p) => [name, ...(p.path.length === 0 ? [] : [p.path.join('.')]), coded(p.code, p.messageText)].join(': ')) }
}
