// The Postgres types that a pull meets, by OID (spec #mapper, "The pull"; #dialects): the name of each (pg_type.typname, which the
// lock holds for a column and a parameter), and for an enum its labels from pg_enum and for an array its element type, which go into the
// lock's `types` for the type map. Each OID is read once, in one query for the OIDs that a call has not seen; the OIDs belong to
// the schema of one transaction, so a PgTypes lives as long as that transaction. Pure over a Session.
import type { LockType } from '../../mapper/lock.ts'
import { numberAt, textAt } from './session.ts'
import type { Session } from './session.ts'

export class PgTypes {
  private readonly session: Session
  private readonly names = new Map<number, string>()
  private readonly listed = new Map<string, LockType>()

  constructor(session: Session) {
    this.session = session
  }

  // Reads the types with these OIDs, and the element types of the arrays among them, that have not been read.
  async load(oids: readonly number[]): Promise<void> {
    const elements = new Map<string, number>() // the arrays of this call: name to the OID of the element
    for (let wanted = this.unseen(oids); wanted.length > 0; wanted = this.unseen([...elements.values()])) {
      const enums: number[] = []
      // The OIDs are integers from the server, so they go into the text as numbers. An array is a type that another type names as its
      // typarray, and that type is its element: int2vector and oidvector have typcategory A and a typelem, and are no one's array.
      for (const row of await this.session.rows('SELECT t.oid, t.typname, t.typtype, (SELECT e.oid FROM pg_type e WHERE e.typarray = t.oid) FROM pg_type t WHERE t.oid IN (' + wanted.join(', ') + ')')) {
        const [oid, name] = [numberAt(row, 0), textAt(row, 1)]
        this.names.set(oid, name)
        if (textAt(row, 2) === 'e') enums.push(oid)
        else if (row[3] !== null && row[3] !== undefined) elements.set(name, numberAt(row, 3))
      }
      for (const oid of wanted) this.nameOf(oid) // an OID that no row had is a bug
      if (enums.length > 0) await this.readEnums(enums)
    }
    for (const [name, element] of elements) this.listed.set(name, { kind: 'array', element: this.nameOf(element) })
  }

  private unseen(oids: readonly number[]): readonly number[] {
    return [...new Set(oids)].filter((oid) => !this.names.has(oid))
  }

  private async readEnums(oids: readonly number[]): Promise<void> {
    const labels = new Map<number, string[]>(oids.map((oid): [number, string[]] => [oid, []])) // an enum with no label is still an enum
    for (const row of await this.session.rows('SELECT enumtypid, enumlabel FROM pg_enum WHERE enumtypid IN (' + oids.join(', ') + ') ORDER BY enumtypid, enumsortorder')) labels.get(numberAt(row, 0))?.push(textAt(row, 1))
    for (const [oid, list] of labels) this.listed.set(this.nameOf(oid), { kind: 'enum', labels: list })
  }

  nameOf(oid: number): string {
    const name = this.names.get(oid)
    if (name === undefined) throw new Error('Postgres: no type with the oid ' + String(oid))
    return name
  }

  // The enums and arrays among the types read, by name in code-point order (the order of the lock file does not depend on the OIDs): the lock's `types`.
  lockTypes(): ReadonlyMap<string, LockType> {
    return new Map([...this.listed].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  }
}
