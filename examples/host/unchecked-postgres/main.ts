// SQL that is data: the text of a report is a row of the reports table, so the build cannot type it. `unchecked<Row>(db, text, params, decode)` runs it with
// $1 parameters and gives a promise of the rows, and `decode` reads each row with the typed reads, so a value that is not what the Row says is refused at
// run time (the report `broken` gives the seats as text, and `int` says so).
import { SqlDecodeError, int, text, unchecked } from '@exprtlabs/hyper-sql'
import type { PgDb } from '@exprtlabs/hyper-sql'
import { reportSql } from './src/report-sql.sql'
import { addFlight, addReport } from './src/seed.sql'

interface Seated {
  readonly number: string
  readonly seats: number
}

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

async function runReport(db: PgDb, name: string, least: number): Promise<string> {
  const report = await reportSql(db, { name })
  if (report === undefined) return 'no report ' + name
  try {
    return show(await unchecked<Seated>(db, report.sql, [least], (cells, q) => ({ number: text(cells[0], q, 'number'), seats: int(cells[1], q, 'seats') })))
  } catch (e) {
    return e instanceof SqlDecodeError ? e.message : 'unexpected error'
  }
}

export async function program(db: PgDb): Promise<string[]> {
  await addFlight(db, { number: 'KX101', origin: 'AMS', destination: 'LIS', seats: 180 })
  await addFlight(db, { number: 'KX230', origin: 'AMS', destination: 'KEF', seats: 96 })
  await addReport(db, { name: 'big', sql: 'SELECT number, seats FROM flights WHERE seats >= $1 ORDER BY number' })
  await addReport(db, { name: 'broken', sql: 'SELECT number, seats::text FROM flights WHERE seats >= $1 ORDER BY number' })
  return [await runReport(db, 'big', 100), await runReport(db, 'broken', 100), await runReport(db, 'missing', 100)]
}
