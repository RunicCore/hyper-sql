// The shape of nested rows that the database builds as JSON: json_build_object and json_agg on Postgres,
// json_object and json_group_array on SQLite. items.ts reads the shape from the tokens of an item; one walk here writes both the TS
// type of the value and the test that a parsed JSON value has that type, so the two cannot differ. The test is the body of a
// check function, which the read of the column calls once (the check form of a `-- @type` annotation takes the same path). Pure.
import { assertNever } from '../never.ts'
import { sameBase } from './scope.ts'
import type { Base } from './scope.ts'
import { memberOf, propName, quote } from './tsquote.ts'

export interface JsonField {
  readonly key: string
  readonly value: JsonShape
}

// `nullable`: a scalar subquery that gives no row is NULL, so its object is.
export interface JsonObject {
  readonly kind: 'object'
  readonly fields: readonly JsonField[]
  readonly nullable: boolean
}

// `nullable`: json_agg over no rows is NULL (Postgres); json_group_array never is; a scalar subquery that gives no row is NULL.
export interface JsonArray {
  readonly kind: 'array'
  readonly item: JsonShape
  readonly nullable: boolean
}

// A value of an object or an array: a column or a literal (its base type from the scope; the emitter turns it into a leaf), a nested object or
// array, or any other value (`unknown`).
export type JsonShape =
  | JsonObject
  | JsonArray
  | { readonly kind: 'value'; readonly base: Base; readonly nullable: boolean }
  | { readonly kind: 'unknown' }

export type JsonNode = JsonObject | JsonArray

export const UNKNOWN_VALUE: JsonShape = { kind: 'unknown' }

// Whether the value of the item can be NULL.
export function jsonNullable(shape: JsonNode): boolean {
  return shape.nullable
}

// An if chain, not a switch with assertNever: a native build refuses a never that is returned as a boolean. The last case reads `a.fields`, so a new kind does not compile.
export function sameShape(a: JsonShape, b: JsonShape): boolean {
  if (a.kind === 'unknown') return b.kind === 'unknown'
  if (a.kind === 'value') return b.kind === 'value' && a.nullable === b.nullable && sameBase(a.base, b.base)
  if (a.kind === 'array') return b.kind === 'array' && a.nullable === b.nullable && sameShape(a.item, b.item)
  return b.kind === 'object' && a.nullable === b.nullable && a.fields.length === b.fields.length && a.fields.every((f, i) => f.key === b.fields[i]?.key && sameShape(f.value, b.fields[i]?.value ?? UNKNOWN_VALUE))
}

// What a database type holds inside JSON, which differs from its column type: int8 is a JSON number, a timestamp is text, a SQLite boolean is 0 or 1,
// and numeric is `unknown` (a JSON number is a double: the parse rounds a numeric silently). A number is `finite` (any JSON number) or `safe` (an integer up to 2^53).
export type JsonLeaf =
  | { readonly kind: 'number'; readonly range: 'finite' | 'safe' }
  | { readonly kind: 'string' }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'flag' }
  | { readonly kind: 'labels'; readonly labels: readonly (string | number)[] }
  | { readonly kind: 'unknown' }

// A part of the walk: the TS type of a value, the test that an expression `x` has it, and whether the type is a union (an array of it needs brackets).
interface Part {
  readonly type: string
  readonly union: boolean
  readonly test: (x: string) => string
}

function leafPart(leaf: JsonLeaf): Part {
  switch (leaf.kind) {
    case 'number': {
      const range = leaf.range
      return { type: 'number', union: false, test: (x) => (range === 'finite' ? 'typeof ' + x + " === 'number'" : 'Number.isSafeInteger(' + x + ')') }
    }
    case 'string': return { type: 'string', union: false, test: (x) => 'typeof ' + x + " === 'string'" }
    case 'boolean': return { type: 'boolean', union: false, test: (x) => 'typeof ' + x + " === 'boolean'" }
    case 'flag': return { type: '0 | 1', union: true, test: (x) => '(' + x + ' === 0 || ' + x + ' === 1)' }
    case 'labels': {
      const words = leaf.labels.map((l) => (typeof l === 'string' ? quote(l) : String(l)))
      return { type: words.length === 0 ? 'never' : words.join(' | '), union: words.length > 1, test: (x) => (words.length === 0 ? 'false' : '(' + words.map((w) => x + ' === ' + w).join(' || ') + ')') }
    }
    case 'unknown': return { type: 'unknown', union: false, test: () => 'true' }
    default: return assertNever(leaf)
  }
}

function orNull(p: Part): Part {
  return { type: p.type + ' | null', union: true, test: (x) => '(' + x + ' === null || ' + p.test(x) + ')' }
}

// The part of a shape, without the NULL of its own.
function inner(shape: JsonShape, leafOf: (base: Base) => JsonLeaf): Part {
  switch (shape.kind) {
    case 'unknown': return leafPart({ kind: 'unknown' })
    case 'value': return leafPart(leafOf(shape.base))
    case 'array': {
      const item = part(shape.item, leafOf)
      return {
        type: (item.union ? '(' + item.type + ')' : item.type) + '[]',
        union: false,
        test: (x) => 'Array.isArray(' + x + ') && ' + x + '.every((e) => ' + item.test('e') + ')', // an inner `e` hides the outer one, which no test inside it reads
      }
    }
    case 'object': {
      const fields = shape.fields.map((f) => ({ key: f.key, part: part(f.value, leafOf) }))
      return {
        type: '{ ' + fields.map((f) => propName(f.key) + ': ' + f.part.type).join('; ') + ' }',
        union: false,
        test: (x) => 'typeof ' + x + " === 'object' && " + x + ' !== null && ' + fields.map((f) => quote(f.key) + ' in ' + x + ' && ' + f.part.test(memberOf(x, f.key))).join(' && '),
      }
    }
    default: return assertNever(shape)
  }
}

function part(shape: JsonShape, leafOf: (base: Base) => JsonLeaf): Part {
  const p = inner(shape, leafOf)
  return shape.kind !== 'unknown' && shape.nullable ? orNull(p) : p
}

// The TS type of the value of a column (without `| null`) and the body of its check function, which tests the parsed value `v`.
export function jsonText(shape: JsonNode, leafOf: (base: Base) => JsonLeaf): { readonly type: string; readonly test: string } {
  const p = inner(shape, leafOf)
  return { type: p.type, test: p.test('v') }
}
