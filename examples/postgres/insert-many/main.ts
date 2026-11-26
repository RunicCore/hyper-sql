// Three ways to insert several rows with one statement. add-pair.sql writes a fixed number of rows: each VALUES row is a list of parameters, and
// each parameter takes the type of its column. add-names.sql takes a list of any length: `unnest(:names::text[])` makes `names` a string[] and gives
// one row for each element. add-rows.sql passes one array for each column: `unnest(:names::text[], :qtys::int4[])` reads them side by side, so the
// two arrays must have the same length. RETURNING gives one row for each inserted row, so the function gives Row[]; the bigint id is a bigint.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { addNames } from './src/add-names.sql'
import { addPair } from './src/add-pair.sql'
import { addRows } from './src/add-rows.sql'
import { stock } from './src/stock.sql'

const text = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? String(x) : x))

export async function program(db: PgDb): Promise<string[]> {
  const pair = await addPair(db, { firstName: 'rope', firstQty: 4, secondName: 'lamp', secondQty: 2 })
  const named = await addNames(db, { names: ['chart', 'compass'] })
  const rows = await addRows(db, { names: ['flare', 'bucket'], qtys: [6, 1] })
  const none = await addRows(db, { names: [], qtys: [] })
  return [text(pair), text(named), text(rows), text(none), text(await stock(db, {}))]
}
