// json_each and json_tree have the columns that SQLite fixes, so no -- @col annotation is needed for them. key, value and atom are ANY (number | bigint
// | string | Uint8Array) and may be NULL; type, fullkey and path are text, id is an integer and parent is an integer or NULL. In tags.sql the
// row of tags holds them as they are. `-- @col value: string` in tag-names.sql narrows value: the read checks each row, and the WHERE keeps
// only text values.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { addPost } from './src/seed.sql'
import { tagNames } from './src/tag-names.sql'
import { tags } from './src/tags.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addPost(db, { id: 1, title: 'Harbour notes', tags: '["sea","ferry"]' })
  addPost(db, { id: 2, title: 'Counts', tags: '["fog",7]' })
  return [...tags(db, {}).map(show), ...tagNames(db, {}).map(show)]
}
