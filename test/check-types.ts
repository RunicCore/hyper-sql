// Type-level rows of src/check.ts: `tsc -p tsconfig.json` is the run. A line marked @ts-expect-error must be an error, and
// every other line must compile, so the build fails when Fits stops accepting an annotation or Problem stops refusing a message.
import type { Fits, Guards, Problem, Proves, Takes } from '../src/check.ts'

type UserId = number & { readonly brand: 'UserId' }

export type Accepted = [Fits<string, string | null>, Fits<UserId, number>, Fits<'a' | 'b', string>]
// @ts-expect-error a Problem is an error that shows its text
export type Refused = Problem<'column x: add an annotation'>
// @ts-expect-error a number does not fit a string column
export type WrongBase = Fits<number, string>

const isNumber = (v: unknown): v is number => typeof v === 'number'
export type Guarded = Guards<typeof isNumber, number>
// @ts-expect-error a function that proves another type is no guard of this one
export type WrongGuard = Guards<typeof isNumber, string>
// @ts-expect-error a function that only answers a boolean proves nothing
export type NoGuard = Guards<(v: unknown) => boolean, number>

// A cast to the Row member is allowed over the read's own type when the two are the same type or the member is a brand over it.
export type Kept = [Problem<Proves<UserId, number, 'm'>>, Problem<Proves<NonNullable<UserId | null>, number, 'm'>>, Problem<Proves<string | null | undefined, string, 'm'>>]
// @ts-expect-error a boolean over an INTEGER read hides a conversion
export type Hides = Problem<Proves<boolean, number, 'm'>>
// @ts-expect-error a union of labels is narrower than the text that a plain read gives
export type Narrower = Problem<Proves<'a' | 'b', string, 'm'>>
// @ts-expect-error a template literal over TEXT is narrower than the text that a plain read gives
export type Template = Problem<Proves<`${string}@x`, string, 'm'>>
// @ts-expect-error a type wider than the read proves is no proof either
export type Wider = Problem<Proves<string | number, string, 'm'>>
export type Json = { readonly kind: string }
export type Exact = Problem<Proves<Json | null, Json, 'm'>>
// @ts-expect-error an object under an object type is no brand: only the same type is proven
export type NarrowerObject = Problem<Proves<{ readonly kind: 'a' }, Json, 'm'>>
// @ts-expect-error any proves nothing
export type AnyRead = Problem<Proves<any, number, 'm'>>
// @ts-expect-error never proves nothing
export type NeverRead = Problem<Proves<never, number, 'm'>>

// A plain bind passes a type on as it is: a narrower type or a brand is safe, a conversion in an alias is not.
export type Sent = [Problem<Takes<UserId, number, 'm'>>, Problem<Takes<'a' | 'b', string, 'm'>>, Problem<Takes<number | null | undefined, number, 'm'>>]
// @ts-expect-error an alias of boolean over an INTEGER column is passed on with nothing to convert it
export type NotSent = Problem<Takes<boolean, number, 'm'>>
// @ts-expect-error a label union is no number
export type LabelsOnNumber = Problem<Takes<'a' | 'b', number, 'm'>>
// @ts-expect-error a string is no number
export type StringOnNumber = Problem<Takes<string, number, 'm'>>
// @ts-expect-error any proves nothing
export type AnySent = Problem<Takes<any, number, 'm'>>
// @ts-expect-error never proves nothing
export type NeverSent = Problem<Takes<never, number, 'm'>>
