// Closes an exhaustive switch: a new case of the union is a compile error at the call.
export function assertNever(x: never): never {
  throw new Error('unhandled case: ' + JSON.stringify(x))
}
