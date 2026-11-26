// The project option "types": { "timestamp": "Date" } (in tsconfig.json) makes timestamp and timestamptz columns Date, in a read and in a parameter; without it they
// are the server's text. A Date is read as UTC and written as UTC, so the session's time zone changes nothing (a timestamp has no zone: its text is taken as UTC).
// `boarded` allows NULL, so it is Date | null. A Date holds milliseconds, so the read keeps three digits of a fraction. The server also has timestamps that no Date
// is (`infinity`): that read throws, and the result of the query is lost with it.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { addDeparture } from './src/add-departure.sql'
import { departuresAfter } from './src/departures-after.sql'
import { addInfiniteDeparture, setTimeZone } from './src/seed.sql'

async function attempt(f: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await f())
  } catch (e) {
    return e instanceof Error ? e.message : 'thrown'
  }
}

export async function program(db: PgDb): Promise<string[]> {
  await setTimeZone(db, { zone: 'America/Los_Angeles' })
  await addDeparture(db, { flight: 'KX101', departs: new Date('2026-03-14T18:30:00.123Z'), boarded: null })
  await addDeparture(db, { flight: 'KX230', departs: new Date('2026-03-15T07:05:00Z'), boarded: new Date('2026-03-15T06:40:00Z') })
  const since = new Date('2026-03-01T00:00:00Z')
  const out = [await attempt(() => departuresAfter(db, { since }))]
  await addInfiniteDeparture(db, {})
  out.push(await attempt(() => departuresAfter(db, { since })))
  return out
}
