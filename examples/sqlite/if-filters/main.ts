// /*if :p*/ AND ... /*end*/ is one whole AND term of a WHERE that the call adds only when p is given. The WHERE starts with `1 = 1`, so that every
// part has a term before it to follow (the build asks for it). A filter's parameter is never null: author_id allows NULL, but `author_id?` has no null.
// Each call picks its own SQL; the book with no author prints author_id as null.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { findBooks } from './src/find-books.sql'
import { addAuthor, addBook } from './src/seed.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addAuthor(db, { id: 1, name: 'Mara Lind' })
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450, authorId: 1 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990, authorId: null })
  addBook(db, { isbn: '978-0-00-000003-1', title: 'Harbour Lights', priceCents: 2200, authorId: 1 })
  return [
    JSON.stringify(findBooks(db, {})),
    JSON.stringify(findBooks(db, { title: 'N%' })),
    JSON.stringify(findBooks(db, { max_cents: 1500, author_id: 1 })),
  ]
}
