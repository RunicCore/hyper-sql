// The forms of a statement with flags (spec #dynamic): one for each combination of the flag values, with the parts of
// the flags that are off taken out. The value parts and the sort text stay in every form, since they cannot change the
// row. Pure.
import type { Token } from './lexer.ts'
import { MAX_FLAGS } from './parts.ts'
import type { PartsRead } from './parts.ts'

export interface Form {
  // The value of each flag of PartsRead.flags, in order. Empty when the statement has more flags than it may have.
  readonly values: readonly boolean[]
  readonly tokens: readonly Token[]
}

// The tokens of the form in which flag i has value values[i]: a part is out when its polarity does not match.
function tokensOf(tokens: readonly Token[], parts: PartsRead, values: readonly boolean[]): readonly Token[] {
  const ends = new Map<number, number>() // the opening mark of each part that is out, to its closing mark
  for (const p of parts.flagParts) {
    const at = parts.flags.findIndex((f) => f.name === p.name)
    if (values[at] !== (p.polarity === 'on')) ends.set(p.open, p.close)
  }
  const out: Token[] = []
  let skipTo = -1
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === undefined || i <= skipTo) continue
    const end = ends.get(i)
    if (end !== undefined) skipTo = end
    else out.push(t)
  }
  return out
}

// Every form of the statement, the one with all flags false first. A statement with too many flags is refused
// elsewhere; it has one form that holds every part, so that the rest of it is still typed.
export function formsOf(tokens: readonly Token[], parts: PartsRead): readonly Form[] {
  const n = parts.flags.length
  if (n > MAX_FLAGS) return [{ values: [], tokens }]
  const forms: Form[] = []
  for (let bits = 0; bits < 2 ** n; bits++) {
    const values: boolean[] = []
    for (let i = 0; i < n; i++) values.push(Math.floor(bits / 2 ** (n - 1 - i)) % 2 === 1)
    forms.push({ values, tokens: tokensOf(tokens, parts, values) })
  }
  return forms
}
