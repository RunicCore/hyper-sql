// A Postgres enum is the union of its labels, which the pull reads from the server into sql.lock: `cabin` is 'economy' | 'premium' | 'business', and the nullable
// `upgrade_to` is that union or null. A parameter compared with the column takes the same union, so a misspelled label is a compile error. The read checks the label,
// so a label that the lock does not have (the server's enum gained one after the pull: ALTER TYPE ... ADD VALUE) throws, and the lock is stale until the next pull.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { seatsIn } from './src/seats-in.sql'
import { addSeat } from './src/seed.sql'

async function attempt(f: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await f())
  } catch (e) {
    return e instanceof Error ? e.message : 'thrown'
  }
}

export async function program(db: PgDb): Promise<string[]> {
  await addSeat(db, { flight: 'KX101', seat: '3A', cabin: 'premium', upgradeTo: 'business' })
  await addSeat(db, { flight: 'KX101', seat: '3B', cabin: 'premium', upgradeTo: null })
  await addSeat(db, { flight: 'KX101', seat: '12C', cabin: 'economy', upgradeTo: 'premium' })
  const out = [await attempt(() => seatsIn(db, { flight: 'KX101', cabin: 'premium' }))]
  await db.all({ name: 'label', text: "ALTER TYPE cabin ADD VALUE 'first'", writes: true }, [])
  await db.run({ name: 'first', text: "INSERT INTO seats (flight, seat, cabin, upgrade_to) VALUES ('KX101', '14D', 'economy', 'first')", writes: true }, [])
  out.push(await attempt(() => seatsIn(db, { flight: 'KX101', cabin: 'economy' })))
  return out
}
