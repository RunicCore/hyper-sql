// The types that a generated module imports from '@exprtlabs/hyper-sql/check' (spec #files). Type-only: this file has no
// run-time code, so it adds nothing to a build.

// A finding of the mapper. The constraint is `never`, so any message fails it: tsc prints "Type '"message"' does not
// satisfy the constraint 'never'" at the text, and the message names the fix.
export type Problem<_Message extends never> = never

// `any` and `never` are assignable to every type, so an annotation of either proves nothing.
type Usable<Declared> = 0 extends 1 & Declared ? false : [Declared] extends [never] ? false : true

// A generated read that is cast to its Row member: the member's type `Declared` (minus `null` and `undefined`) is allowed over `Own`,
// the type that the read proves, only when the two are assignable both ways (the same type) or, for a primitive `Own` (number, string, bigint),
// `Declared` is a brand over it (it extends `Own` and `object`: an intersection with a brand member). An object `Own` (a JSON type, Date,
// Uint8Array) takes the same type only, as no type tells an object under it from a brand. Any other `Declared` is wider or narrower than what
// the read proves, or hides a conversion (an alias of boolean over an INTEGER, a template literal over TEXT): `Problem<Proves<..>>` is then
// an error that prints `Message` at the annotation.
export type Proves<Declared, Own, Message extends string> = Usable<NonNullable<Declared>> extends false
  ? Message
  : [NonNullable<Declared>] extends [Own]
    ? [Own] extends [NonNullable<Declared>]
      ? never
      : [Own] extends [number | string | bigint] ? ([NonNullable<Declared>] extends [object] ? never : Message) : Message
    : Message

// A bound parameter that no conversion changes: the value goes into the database as it is, so `Declared` (minus `null` and `undefined`)
// must extend `Own`, the type that the column takes. A narrower type (a union of labels, a brand) is safe on the way in; an alias of
// boolean or Date is not, because nothing converts it.
export type Takes<Declared, Own, Message extends string> = Usable<NonNullable<Declared>> extends false
  ? Message
  : [NonNullable<Declared>] extends [Own] ? never : Message

// The type that a check function proves (`f` of `-- @type T check f from path`).
export type Checked<Check> = Check extends (value: unknown) => value is infer T ? T : never

// An annotation's type over the type that the database solved. `Declared` must be assignable to `Solved`: the same type, one
// with `null` dropped, a union of labels, a brand over the base. The emitter adds to `Solved` the conversions that a
// annotation may declare (int8 as number, timestamp as Date, INTEGER as boolean); anything else is a tsc error at the annotation's type text.
export type Fits<Declared extends Solved, Solved> = Declared

// A schema annotation `-- @type T check f from path`: `f` must be a function that proves a value is a `T`. tsc prints the error at `f`.
export type Guards<Check extends (value: unknown) => value is Declared, Declared> = Check

// The database handle that a generated query function takes: what `sqlite(db)` gives (src/runtime/sqlite.ts) or `postgres(client)` (src/runtime/postgres.ts), and the type of a bound value.
export type { PgDb, QueryOptions, SqlDb, SqlValue } from './runtime/types.ts'
