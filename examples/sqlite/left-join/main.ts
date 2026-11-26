// A LEFT JOIN makes the columns of its right side nullable: b.title is NOT NULL in books, but string | null in the row of authorsWithBooks,
// because an author with no book has no right side. The second row below prints title as null.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { authorsWithBooks } from './src/authors-with-books.sql'
import { addAuthor, addBook } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addAuthor(db, { id: 1, name: 'Mara Lind' })
  addAuthor(db, { id: 2, name: 'Tomas Reyes' })
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450, authorId: 1 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990, authorId: null })
  return authorsWithBooks(db, {}).map(show)
}
