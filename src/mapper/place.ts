// Where a finding sits in a source file, and what a finding is. Positions are UTF-16 units, as TypeScript counts them.
export interface Place {
  readonly start: number
  readonly length: number
}

// One thing the mapper tells the user. The emitter shows it as a Problem<"message"> over `at`.
export interface Finding {
  readonly at: Place
  readonly message: string
}

// Line 1 of a file, without its line break (empty for an empty file).
export function firstLine(content: string): Place {
  const n = content.search(/[\r\n]/)
  return { start: 0, length: n < 0 ? content.length : n }
}

export interface LineColumn {
  readonly line: number // 1-based
  readonly column: number // 1-based, in UTF-16 units
}

// The line and column of an offset in a text; a line ends at \n, \r\n or \r.
export function lineColumn(content: string, offset: number): LineColumn {
  let line = 1
  let lineStart = 0
  for (let i = 0; i < offset && i < content.length; i++) {
    const c = content.charAt(i)
    if (c === '\n' || (c === '\r' && content.charAt(i + 1) !== '\n')) {
      line++
      lineStart = i + 1
    }
  }
  return { line, column: offset - lineStart + 1 }
}
