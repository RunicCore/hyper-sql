// A FULL JOIN makes both sides nullable: a name is null for a book with no author, a title is null for an author with no book (SQLite 3.39 or later).
// The statement has a row of each kind, and both print a null.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { authorsAndBooks } from './src/authors-and-books.sql'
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
  return authorsAndBooks(db, {}).map(show)
}
