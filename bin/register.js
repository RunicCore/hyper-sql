// Node module hook: `node --import @exprtlabs/hyper-sql/register app.ts` gives each `.sql` import its virtual TypeScript (the
// module that the content mapper would give, from the same transform), which Node strips of its types. The project is the
// nearest tsconfig.json above the file with a contentMappers entry for this package; its sql.lock must exist (hyper-sql pull).
// It runs the built tools (dist/, from `npm run build`) on the Node Host, and is a file of the tools outside the HyperTS strict build.
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { moduleOfFile } from '../dist/src/pull/virtual.js'
import { nodeHost } from './host.js'

const opened = new Map() // the projects of this process by folder: checking a lock reads every .sql file of the project, so it happens once, not for each module

registerHooks({
  load(url, context, nextLoad) {
    if (!url.startsWith('file:') || !url.endsWith('.sql')) return nextLoad(url, context)
    const made = moduleOfFile(nodeHost, opened, fileURLToPath(url).split('\\').join('/'))
    if (made.kind === 'refused') throw new Error(made.lines.join('\n'))
    return { format: 'module-typescript', shortCircuit: true, source: made.text }
  },
})
