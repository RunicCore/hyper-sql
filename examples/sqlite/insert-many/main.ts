// Three ways to insert several rows with one statement. add-pair.sql writes a fixed number of rows: each VALUES row is a list of parameters, and
// each parameter takes the type of its column. add-names.sql takes a list of any length: the bare `value` of json_each(:names) makes `names` a
// list of the type of the column it goes to (string[]), bound as JSON text. RETURNING gives one row for each inserted row, so the function gives Row[].
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { addNames } from './src/add-names.sql'
import { addPair } from './src/add-pair.sql'
import { stock } from './src/stock.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  const pair = addPair(db, { firstName: 'rope', firstQty: 4, secondName: 'lamp', secondQty: 2 })
  const named = addNames(db, { names: ['chart', 'compass', 'flare'] })
  const none = addNames(db, { names: [] })
  return [JSON.stringify(pair), JSON.stringify(named), JSON.stringify(none), JSON.stringify(stock(db, {}))]
}
