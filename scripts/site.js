// What the site build (`npm run site`) and its two halves share. VitePress writes the docs at the root of the folder (docs/.vitepress/config.ts), then scripts/playground.js writes the
// playground into its playground/ folder, so one folder holds the whole site.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The folder of the built site: dist/site, or the folder that DOCS_OUT_DIR names.
export const siteDir = resolve(process.env.DOCS_OUT_DIR ?? fileURLToPath(new URL('../dist/site', import.meta.url)))

// Does an example folder (examples/<group>/<name>) have a playground preset? examples/host/* does not: its folders import node modules, and the tab has none.
export const isPresetFolder = (dir) => dir.split('/')[1] !== 'host'
