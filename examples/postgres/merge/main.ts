// MERGE is a typed statement. Without RETURNING the call gives { changes }. With RETURNING it gives rows: a target column keeps the nullability of its table, a
// source column is nullable when the statement has a WHEN NOT MATCHED BY SOURCE arm (the row of a deleted target row has no source row), and merge_action() is
// 'INSERT' | 'UPDATE' | 'DELETE'. Postgres 17 or later: MERGE ... RETURNING. Postgres gives the calls as promises.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { listStock } from './src/list-stock.sql'
import { stage } from './src/stage.sql'
import { syncStock } from './src/sync-stock.sql'
import { upsertStock } from './src/upsert-stock.sql'

export async function program(db: PgDb): Promise<string[]> {
  const lines: string[] = []
  lines.push(JSON.stringify(await upsertStock(db, { sku: 'A1', qty: 5 })))
  lines.push(JSON.stringify(await upsertStock(db, { sku: 'A2', qty: 7 })))
  lines.push(JSON.stringify(await upsertStock(db, { sku: 'A1', qty: 9 })))
  await stage(db, { sku: 'A1', qty: 20, label: 'new box' })
  await stage(db, { sku: 'B1', qty: 3, label: null })
  const done = await syncStock(db, {})
  done.sort((a, b) => (a.sku < b.sku ? -1 : 1))
  for (const row of done) lines.push(JSON.stringify(row))
  for (const row of await listStock(db, {})) lines.push(JSON.stringify(row))
  return lines
}
