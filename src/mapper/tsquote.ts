// TS text of names and string literals: the type map writes enum labels with it and the emitters write names. Pure.

// A TS string literal in single quotes.
export function quote(s: string): string {
  return "'" + s.replace(/[\\']/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r') + "'"
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

// A property name: bare when it is an identifier, else quoted.
export function propName(name: string): string {
  return IDENTIFIER.test(name) ? name : quote(name)
}

// The member `name` of the value that `object` writes: `p.x`, or `p['x']` for a name that is no identifier.
export function memberOf(object: string, name: string): string {
  return IDENTIFIER.test(name) ? object + '.' + name : object + '[' + quote(name) + ']'
}
