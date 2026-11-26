import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { bookMeta } from './src/book-meta.sql'

export function program(raw: SqliteHandle): string[] {
  const book = bookMeta(sqlite(raw), { isbn: '978-0-00-000001-7' })
  return [book?.meta.toUpperCase() ?? 'none']
}
