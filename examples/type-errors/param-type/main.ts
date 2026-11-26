import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { bookByIsbn } from './src/book-by-isbn.sql'

export function program(raw: SqliteHandle): string[] {
  const book = bookByIsbn(sqlite(raw), { isbn: 9780000000017 })
  return [book?.title ?? 'none']
}
