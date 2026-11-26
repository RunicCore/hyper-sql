import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitepress';
import { siteDir } from '../../scripts/site.js';
import { writeGeneratedPages } from './generate.js';
import { SIDEBAR } from './sidebar.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { version } = JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { version: string };

// The Errors, Examples, Options and Types pages include text that this writes from the skill files and the example folders.
writeGeneratedPages(root);

export default defineConfig({
  title: 'ExprtLabs hyper-sql',
  description: 'Typed SQL for TypeScript: write plain .sql files and get build-time type checking for SQLite and Postgres.',
  base: process.env.DOCS_BASE ?? '/hyper-sql/',
  outDir: siteDir,
  cacheDir: `${root}.cache/vitepress`,
  ignoreDeadLinks: false,
  themeConfig: {
    siteTitle: `hyper-sql v${version}`,
    outline: [2, 3],
    search: { provider: 'local' },
    // A `target` keeps VitePress's router from handling the click: the playground is a page of its own, loaded whole, under any base.
    nav: [{ text: 'Guide', link: '/guide/' }, { text: 'Reference', link: '/reference/errors' }, { text: 'Playground', link: '/playground/', target: '_self' }],
    sidebar: SIDEBAR,
    socialLinks: [{ icon: 'github', link: 'https://github.com/RunicCore/hyper-sql' }],
    footer: { message: 'Released under the MIT License.', copyright: 'Made by <a href="https://exprtlabs.ai">exprtlabs.ai</a>' },
  },
});
