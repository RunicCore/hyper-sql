#!/usr/bin/env bash
# Stage gate (spec #stages, "Every stage"). Usage: scripts/stage-gate.sh [HYPERTS_CHECKOUT]  (or HYPERTS_DIR).
# 1 no @hyperts/* import in the package  2 tsc build + Node rows  3 every package file under HyperTS strict; the rows, the sample
# programs (SQLite and Postgres, the Postgres one over a scripted client) and the pull print the same natively (@hyperts/sys/sqlite) as on Node (node:sqlite), and the two sql.lock files are equal.
# 4 every folder of examples/ (not the error groups, ERROR_GROUPS of scripts/example-folders.js) builds under HyperTS strict in one native build: a SQLite folder runs over :memory: with its schema.sql and prints its expected.txt; a Postgres folder is built only (the native host has no socket); the folders of the KEPT_OUT list are not built (each has its reason).
# With HYPER_SQL_PRIVATE_DIR set, the private case study builds natively and prints expected.txt too (end of the script).
# @hyperts/sys is used only here, in the scratch project: the package never imports it.
set -euo pipefail
HT=$(cd "${1:-${HYPERTS_DIR:?path of a HyperTS checkout: an argument or HYPERTS_DIR}}" && pwd)
cd "$(dirname "$0")/.."; REPO=$PWD
! grep -rn "@hyperts/" src test bin --include='*.ts' --include='*.js' || { echo "gate: a package file imports @hyperts/*"; exit 1; }
export TSC="$HT/node_modules/.bin/tsc"
"$TSC" -p tsconfig.json
S=$(mktemp -d "${TMPDIR:-/tmp}/hyper-sql-gate.XXXXXX" | sed "s|//|/|g"); trap 'rm -rf "$S"' EXIT
SAMPLE_OUT="$S/sample" node test/run.js # also leaves test/sample with its generated modules in $S/sample
# Each sample is a package of its own: HyperTS names a module by its package and its path inside it, and a file outside any package is named by its own folder, so main.ts and settings.ts of the two samples would clash.
for d in sample sample-pg; do echo "{ \"name\": \"gate-$d\", \"type\": \"module\" }" > "$S/$d/package.json"; done
mkdir -p "$S/node_modules/@hyperts" "$S/node_modules/@types"
ln -s "$HT/packages/sys" "$S/node_modules/@hyperts/sys"; ln -s "$HT/node_modules/@types/node" "$S/node_modules/@types/node"
for side in node native; do # the folder each side pulls: the sample's schema and queries, no lock
  mkdir -p "$S/$side-pull"; cp -R "$S/sample/db" "$S/sample/src" "$S/sample/tsconfig.json" "$S/$side-pull/"; rm -f "$S/$side-pull"/src/*.ts
done
# common.ts runs every row alone and prints its name, so a native crash names the row, then the sample program and the pull.
cat > "$S/common.ts" <<M
import type { Host, SqliteDatabase } from '$REPO/src/host.ts'
import { rows, runRows } from '$REPO/test/mapper.test.ts'
import { rows as pullRows, sqliteRows as pullSqliteRows } from '$REPO/test/pull.test.ts'
import { hashRows, rows as pgRows, scriptedRows } from '$REPO/test/pg.test.ts'
import { asyncRows as runtimeAsyncRows, rows as runtimeRows, sqliteRows as runtimeSqliteRows } from '$REPO/test/runtime.test.ts'
import { run } from '$REPO/src/pull/cli.ts'
import { program } from './sample/main.ts'
import { program as postgresProgram } from './sample-pg/main.ts'

export async function report(open: () => SqliteDatabase, host: Host, pullDir: string, schema: string): Promise<string[]> {
  const out: string[] = []
  let failed = 0
  const fail = (name: string, f: string): void => { out.push('FAIL ' + name + ': ' + f); failed++ }
  for (const row of rows) {
    out.push('row ' + row.name)
    for (const f of runRows([row]).failures) fail(row.name, f)
  }
  for (const row of [...pullRows, ...runtimeRows, ...pgRows]) {
    out.push('row ' + row.name)
    const f = row.check()
    if (f !== undefined) fail(row.name, f)
  }
  for (const row of hashRows) {
    out.push('row ' + row.name)
    const f = row.check(host)
    if (f !== undefined) fail(row.name, f)
  }
  for (const row of [...scriptedRows, ...runtimeAsyncRows]) {
    out.push('row ' + row.name)
    const f = await row.check()
    if (f !== undefined) fail(row.name, f)
  }
  for (const row of pullSqliteRows) {
    out.push('row ' + row.name)
    const f = row.check(open)
    if (f !== undefined) fail(row.name, f)
  }
  for (const row of runtimeSqliteRows) {
    out.push('row ' + row.name)
    const f = row.check(open)
    if (f !== undefined) fail(row.name, f)
  }
  const total = rows.length + pullRows.length + runtimeRows.length + pgRows.length + hashRows.length + scriptedRows.length + runtimeAsyncRows.length + pullSqliteRows.length + runtimeSqliteRows.length
  out.push(String(total - failed) + '/' + String(total) + ' rows passed')
  out.push('sample program')
  out.push(...program(open, schema))
  out.push('sample program (postgres)', ...(await postgresProgram()))
  const pulled = await run(host, ['pull'], pullDir)
  out.push('pull ' + String(pulled.code), ...pulled.out, ...pulled.err)
  return out
}
M
cat > "$S/node-main.ts" <<M
import { readFileSync } from 'node:fs'
import { nodeHost } from '$REPO/bin/host.js'
import { report } from './common.ts'
for (const line of await report(() => nodeHost.openSqlite(':memory:'), nodeHost, '$S/node-pull', readFileSync('$S/sample/db/schema.sql', 'utf8'))) console.log(line)
M
cat > "$S/native-main.ts" <<M
import { createHash } from '@hyperts/sys/crypto'
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from '@hyperts/sys/fs'
import { DatabaseSync } from '@hyperts/sys/sqlite'
import { env } from '@hyperts/sys/process'
import type { ByteSocket, DirEntry, Host, SqliteDatabase } from '$REPO/src/host.ts'
import { report } from './common.ts'
// The Host of an app: the one door that the package takes its files, hash and SQLite through.
class AppHost implements Host {
  readText(path: string): string | undefined {
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined
  }
  sha256(bytes: Uint8Array): Uint8Array {
    return new Uint8Array(createHash('sha256').update(bytes).digest())
  }
  write(_bytes: Uint8Array): void {}
  writeText(path: string, text: string): void {
    writeFileSync(path, text)
  }
  remove(path: string): void {
    if (existsSync(path)) unlinkSync(path)
  }
  list(dir: string): readonly DirEntry[] {
    const out: DirEntry[] = []
    if (existsSync(dir)) for (const e of readdirSync(dir, { withFileTypes: true })) out.push({ name: e.name, directory: e.isDirectory() })
    return out
  }
  openSqlite(path: string): SqliteDatabase | undefined {
    return new DatabaseSync(path)
  }
  // The native Postgres client is libpq on the HyperTS side, so this gate gives no socket (@hyperts/sys has no TLS upgrade of a net socket).
  connect(host: string, port: number): Promise<ByteSocket> {
    return Promise.reject(new Error('gate: the native host has no socket (' + host + ':' + String(port) + ')'))
  }
  // The native Postgres client is libpq, so the gate gives no random source for the SCRAM nonce either.
  randomBytes(n: number): Uint8Array {
    throw new Error('gate: the native host has no random source (' + String(n) + ' bytes asked)')
  }
  env(name: string): string | undefined {
    return env[name]
  }
}
const host = new AppHost()
for (const line of await report(() => new DatabaseSync(':memory:'), host, '$S/native-pull', readFileSync('$S/sample/db/schema.sql', 'utf8'))) console.log(line)
M
files=$(cd "$REPO" && find src test -name '*.ts' -not -path 'test/sample/*' -not -path 'test/sample-pg/*' | sed "s|^|\"$REPO/|; s|\$|\",|")
tsconfig() { # the file to write, the entries of its "files" list
cat > "$1" <<C
{ "compilerOptions": { "target": "ES2022", "module": "ESNext", "moduleResolution": "Bundler", "strict": true, "noEmit": true,
  "allowImportingTsExtensions": true, "customConditions": ["native"], "types": ["node"] },
  "files": [$2] }
C
}
for side in node native; do tsconfig "$S/tsconfig.$side.json" "\"./$side-main.ts\", ${files%,}"; done
node "$S/node-main.ts" > "$S/node.txt"
(cd "$HT" && HEAVY_WEIGHT=2 tools/heavy.sh node packages/compiler/core/cli.ts run "$S/tsconfig.native.json") > "$S/native.txt"
diff "$S/node.txt" "$S/native.txt"
# The examples. Each folder of examples/ (not an error group) is a package of its own, as the samples are (every folder has a main.ts, and module names would clash), with its
# generated modules from `hyper-sql emit`; the dialect is the one of its tsconfig.json contentMappers options, read as scripts/examples.js reads it. One entry imports every
# program: a SQLite folder runs over :memory: with its schema.sql and prints "== <folder>" and its lines; a Postgres folder runs over a client that refuses every query, and
# prints "== <folder>: built only" (its program is built and linked, and the native host has no socket). One native build, then each SQLite folder's lines equal its expected.txt.
# The closed list of folders kept out of the native build, each with its reason (the folder under examples/, as <group>/<feature>). A listed folder that is gone fails the gate;
# remove an entry when its task is fixed.
export KEPT_OUT='[{ "folder": "sqlite/annotations", "reason": "a string brand with a required tag is refused by HyperTS strict (type:primitive-intersection); hyper-sql T-84" }]'
cp -R "$REPO/examples" "$S/examples"
mkdir -p "$S/examples/node_modules/@exprtlabs"; ln -s "$REPO" "$S/examples/node_modules/@exprtlabs/hyper-sql"
node --input-type=module - "$S" "$REPO" <<'JS'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
const [S, REPO] = process.argv.slice(2)
const { readProjectOptions } = await import(REPO + '/src/pull/project.ts')
const { ERROR_GROUPS } = await import(REPO + '/scripts/example-folders.js') // the groups whose folders must fail: not built
const dirs = (parent) => readdirSync(parent, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
const keptOut = JSON.parse(process.env.KEPT_OUT)
for (const k of keptOut) {
  if (!existsSync(S + '/examples/' + k.folder)) { console.error('gate: examples/' + k.folder + ' is kept out of the native build but no longer exists: remove it from KEPT_OUT'); process.exit(1) }
  console.log('gate: examples kept out of the native build: ' + k.folder + ' (' + k.reason + ')')
}
const folders = []
for (const group of dirs(S + '/examples').filter((g) => g !== 'node_modules' && !ERROR_GROUPS.includes(g))) for (const feature of dirs(S + '/examples/' + group)) {
  const dir = 'examples/' + group + '/' + feature
  if (keptOut.some((k) => k.folder === group + '/' + feature)) continue
  const project = readProjectOptions(readFileSync(S + '/' + dir + '/tsconfig.json', 'utf8'), dir + '/tsconfig.json')
  if (project.kind !== 'ok') { console.error('gate: ' + dir + ': ' + project.lines.join('\n')); process.exit(1) }
  const { dialect, schema } = project.options
  writeFileSync(S + '/' + dir + '/package.json', JSON.stringify({ name: 'gate-ex-' + group + '-' + feature, type: 'module' }))
  const emitted = spawnSync(process.execPath, [REPO + '/bin/hyper-sql.js', 'emit'], { cwd: S + '/' + dir, encoding: 'utf8' })
  if (emitted.status !== 0) { console.error('gate: emit failed in ' + dir + '\n' + emitted.stderr + emitted.stdout); process.exit(1) }
  const main = S + '/' + dir + '/main.ts'
  writeFileSync(main, readFileSync(main, 'utf8').replace(/(from '[^']*\.sql)'/g, "$1.gen.ts'"))
  folders.push({ dir, dialect, schema: readFileSync(S + '/' + dir + '/' + schema, 'utf8') })
}
const entry = [
  "import { DatabaseSync } from '@hyperts/sys/sqlite'",
  "import { postgres } from '" + REPO + "/src/index.ts'",
  "import type { PgClient, PgQuery, PgResult } from '" + REPO + "/src/index.ts'",
  ...folders.map((f, i) => "import { program as p" + i + " } from './" + f.dir + "/main.ts'"),
  "class NoServer implements PgClient {",
  "  query(_q: PgQuery): Promise<PgResult> {",
  "    return Promise.reject(new Error('gate: the native host has no socket'))",
  "  }",
  "}",
  ...folders.flatMap((f, i) => f.dialect === 'sqlite'
    ? ["{", "  const db = new DatabaseSync(':memory:')", "  db.exec(" + JSON.stringify(f.schema) + ")", "  console.log(" + JSON.stringify('== ' + f.dir) + ")", "  for (const line of await p" + i + "(db)) console.log(line)", "}"]
    : ["{", "  console.log(" + JSON.stringify('== ' + f.dir + ': built only') + ")", "  await p" + i + "(postgres(new NoServer())).catch(() => [])", "}"]),
].join('\n')
writeFileSync(S + '/examples-native.ts', entry + '\n')
if (folders.length === 0) { console.error('gate: no example folder to build natively'); process.exit(1) }
writeFileSync(S + '/examples.json', JSON.stringify(folders.map((f) => ({ dir: f.dir, dialect: f.dialect }))))
JS
tsconfig "$S/tsconfig.examples.json" '"./examples-native.ts"'
(cd "$HT" && HEAVY_WEIGHT=2 tools/heavy.sh node packages/compiler/core/cli.ts run "$S/tsconfig.examples.json") > "$S/examples-native.txt"
node --input-type=module - "$S" "$REPO" <<'JS'
import { readFileSync } from 'node:fs'
const [S, REPO] = process.argv.slice(2)
const folders = JSON.parse(readFileSync(S + '/examples.json', 'utf8'))
const keptOut = JSON.parse(process.env.KEPT_OUT)
const printed = new Map() // the lines that each folder printed, by its header
let lines = []
for (const line of readFileSync(S + '/examples-native.txt', 'utf8').split('\n').slice(0, -1)) {
  if (line.startsWith('== ')) printed.set(line, (lines = []))
  else lines.push(line)
}
let failed = 0
for (const f of folders) {
  const want = f.dialect === 'sqlite' ? readFileSync(REPO + '/' + f.dir + '/expected.txt', 'utf8').split('\n').slice(0, -1) : []
  const got = printed.get('== ' + f.dir + (f.dialect === 'sqlite' ? '' : ': built only'))
  if (got === undefined || got.join('\n') !== want.join('\n')) {
    failed++
    console.error('gate: ' + f.dir + ' differs natively\nexpected.txt:\n' + want.join('\n') + '\nnative:\n' + (got ?? ['(no header line)']).join('\n'))
  }
}
if (failed > 0) process.exit(1)
const run = folders.filter((f) => f.dialect === 'sqlite').length
console.log('gate: examples ok (' + String(run) + ' run natively, ' + String(folders.length - run) + ' built only, ' + String(keptOut.length) + ' kept out)')
JS
# The case study, which is private and lives outside this repository: when HYPER_SQL_PRIVATE_DIR names its folder, its program builds under HyperTS strict
# and prints natively what it prints on Node, and both equal the folder's expected.txt. The folder is a project of this package (tsconfig.json, db/schema.sql, the
# .sql files, a fresh sql.lock) with replay.ts as the entry, which runs the program over the answers that a live run recorded (wire.ts), so no server or socket
# is needed. Its .sql imports are the mapper's: emit writes their modules in the copy, which imports those.
if [ -n "${HYPER_SQL_PRIVATE_DIR:-}" ]; then
  C="$S/case"; mkdir -p "$C"
  (cd "$HYPER_SQL_PRIVATE_DIR" && tar cf - --exclude=node_modules --exclude='*.gen.ts' .) | tar xf - -C "$C"
  echo '{ "name": "gate-case", "type": "module" }' > "$C/package.json"
  mkdir -p "$C/node_modules/@exprtlabs" "$C/node_modules/@hyperts" "$C/node_modules/@types"
  ln -s "$REPO" "$C/node_modules/@exprtlabs/hyper-sql"; ln -s "$HT/packages/sys" "$C/node_modules/@hyperts/sys"; ln -s "$HT/node_modules/@types/node" "$C/node_modules/@types/node"
  (cd "$C" && node "$REPO/bin/hyper-sql.js" emit > /dev/null && sed -i.bak "s|\(from '[^']*\.sql\)'|\1.gen.ts'|" main.ts && rm main.ts.bak)
  tsconfig "$C/tsconfig.case.json" '"./replay.ts"'
  node "$C/replay.ts" > "$S/case-node.txt"
  diff "$S/case-node.txt" "$C/expected.txt"
  (cd "$HT" && HEAVY_WEIGHT=2 tools/heavy.sh node packages/compiler/core/cli.ts run "$C/tsconfig.case.json") > "$S/case-native.txt"
  diff "$S/case-node.txt" "$S/case-native.txt"
  echo "gate: case study ok ($(wc -l < "$C/expected.txt" | tr -d ' ') lines: Node and native print expected.txt)"
fi
# The locks are equal but for the SQLite version of each engine, which each lock records and the gate prints.
node -e '
const fs = require("fs"); const [a, b] = ["node", "native"].map((s) => JSON.parse(fs.readFileSync(process.argv[1] + "/" + s + "-pull/sql.lock", "utf8")));
const [va, vb] = [a.sqliteVersion, b.sqliteVersion]; delete a.sqliteVersion; delete b.sqliteVersion;
if (JSON.stringify(a) !== JSON.stringify(b)) { console.error("gate: the two sql.lock files differ"); process.exit(1) }
console.log("gate: ok, " + fs.readFileSync(process.argv[1] + "/native.txt", "utf8").split("\n").filter((l) => / rows passed$/.test(l)).join(" ") + " (Node and native print the same; sql.lock equal; SQLite " + va + " on Node, " + vb + " native)")
' "$S"
