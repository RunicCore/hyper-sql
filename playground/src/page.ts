// The page of the playground (T-97, T-98, T-99, T-105): the example picker (picker.ts), a SQLite or Postgres choice, a Monaco tab for each file of the project, a status chip, a Pull button, a Run button, and the tabs Problems and
// Output. The project is `project`, a Map from a path to its text; each edit goes into it, and picking a preset replaces it with the preset's files, edits included. Every way to pick a preset (the picker, its
// previous and next buttons, the dialect choice) sets the URL hash, and `fromHash` is the one place that opens a preset from it. Monaco's own TypeScript diagnostics are off: pullThenCheck
// (pull-check.ts, the function that scripts/tab-check.js runs too) pulls the project on its own dialect and checks it with TypeScript 6, and its diagnostics are the markers of the tabs and
// its lines the panel. The pull's lock is kept (and its tab shows it) by the Pull button and by a pull after an edit of a .sql file; a picked preset and an edit of any other file only check,
// so a lock that is missing or stale shows as the error that it is. The modules that the last check emitted (the `.sql.gen.ts` of each .sql file) show as read-only tabs after the project's own, and are
// not part of `project`. Run is a Pull and then run.ts's runProgram: main.ts and those modules, transpiled by TypeScript 6 and loaded from a map, run over a database of the dialect that
// lives in the tab; the lines of program() are the Output. index.html loads Monaco's AMD loader as a classic script, then this file as a module; the libraries (TypeScript 6, SQLite
// WASM, PGlite) load when the first check or pull needs them, from the folders that scripts/playground.js writes next to it. A type import is all it takes from each package.
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import type * as Monaco from 'monaco-editor'
import type ts from 'typescript6'
import * as library from '../../src/index.ts'
import { mountPicker } from './picker.ts'
import { pgliteDoor } from './pglite.ts'
import type { PgliteProtocol } from './pglite.ts'
import { linesOf, placesOf, pullThenCheck, typingsOf } from './pull-check.ts'
import type { Doors, Lock, Place, Verdict } from './pull-check.ts'
import { MAIN, runProgram } from './run.ts'
import { wasmSqlite } from './sqlite.ts'

const GROUPS = ['sqlite', 'postgres', 'errors', 'type-errors'] as const
const DIALECTS = ['sqlite', 'postgres'] as const
type Group = (typeof GROUPS)[number]
type Dialect = (typeof DIALECTS)[number]
const DIALECT_LABELS: Readonly<Record<Dialect, string>> = { sqlite: 'SQLite', postgres: 'Postgres' }
const isErrorGroup = (group: Group): group is 'errors' | 'type-errors' => group === 'errors' || group === 'type-errors'

// One line of presets.json (scripts/playground.js): `dialect` is null for an error folder whose error is its options.
interface Preset {
  readonly group: Group
  readonly section: string // the heading in the picker; presets.json holds the presets in section order
  readonly name: string
  readonly title: string
  readonly summary: string // one sentence, or ''
  readonly dialect: Dialect | null
  readonly files: Readonly<Record<string, string>>
}

declare global {
  interface Window {
    ts: typeof ts // typescript/typescript.js, a classic script
    require: ((modules: string[], done: (monaco: typeof Monaco) => void, fail: (error: unknown) => void) => void) & { config(options: { paths: Record<string, string> }): void }
  }
}

// The project in the tab: path to text. Read by whatever checks or runs it.
export const project = new Map<string, string>()

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => list.some((x) => x === v)

function toPreset(raw: unknown): Preset {
  if (!isRecord(raw) || !isOneOf(GROUPS, raw['group']) || typeof raw['section'] !== 'string' || typeof raw['name'] !== 'string' || typeof raw['title'] !== 'string' || typeof raw['summary'] !== 'string' || !isRecord(raw['files'])) {
    throw new Error('presets.json: a preset has no group, section, name, title, summary or files')
  }
  const files: Record<string, string> = {}
  for (const [path, text] of Object.entries(raw['files'])) {
    if (typeof text !== 'string') throw new Error('presets.json: ' + raw['name'] + '/' + path + ' is not text')
    files[path] = text
  }
  const dialect = raw['dialect']
  if (dialect !== null && !isOneOf(DIALECTS, dialect)) throw new Error('presets.json: ' + raw['name'] + ' has the dialect ' + String(dialect))
  return { group: raw['group'], section: raw['section'], name: raw['name'], title: raw['title'], summary: raw['summary'], dialect, files }
}

// A page URL from the site folder (index.html's), which is three folders above this file in app/playground/src/.
const siteUrl = (path: string): string => new URL('../../../' + path, import.meta.url).href

const isTexts = (v: unknown): v is Record<string, string> => isRecord(v) && Object.values(v).every((x) => typeof x === 'string')

// A library loads once, at its first use; a failed load is tried again at the next use.
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let loaded: Promise<T> | undefined
  return () => {
    loaded ??= load().catch((e: unknown) => {
      loaded = undefined
      throw e
    })
    return loaded
  }
}

async function fetchText(path: string): Promise<string> {
  const response = await fetch(siteUrl(path))
  if (!response.ok) throw new Error(path + ': ' + String(response.status))
  return response.text()
}

// The checker's typings: the lib files and the package's own, the two texts of typings.json (one fetch: a static server that is asked for a hundred files at once resets connections).
const typings = once(async (): Promise<Map<string, string>> => {
  const manifest: unknown = JSON.parse(await fetchText('typings.json'))
  if (!isRecord(manifest) || !isTexts(manifest['lib']) || !isTexts(manifest['package'])) throw new Error('typings.json has no lib and package texts')
  return typingsOf(manifest['lib'], manifest['package'])
})

const typescript = once((): Promise<typeof ts> => new Promise((resolve, reject) => {
  const script = document.createElement('script')
  script.src = siteUrl('typescript/typescript.js')
  script.onload = () => { resolve(window.ts) }
  script.onerror = () => { reject(new Error('typescript/typescript.js did not load')) }
  document.head.append(script)
}))

// What each library's module is said to hold (the guard reads each member that the page calls; the packages' own types are not part of this build).
const holdsSqlite = (m: unknown): m is { readonly default: () => Promise<Sqlite3Static> } => typeof m === 'object' && m !== null && 'default' in m && typeof m.default === 'function'
const holdsPglite = (m: unknown): m is { readonly PGlite: { create(): Promise<PgliteProtocol> } } =>
  typeof m === 'object' && m !== null && 'PGlite' in m && typeof m.PGlite === 'function' && 'create' in m.PGlite && typeof m.PGlite.create === 'function'

const sqlite3 = once(async (): Promise<Sqlite3Static> => {
  const module: unknown = await import(siteUrl('sqlite-wasm/index.mjs'))
  if (!holdsSqlite(module)) throw new Error('sqlite-wasm/index.mjs has no default export')
  return module.default()
})

const pglite = once(async (): Promise<PgliteProtocol> => {
  const module: unknown = await import(siteUrl('pglite/index.js'))
  if (!holdsPglite(module)) throw new Error('pglite/index.js has no PGlite.create')
  return module.PGlite.create()
})

const doors: Doors = {
  sqlite: async () => wasmSqlite(await sqlite3()),
  postgres: async (entropy) => pgliteDoor(await pglite(), entropy),
}

// What a run of the queue does, from the least to the most: `check` (the pull's lock is dropped), `pull` (the lock is kept), `run` (a pull and then a Run of the project). Two requests that
// wait for one run make the greater: a pull is not lost to a check, nor a Run to a pull.
type Mode = 'check' | 'pull' | 'run'
const MODES: Readonly<Record<Mode, { readonly lock: Lock; readonly rank: number; readonly busy: string }>> = {
  check: { lock: 'held', rank: 0, busy: 'Checking…' },
  pull: { lock: 'fresh', rank: 1, busy: 'Pulling…' },
  run: { lock: 'fresh', rank: 2, busy: 'Running…' },
}
const stronger = (a: Mode, b: Mode): Mode => (MODES[a].rank >= MODES[b].rank ? a : b)

const PRESET_HASH = '#preset='
const keyOf = (preset: Preset): string => preset.group + '/' + preset.name // the hash of a preset after PRESET_HASH, and its folder under examples/
const DEBOUNCE_MS = 400
const OWNER = 'hyper-sql' // the owner of the markers

function element<T extends HTMLElement>(id: string, kind: new () => T): T {
  const found = document.getElementById(id)
  if (!(found instanceof kind)) throw new Error('the page has no #' + id)
  return found
}

// The file order: the files a reader edits first (the schema, the queries, the program), then the rest (tsconfig.json, sql.lock, expected.txt, ...); in each part by folder, then by path.
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1)
const rank = (path: string): number => path === 'schema.sql' ? 0 : path.endsWith('.sql') ? 1 : path === MAIN ? 2 : 3
const byFile = (a: string, b: string): number => rank(a) - rank(b) || folderOf(a).localeCompare(folderOf(b)) || a.localeCompare(b)

const LANGUAGES = new Map([['sql', 'sql'], ['ts', 'typescript'], ['json', 'json']])
const languageOf = (path: string): string => LANGUAGES.get(path.slice(path.lastIndexOf('.') + 1)) ?? 'plaintext'

function loadMonaco(): Promise<typeof Monaco> {
  return new Promise((resolve, reject) => {
    window.require.config({ paths: { vs: 'monaco/vs' } })
    window.require(['vs/editor/editor.main'], resolve, reject)
  })
}

async function main(): Promise<void> {
  const dialectChoice = element('dialect', HTMLElement)
  const tabBar = element('files', HTMLElement)
  const status = element('status', HTMLElement)
  const pullButton = element('pull', HTMLButtonElement)
  const runButton = element('run', HTMLButtonElement)
  const chip = element('chip', HTMLElement)
  const summary = element('summary', HTMLElement)
  const folder = element('folder', HTMLElement)
  const note = element('note', HTMLElement)
  const panel = element('panel', HTMLElement)
  const output = element('output', HTMLElement)
  const tabs = {
    problems: { name: 'Problems', button: element('tab-problems', HTMLButtonElement), pane: panel },
    output: { name: 'Output', button: element('tab-output', HTMLButtonElement), pane: output },
  }
  try {
    const raw: unknown = await (await fetch('presets.json')).json()
    if (!Array.isArray(raw)) throw new Error('presets.json is not a list')
    const presets = raw.map(toPreset)
    const monaco = await loadMonaco()
    for (const defaults of [monaco.typescript.typescriptDefaults, monaco.typescript.javascriptDefaults]) {
      defaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: true, noSuggestionDiagnostics: true })
    }
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const themeOf = (): string => (dark.matches ? 'vs-dark' : 'vs')
    const editor = monaco.editor.create(element('editor', HTMLElement), { model: null, theme: themeOf(), automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false })
    dark.addEventListener('change', () => { monaco.editor.setTheme(themeOf()) })
    const models = new Map<string, Monaco.editor.ITextModel>()
    const views = new Map<string, Monaco.editor.ICodeEditorViewState | null>()
    const buttons = new Map<string, HTMLButtonElement>()
    const generated = new Set<string>() // the paths of the tabs of emitted modules: read-only, and not in `project`
    let open = ''
    let epoch = 0 // counts the loaded presets: a verdict of an earlier project is dropped
    let applying = false // a lock that a pull wrote is set into its tab: that is no edit

    const show = (path: string): void => {
      const model = models.get(path)
      if (model === undefined) return
      views.set(open, editor.saveViewState())
      open = path
      editor.setModel(model)
      editor.updateOptions({ readOnly: generated.has(path) })
      editor.restoreViewState(views.get(path) ?? null)
      editor.focus()
      for (const tab of tabBar.querySelectorAll('button')) tab.classList.toggle('active', tab.dataset['path'] === path)
    }

    // The file tree: the project's files, then the emitted modules, each part under its heading in file order, and a subfolder's files under the folder's name.
    const tabOrder = (): string[] => [...buttons.keys()].sort((a, b) => Number(generated.has(a)) - Number(generated.has(b)) || byFile(a, b))
    const label = (kind: 'h3' | 'div', text: string): HTMLElement => {
      const row = document.createElement(kind)
      row.textContent = text
      return row
    }
    const layout = (): void => {
      const rows: HTMLElement[] = []
      let heading = ''
      let folder = ''
      for (const path of tabOrder()) {
        const button = buttons.get(path)
        if (button === undefined) continue
        const part = generated.has(path) ? 'Generated (read-only)' : 'Project'
        if (part !== heading) { rows.push(label('h3', part)); heading = part; folder = '' }
        if (folderOf(path) !== folder) { folder = folderOf(path); if (folder !== '') rows.push(label('div', folder)) } // a file of the project folder after a subfolder's files needs no label: it is not indented
        rows.push(button)
      }
      tabBar.replaceChildren(...rows)
    }

    const makeTab = (path: string, text: string): Monaco.editor.ITextModel => {
      const model = monaco.editor.createModel(text, languageOf(path), monaco.Uri.file('/' + path))
      models.set(path, model)
      const tab = document.createElement('button')
      tab.textContent = path.slice(folderOf(path).length)
      tab.title = path
      tab.classList.toggle('nested', folderOf(path) !== '')
      tab.dataset['path'] = path
      tab.classList.toggle('generated', generated.has(path))
      tab.addEventListener('click', () => { show(path) })
      buttons.set(path, tab)
      return model
    }

    const addTab = (path: string, text: string): void => {
      const model = makeTab(path, text)
      project.set(path, text)
      model.onDidChangeContent(() => {
        if (applying) return
        project.set(path, model.getValue())
        if (path.endsWith('.sql')) schedule('pull')
        else schedule('check')
      })
      layout()
    }

    // The emitted modules of the last check are the generated tabs: one that is gone is removed, the others are set to the new text.
    const showGenerated = (modules: ReadonlyMap<string, string>): void => {
      for (const path of [...generated].filter((p) => !modules.has(p))) {
        models.get(path)?.dispose()
        models.delete(path)
        views.delete(path)
        buttons.get(path)?.remove()
        buttons.delete(path)
        generated.delete(path)
        if (open === path) open = ''
      }
      for (const [path, text] of modules) {
        const model = models.get(path)
        if (model === undefined) {
          generated.add(path)
          makeTab(path, text)
        } else if (model.getValue() !== text) model.setValue(text)
      }
      layout()
      const [first] = tabOrder()
      if (open === '' && first !== undefined) show(first)
    }

    // The markers of the files, at their places, and on each file's row of the tree the count of its errors; a file with none has none.
    const mark = (places: readonly Place[]): void => {
      for (const [path, model] of models) {
        const here = places.filter((p) => p.file === path)
        monaco.editor.setModelMarkers(model, OWNER, here.map((p) => ({
          severity: monaco.MarkerSeverity.Error,
          message: p.message,
          startLineNumber: p.line,
          startColumn: p.column,
          endLineNumber: p.line,
          endColumn: model.getWordAtPosition({ lineNumber: p.line, column: p.column })?.endColumn ?? model.getLineMaxColumn(p.line),
        })))
        const row = buttons.get(path)
        if (row === undefined) continue
        if (here.length === 0) delete row.dataset['errors']
        else row.dataset['errors'] = String(here.length)
      }
    }
    // The mark of a step on a file's row: the lock that Pull wrote, the program that Run ran (ok or failed); none clears it.
    const state = (path: string, mark: 'pulled' | 'ran' | 'failed' | undefined): void => {
      const row = buttons.get(path)
      if (row === undefined) return
      if (mark === undefined) delete row.dataset['state']
      else row.dataset['state'] = mark
    }

    // The two tabs of the bottom panel, each with its count in its label (none before it has one), and the status chip: the mode that is working, else the problems that the last check found.
    const showTab = (key: keyof typeof tabs): void => {
      for (const tab of Object.values(tabs)) {
        const on = tab === tabs[key]
        tab.pane.hidden = !on
        tab.button.setAttribute('aria-pressed', String(on))
      }
    }
    const count = (key: keyof typeof tabs, n: number | undefined): void => {
      tabs[key].button.textContent = n === undefined ? tabs[key].name : tabs[key].name + ' ' + String(n)
    }
    let working: Mode | undefined
    let problems = 0
    const refreshChip = (): void => {
      chip.dataset['kind'] = working !== undefined ? 'busy' : problems === 0 ? 'ok' : 'bad'
      chip.textContent = working !== undefined ? MODES[working].busy : problems === 0 ? 'No problems' : String(problems) + (problems === 1 ? ' problem' : ' problems')
    }
    const showProblems = (lines: readonly string[]): void => {
      panel.textContent = lines.length === 0 ? 'No problems.' : lines.join('\n')
      problems = lines.length
      count('problems', problems)
      refreshChip()
    }

    // The verdict of a run in the panel and the markers. The lock of a pull that is kept goes into the project and its tab.
    const render = (verdict: Verdict, mode: Mode): void => {
      showProblems(linesOf(verdict))
      note.textContent = ''
      state(MAIN, undefined) // a Run mark is of the files that the run read; a new check ends it, and a Run sets it again
      if (verdict.kind === 'checked' && MODES[mode].lock === 'fresh') {
        note.textContent = verdict.lock.path + ' written: ' + String(verdict.tables) + ' tables, ' + String(verdict.statements) + ' statements'
        const model = models.get(verdict.lock.path)
        if (model === undefined) addTab(verdict.lock.path, verdict.lock.text)
        else {
          project.set(verdict.lock.path, verdict.lock.text)
          applying = true
          model.setValue(verdict.lock.text)
          applying = false
        }
        state(verdict.lock.path, 'pulled')
      }
      const checked = verdict.kind === 'checked' && verdict.result.kind === 'checked' ? verdict.result : undefined
      if (checked !== undefined) showGenerated(checked.generated) // a check that is refused (an edit half made) leaves the modules of the last one
      mark(placesOf(verdict, new Set(project.keys())))
    }

    // The runs are one at a time (PGlite is one instance), and the newest request wins: a request that comes during a run waits, and the greater of two waiting requests is the one that runs (Mode).
    let queued: Mode | undefined
    let running = false
    const request = (mode: Mode): void => {
      queued = queued === undefined ? mode : stronger(queued, mode)
      if (!running) void drain()
    }
    const drain = async (): Promise<void> => {
      running = true
      try {
        for (let mode = queued; mode !== undefined; mode = queued) {
          queued = undefined
          working = mode
          refreshChip()
          const loaded = epoch
          try {
            const tsModule = await typescript()
            const libs = await typings()
            const source = new Map(project) // the files that the check read are the files that a Run runs
            const verdict = await pullThenCheck(tsModule, source, libs, doors, MODES[mode].lock)
            if (loaded !== epoch) continue
            render(verdict, mode)
            if (mode !== 'run') continue
            output.textContent = 'Running...'
            count('output', undefined)
            const ran = await runProgram(tsModule, source, verdict, doors, library)
            if (loaded !== epoch) continue
            output.textContent = ran.kind === 'failed' ? ran.message : ran.lines.length === 0 ? '(the program printed no lines)' : ran.lines.join('\n')
            count('output', ran.kind === 'failed' ? undefined : ran.lines.length)
            state(MAIN, ran.kind === 'failed' ? 'failed' : 'ran')
          } catch (e) {
            if (loaded === epoch) {
              showProblems(['The pull or the check failed: ' + String(e)])
              output.textContent = ''
              count('output', undefined)
              note.textContent = ''
              mark([])
            }
          }
        }
      } finally {
        running = false
        working = undefined
        refreshChip()
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let wanted: Mode = 'check'
    const stopTimer = (): void => {
      clearTimeout(timer)
      wanted = 'check'
    }
    function schedule(mode: Mode): void {
      wanted = stronger(wanted, mode)
      clearTimeout(timer)
      timer = setTimeout(() => {
        const due = wanted
        wanted = 'check'
        request(due)
      }, DEBOUNCE_MS)
    }

    const load = (preset: Preset): void => {
      epoch++
      stopTimer()
      queued = undefined
      for (const model of models.values()) model.dispose()
      models.clear()
      views.clear()
      project.clear()
      buttons.clear()
      generated.clear()
      for (const [path, text] of Object.entries(preset.files)) addTab(path, text)
      open = ''
      const [first] = tabOrder()
      if (first !== undefined) show(first)
      note.textContent = ''
      panel.textContent = ''
      problems = 0
      count('problems', undefined)
      output.textContent = ''
      count('output', undefined)
      working = 'check'
      refreshChip()
      request('check')
    }

    // The dialect choice: the buttons of a segmented control. A click picks the example of the same name in that dialect, else the dialect's first preset (as the page opens it), unless the open
    // preset is already of that dialect; picking a preset that names a dialect shows it and the dialect's examples in the picker (an error folder whose error is its options names none and
    // leaves both).
    let current: Preset | undefined // the open preset
    let shownDialect: Dialect = DIALECTS[0]
    const dialectButtons = new Map<Dialect, HTMLButtonElement>()
    const choose = (preset: Preset | undefined): void => {
      if (preset !== undefined) location.hash = PRESET_HASH + keyOf(preset)
    }
    for (const name of DIALECTS) {
      const choice = document.createElement('button')
      choice.type = 'button'
      choice.textContent = DIALECT_LABELS[name]
      choice.addEventListener('click', () => {
        if (name !== current?.dialect) choose(presets.find((p) => p.group === name && p.name === current?.name) ?? presets.find((p) => p.group === name))
      })
      dialectButtons.set(name, choice)
    }
    dialectChoice.append(...dialectButtons.values())
    const showDialect = (name: Dialect): void => {
      for (const [other, choice] of dialectButtons) choice.setAttribute('aria-pressed', String(other === name))
    }
    const showPicked = mountPicker({
      button: element('picker', HTMLButtonElement),
      prev: element('prev', HTMLButtonElement),
      next: element('next', HTMLButtonElement),
      panel: element('picker-panel', HTMLElement),
      search: element('picker-search', HTMLInputElement),
      list: element('picker-list', HTMLElement),
    }, presets.map((p) => ({ section: p.section, title: p.title, summary: isErrorGroup(p.group) ? '' : p.summary, folder: keyOf(p), shownIn: isErrorGroup(p.group) ? null : p.dialect })), (index) => { choose(presets[index]) })
    const pick = (preset: Preset | undefined): void => {
      if (preset === undefined) return
      current = preset
      if (preset.dialect !== null) shownDialect = preset.dialect
      showDialect(shownDialect)
      showPicked(presets.indexOf(preset), shownDialect)
      summary.textContent = preset.summary
      summary.title = preset.summary
      folder.textContent = 'examples/' + keyOf(preset)
      if (isErrorGroup(preset.group)) showTab('problems')
      load(preset)
    }
    pullButton.addEventListener('click', () => {
      stopTimer()
      request('pull')
    })
    runButton.addEventListener('click', () => {
      stopTimer()
      showTab('output')
      request('run')
    })
    tabs.problems.button.addEventListener('click', () => { showTab('problems') })
    tabs.output.button.addEventListener('click', () => { showTab('output') })
    // `#preset=<group>/<name>` opens a preset, on load and when the hash changes (a link of the docs). A hash that names none shows a status line; on load the default preset is picked then.
    const fromHash = (fallback: Preset | undefined): void => {
      const key = location.hash.startsWith(PRESET_HASH) ? location.hash.slice(PRESET_HASH.length) : undefined
      const named = key === undefined ? undefined : presets.find((p) => keyOf(p) === key)
      status.textContent = key !== undefined && named === undefined ? 'No preset named ' + key + '.' : ''
      pick(named ?? fallback)
    }
    window.addEventListener('hashchange', () => { fromHash(undefined) })
    showTab('problems')
    fromHash(presets.find((p) => p.group === DIALECTS[0]))
  } catch (e) {
    status.textContent = 'The page failed to load: ' + String(e)
    chip.dataset['kind'] = 'bad'
    chip.textContent = 'Failed to load'
  }
}

await main()
