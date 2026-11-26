// A Postgres array parameter needs no annotation: the database type of the parameter, or of the array column it is assigned to or compared with, gives its type. A text[] column takes
// `(string | null)[]`, the type of the column, and a null element is written as NULL, while the text "NULL" stays text. `tags && :tags` is the overlap of two arrays. `unnest(:items::int8[],
// :qtys::int4[])` turns two parameters into rows, so one statement inserts any number of them; `AS t(item, qty)` names its columns. Types that have no TypeScript type of their own are
// text: `:age::interval` is a `string`, and `pg_notify(..)` returns void, which reads as null. (`col = ANY(:list)` is still a list of the column's values: see any-list.)
import type { PgDb } from '@exprtlabs/hyper-sql'
import { addPost } from './src/add-post.sql'
import { addStock } from './src/add-stock.sql'
import { notify } from './src/notify.sql'
import { olderThan } from './src/older-than.sql'
import { stockOf } from './src/stock-of.sql'
import { withAnyTag } from './src/with-any-tag.sql'

export async function program(db: PgDb): Promise<string[]> {
  await addPost(db, { id: 1, title: 'Fjords', tags: ['travel', 'iceland'], posted: '2025-11-01 09:00:00' })
  await addPost(db, { id: 2, title: 'Tide tables', tags: ['sea', null, 'NULL'], posted: '2025-12-20 18:30:00' })
  await addPost(db, { id: 3, title: 'Packing', tags: [], posted: '2025-12-30 08:15:00' })
  await addStock(db, { items: [101n, 102n, 103n], qtys: [5, 0, 12] })
  return [
    JSON.stringify(await withAnyTag(db, { tags: ['iceland', 'sea'] })),
    JSON.stringify(await withAnyTag(db, { tags: ['NULL'] })),
    JSON.stringify(await withAnyTag(db, { tags: [] })),
    JSON.stringify(await olderThan(db, { age: '30 days' })),
    JSON.stringify(await notify(db, { payload: 'posts changed' })),
    JSON.stringify(await stockOf(db, {}), (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)),
  ]
}
