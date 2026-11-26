// The source of an INSERT .. SELECT (spec A-2#p2): which of its parameters take the type of a target column. The source
// gives no row, so an item is typed by the column of the INSERT that it goes to, by position. Pure.
import { columnOf } from './items.ts'
import type { Dialect } from './dialect.ts'
import type { Token } from './lexer.ts'
import { assignedUse, jsonListUse } from './params.ts'
import type { Use } from './params.ts'
import { fold } from './scope.ts'
import type { Col } from './scope.ts'
import type { FromTree, Select } from './shape.ts'

// The json_each(:p) items of a FROM tree whose argument is a bare parameter, with the name that a column is qualified by.
function jsonEachParams(tree: FromTree | undefined): readonly { readonly alias: string; readonly param: Token }[] {
  if (tree === undefined) return []
  switch (tree.kind) {
    case 'join': return [...jsonEachParams(tree.left), ...jsonEachParams(tree.right)]
    case 'call': {
      const [name, open, param, close, rest] = tree.tokens
      const bare = name !== undefined && open !== undefined && param !== undefined && close !== undefined && rest === undefined
      return bare && name.text.toLowerCase() === 'json_each' && param.kind === 'param' ? [{ alias: fold(tree.alias ?? name.text), param }] : []
    }
    case 'table': case 'subquery': return []
  }
}

// The use of each parameter of one SELECT of the source that is typed by its place in the select list: a parameter that is a
// whole item takes the type of its target column, and the bare column `value` of a json_each(:p) of the FROM clause makes
// `p` the list of that column (SQLite, bound as JSON text, as `IN (SELECT value FROM json_each(:p))` is). `targets` are the
// columns of the INSERT in order. The list ends at the first item with a `*`: after it the positions are not known.
export function sourceUses(dialect: Dialect, arm: Select, targets: readonly (Col | undefined)[]): ReadonlyMap<number, Use> {
  const out = new Map<number, Use>()
  const lists = dialect === 'sqlite' ? jsonEachParams(arm.from) : []
  for (const [i, item] of arm.items.entries()) {
    if (item.some((t) => t.kind === 'punct' && t.text === '*')) break
    const target = targets[i]
    const [only] = item
    if (item.length === 1 && only !== undefined && only.kind === 'param') {
      out.set(only.start, assignedUse(target))
      continue
    }
    const column = columnOf(item)
    if (column === undefined || fold(column.name) !== 'value') continue
    // A bare `value` with two json_each items is ambiguous: the database refuses it.
    const [list, other] = lists.filter((l) => column.qualifier === undefined || l.alias === fold(column.qualifier))
    if (list !== undefined && other === undefined) out.set(list.param.start, jsonListUse(target))
  }
  return out
}
