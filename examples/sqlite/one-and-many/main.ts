// The result annotation says how many rows a statement gives. `-- @one` gives a row or undefined (authorById); `-- @many` gives an array, empty
// when nothing matches (booksByAuthor).
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { authorById } from './src/author-by-id.sql'
import { booksByAuthor } from './src/books-by-author.sql'
import { addAuthor, addBook } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addAuthor(db, { id: 1, name: 'Mara Lind' })
  addAuthor(db, { id: 2, name: 'Tomas Reyes' })
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', authorId: 1 })
  addBook(db, { isbn: '978-0-00-000003-1', title: 'Harbour Lights', authorId: 1 })
  return [
    show(authorById(db, { id: 1 })),
    show(authorById(db, { id: 9 })),
    show(booksByAuthor(db, { authorId: 1 })),
    show(booksByAuthor(db, { authorId: 2 })),
  ]
}
