import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { bookByIsbn } from './src/book-by-isbn.sql'

export function program(raw: SqliteHandle): string[] {
  const book = bookByIsbn(sqlite(raw), { isbn: '978-0-00-000001-7' })
  return [book?.author ?? 'none']
}
