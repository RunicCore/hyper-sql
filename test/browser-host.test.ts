// The rows of the browser Host (playground/src/host.ts). Its SHA-256 is judged against the reference that the runner passes
// (the Node host's), so this file stays pure: no node:* import. test/run.js runs it.
import { toHex } from '../src/digest.ts'
import type { Host } from '../src/host.ts'
import { browserHost } from '../playground/src/host.ts'
import type { HashRow } from './pg.test.ts'

function patterned(n: number): Uint8Array {
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) out[i] = (i * 31 + 7) % 256
  return out
}

// A random source that is no source: the byte at i is i mod 256.
function fillCounting(bytes: Uint8Array<ArrayBuffer>): void {
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256
}

function same(what: string, got: unknown, want: unknown): string | undefined {
  const [g, w] = [JSON.stringify(got), JSON.stringify(want)]
  return g === w ? undefined : what + ': got ' + String(g) + ', want ' + w
}

// Lengths 55, 56 and 64 are the padding edges: the length field still fits the last block, spills to a second one, and an exact block.
const LENGTHS = [0, 1, 55, 56, 64, 1000]

export const rows: readonly HashRow[] = [
  {
    name: 'the browser sha256 equals the reference for inputs of 0, 1, 55, 56, 64 and 1000 bytes',
    check: (reference) => {
      const host: Host = browserHost(new Map(), fillCounting, () => undefined)
      const got = LENGTHS.map((n) => toHex(host.sha256(patterned(n))))
      return same('sha256', got, LENGTHS.map((n) => toHex(reference.sha256(patterned(n)))))
    },
  },
]

export const fileRows: readonly { readonly name: string; readonly check: () => string | undefined }[] = [
  {
    name: 'the browser host reads, writes, removes and lists files of its Map; a missing file reads as undefined',
    check: () => {
      const files = new Map<string, string>()
      const host = browserHost(files, fillCounting, () => undefined)
      host.writeText('src/a.sql', 'one')
      host.writeText('src/sub/b.sql', 'two')
      host.writeText('other/c.sql', 'three')
      host.writeText('src/a.sql', 'again')
      const listed = (dir: string): string => host.list(dir).map((e) => e.name + (e.directory ? '/' : '')).sort().join(' ')
      const before = [host.readText('src/a.sql'), host.readText('src/none.sql'), listed('src'), listed('src/sub'), listed('none')]
      host.remove('src/a.sql')
      host.remove('src/a.sql')
      const after = [host.readText('src/a.sql'), listed('src'), String(files.size)]
      return same('files', [before, after], [['again', undefined, 'a.sql sub/', 'b.sql', ''], [undefined, 'sub/', '2']])
    },
  },
  {
    name: 'the browser host gives n bytes from the random source that it is given',
    check: () => {
      const host = browserHost(new Map(), fillCounting, () => undefined)
      return same('randomBytes', [...host.randomBytes(3)], [0, 1, 2])
    },
  },
]
