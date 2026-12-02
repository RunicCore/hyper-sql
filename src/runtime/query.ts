// The statement of a generated query function (spec #runtime): its name for a message and its SQL text. Made once at the
// start of the module, so a function sends the same text, and the adapter keeps one prepared statement for it.
import type { Query } from './types.ts'

export function defineQuery(name: string, text: string, writes = false, readBigInts?: boolean): Query {
  return readBigInts === undefined ? { name, text, writes } : { name, text, writes, readBigInts }
}
