// An array column reads as an array of its element or NULL, with each element read as the element type is read outside an array: `stops` (text[]) is `(string | null)[]` and
// `legs` (int4[]) is `(number | null)[]`. A NULL element is null, and the text "NULL" is the text. `-- @col stops: string[]` claims that no element is NULL, and the read proves
// the claim on every row: a NULL element throws. (To pass an array in, see array-params; a list of a column's values is `col = ANY(:list)`: see any-list. A json or jsonb array has no read: see examples/errors.)
import type { PgDb } from '@exprtlabs/hyper-sql'
import { legsOf } from './src/legs-of.sql'
import { addFlights } from './src/seed.sql'
import { stopsNamed } from './src/stops-named.sql'
import { stopsOf } from './src/stops-of.sql'

async function attempt(f: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await f())
  } catch (e) {
    return e instanceof Error ? e.message : 'thrown'
  }
}

export async function program(db: PgDb): Promise<string[]> {
  await addFlights(db, {})
  return [
    await attempt(() => stopsOf(db, { number: 'KX101' })),
    await attempt(() => stopsOf(db, { number: 'KX230' })),
    await attempt(() => stopsOf(db, { number: 'KX305' })),
    await attempt(() => stopsOf(db, { number: 'KX410' })),
    await attempt(() => legsOf(db, { number: 'KX305' })),
    await attempt(() => stopsNamed(db, { number: 'KX410' })),
    await attempt(() => stopsNamed(db, { number: 'KX305' })),
  ]
}
