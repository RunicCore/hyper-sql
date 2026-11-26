// A jsonb column with `-- @type Manifest check isManifest from './src/manifest.ts'` in schema.sql is a Manifest: tsc checks that the function is a type guard for it.
// A read parses the text and runs the check, a bind runs the check and writes JSON text, and a value that fails either one throws.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { addFlight } from './src/add-flight.sql'
import { manifestOf } from './src/manifest-of.sql'
import { addBrokenFlights } from './src/seed.sql'

async function attempt(f: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await f())
  } catch (e) {
    return e instanceof Error ? e.message : 'thrown'
  }
}

export async function program(db: PgDb): Promise<string[]> {
  const out = [await attempt(() => addFlight(db, { number: 'KX101', manifest: { crew: 6, cargo: ['post', 'fish'] } }))]
  await addBrokenFlights(db, {})
  out.push('KX101: ' + await attempt(() => manifestOf(db, { number: 'KX101' })))
  out.push('KX230: ' + await attempt(() => manifestOf(db, { number: 'KX230' })))
  out.push('KX305: ' + await attempt(() => manifestOf(db, { number: 'KX305' })))
  return out
}
