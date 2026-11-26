// Prepares a statement on Postgres in every form it can send, as pull/prepare.ts does on SQLite (planOf decides the texts): each text
// is described once (describe.ts). The row of a form comes from its text with every value part on; the parameter types are
// the union over every text, and a parameter that two texts type differently is a finding. A text that the server refuses gives
// its message at the position that the server reports, mapped from the rendered text back to the file through the leaves of the
// rendering (renderTraced) and the origin of each token (sqlPiecesTraced). Pure over a Describer.
import type { Origin } from '../../mapper/sqltext.ts'
import type { LockColumn, LockForm, LockParam } from '../../mapper/lock.ts'
import type { Finding } from '../../mapper/place.ts'
import type { Statement } from '../../mapper/statements.ts'
import { renderTraced } from '../../runtime/render.ts'
import type { Leaf, LeafAt, Sent } from '../../runtime/render.ts'
import { indeterminateTypeMessage, isIndeterminateType, notInSchemaMessage, paramConflictMessage, queryErrorMessage } from '../messages.ts'
import { planOf, sqlStart } from '../prepare.ts'
import type { Describer, DescribedColumn } from './describe.ts'

export type PgPrepared =
  | { readonly kind: 'ok'; readonly forms: readonly LockForm[]; readonly params: readonly LockParam[] }
  | { readonly kind: 'bad'; readonly findings: readonly Finding[] }

// The offset in the file of the character at `offset` of a rendered text: in the last leaf that starts at or before it, from the last token that starts at or before it.
export function sourceOffset(leaves: readonly LeafAt[], origins: ReadonlyMap<Leaf, readonly Origin[]>, offset: number): number | undefined {
  let found: LeafAt | undefined
  for (const l of leaves) if (l.start <= offset) found = l
  if (found === undefined) return undefined
  const within = offset - found.start
  let origin: Origin | undefined
  for (const o of origins.get(found.leaf) ?? []) if (o.at <= within) origin = o
  return origin === undefined ? undefined : origin.source + (within - origin.at)
}

// The UTF-16 offset of the code point at index `codePoints` of `text` (the end of the text when it has fewer). Postgres counts the
// characters of an error position, JavaScript counts UTF-16 units: a character outside the BMP is two of them.
export function utf16Offset(text: string, codePoints: number): number {
  let at = 0
  for (let n = 0; n < codePoints && at < text.length; n++) {
    const unit = text.charCodeAt(at)
    at += unit >= 0xd800 && unit <= 0xdbff && at + 1 < text.length ? 2 : 1
  }
  return at
}

function lockColumn(c: DescribedColumn): LockColumn {
  return { name: c.name, origin: c.origin === undefined ? undefined : { table: c.origin.table, column: c.origin.column }, type: c.typeName }
}

export async function preparePostgres(describer: Describer, st: Statement): Promise<PgPrepared> {
  const plan = planOf('postgres', st)
  if (plan.kind === 'bad') return plan
  const findings: Finding[] = []
  const note = (finding: Finding): void => { // each finding once: forms can send texts that fail the same way
    if (!findings.some((f) => f.at.start === finding.at.start && f.message === finding.message)) findings.push(finding)
  }
  const typeOf = new Map<string, string>() // each parameter's type, from the first text that has it
  const done = new Map<string, readonly LockColumn[] | undefined>() // each text is described once: forms can send the same text
  // Describes one form; its columns, or undefined when the server refused it (its finding is kept once).
  const prepare = async (sent: Sent): Promise<readonly LockColumn[] | undefined> => {
    const { rendered, leaves } = renderTraced('postgres', plan.pieces, sent)
    if (done.has(rendered.text)) return done.get(rendered.text)
    const d = await describer.describe(rendered.text)
    let columns: readonly LockColumn[] | undefined
    if (d.kind === 'ok') {
      columns = d.columns.map(lockColumn)
      for (const c of d.columns) if (c.origin !== undefined && !c.origin.inSchema) note({ at: sqlStart(st), message: notInSchemaMessage(c.origin.table) })
      rendered.params.forEach((name, i) => {
        const type = d.params[i]
        if (type === undefined) throw new Error('Postgres: no type for the parameter :' + name + ' of ' + rendered.text)
        const known = typeOf.get(name)
        if (known === undefined) typeOf.set(name, type)
        else if (known !== type) note({ at: sqlStart(st), message: paramConflictMessage(name, known, type) })
      })
    } else {
      const start = d.position === undefined ? undefined : sourceOffset(leaves, plan.origins, utf16Offset(rendered.text, d.position - 1))
      const at = start === undefined ? sqlStart(st) : { start, length: 0 }
      note({ at, message: isIndeterminateType(d.sqlstate) ? indeterminateTypeMessage(d.message) : queryErrorMessage(d.message) })
    }
    done.set(rendered.text, columns)
    return columns
  }
  const forms: LockForm[] = []
  for (const form of plan.forms) {
    const columns = await prepare(form.main)
    for (const other of form.others) await prepare(other)
    if (columns !== undefined) forms.push({ flags: form.flags, columns })
  }
  if (findings.length > 0) return { kind: 'bad', findings }
  return { kind: 'ok', forms, params: [...typeOf].map(([name, type]) => ({ name, type })) }
}
