// Prepares a statement on the database and records what SQLite says of each output column (spec #mapper, "The pull";
// #dynamic, "Pull"). The database is the full syntax check: a statement that does not prepare gives the database's own
// message. A statement with marks is prepared in every form it can send: for each combination of its flags, the form with
// every value part on, the form with every value part off, and each choice of each sort. Value parts are independent of
// each other, so the forms in between differ only by whole parts that these have checked. Pure: the database comes from the
// Host, and the text is the one that the run time sends (runtime/render.ts). planOf decides which texts a statement needs, for
// SQLite and Postgres alike (pg/prepare.ts); each dialect prepares them its own way.
import type { SqliteDatabase } from '../host.ts'
import type { SqliteColumn } from '../runtime/types.ts'
import type { Dialect } from '../mapper/dialect.ts'
import { formsOf } from '../mapper/forms.ts'
import { codeTokens } from '../mapper/lexer.ts'
import type { LockColumn, LockForm } from '../mapper/lock.ts'
import { flagLimitFinding, readParts } from '../mapper/parts.ts'
import type { Finding } from '../mapper/place.ts'
import { sqlPiecesTraced } from '../mapper/sqltext.ts'
import type { Origin } from '../mapper/sqltext.ts'
import { renderSql } from '../runtime/render.ts'
import type { Leaf, Piece, Sent } from '../runtime/render.ts'
import type { Statement } from '../mapper/statements.ts'
import { queryErrorMessage } from './messages.ts'

export type Prepared =
  | { readonly kind: 'ok'; readonly forms: readonly LockForm[] }
  | { readonly kind: 'bad'; readonly findings: readonly Finding[] }

function sqliteColumn(c: SqliteColumn): LockColumn {
  return {
    name: c.name,
    origin: c.table === null || c.column === null ? undefined : { table: c.table, column: c.column },
    type: c.type === null ? undefined : c.type,
  }
}

// Where a failure stands when the database gives no position: the first SQL word of the statement.
export function sqlStart(st: Statement): Finding['at'] {
  const [first] = codeTokens(st.tokens)
  return first === undefined ? { start: 0, length: 0 } : { start: first.start, length: first.text.length }
}

// One form of a statement: its flag values, and what is sent for its row (every value part on).
export interface FormPlan {
  readonly flags: readonly boolean[]
  readonly main: Sent
  readonly others: readonly Sent[] // the same form with the value parts off, and with each choice of each sort: checked, and they give no row
}

export type Plan =
  | { readonly kind: 'bad'; readonly findings: readonly Finding[] }
  | { readonly kind: 'plan'; readonly pieces: readonly Piece[]; readonly origins: ReadonlyMap<Leaf, readonly Origin[]>; readonly forms: readonly FormPlan[] }

export function planOf(dialect: Dialect, st: Statement): Plan {
  const parts = readParts(dialect, st.tokens)
  const limit = flagLimitFinding(parts.flags)
  if (limit !== undefined) return { kind: 'bad', findings: [limit] }
  const { pieces, origins } = sqlPiecesTraced(dialect, st.tokens)
  const values = parts.ifs.map((p) => p.name)
  const noSorts = new Map<string, string>()
  const forms = formsOf(st.tokens, parts).map((form): FormPlan => {
    const flags = parts.flags.filter((_, i) => form.values[i] === true).map((f) => f.name)
    const others: Sent[] = [{ values: [], flags, sorts: noSorts }]
    for (const s of parts.sorts) for (const choice of s.choices) others.push({ values, flags, sorts: new Map([[s.name, choice]]) })
    return { flags: form.values, main: { values, flags, sorts: noSorts }, others } // the row comes from the form with every part on
  })
  return { kind: 'plan', pieces, origins, forms }
}

export function prepareStatement(db: SqliteDatabase, st: Statement): Prepared {
  const plan = planOf('sqlite', st)
  if (plan.kind === 'bad') return plan
  const forms: LockForm[] = []
  const failed = new Set<string>()
  const done = new Map<string, readonly LockColumn[] | undefined>() // each text is prepared once: forms can send the same text
  // Prepares one form; its columns, or undefined when the database refused it (its message is kept once).
  const prepare = (sent: Sent): readonly LockColumn[] | undefined => {
    const text = renderSql('sqlite', plan.pieces, sent).text
    if (done.has(text)) return done.get(text)
    let columns: readonly LockColumn[] | undefined
    try {
      columns = db.prepare(text).columns().map(sqliteColumn)
    } catch (e) {
      failed.add(queryErrorMessage(e instanceof Error ? e.message : String(e)))
    }
    done.set(text, columns)
    return columns
  }
  for (const form of plan.forms) {
    const columns = prepare(form.main)
    for (const other of form.others) prepare(other)
    if (columns !== undefined) forms.push({ flags: form.flags, columns })
  }
  // SQLite gives no error position, so a failure stands at the first SQL word of the statement.
  return failed.size === 0 ? { kind: 'ok', forms } : { kind: 'bad', findings: [...failed].map((message) => ({ at: sqlStart(st), message })) }
}
