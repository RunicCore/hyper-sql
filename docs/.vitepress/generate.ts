import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { TOPICS, entryOf, errorTitleOf } from '../../scripts/example-catalog.js';
import { isPresetFolder } from '../../scripts/site.js';

// The lists and tables that the pages include (docs/guide and docs/reference). Their facts live elsewhere, so they are written at each start of VitePress and never kept in git:
// the folders of examples/ and the tables and sections of the files in skills/hyper-sql/references/.
export const GENERATED_DIR = 'docs/.vitepress/generated';
const REFERENCES = 'skills/hyper-sql/references/';

// A link into the playground. The playground is not a page of this site, so the link opens outside the router (target="_self"), and VitePress then leaves its href as written: no base is added. It is relative,
// so any base works, and the pages that include a list (docs/guide, docs/reference) are one folder deep.
const presetTarget = (group: string, name: string): string => `(../playground/#preset=${group}/${name}){target="_self"}`;
const presetLink = (text: string, group: string, name: string): string => `[${text}]${presetTarget(group, name)}`;

// The groups of examples/ that the list shows: the examples by the topics of scripts/example-catalog.js, each with a link for each dialect that has it, then the TypeScript errors.
// The folders of `errors` are on the Errors page, one for each message.
const DIALECTS: ReadonlyArray<readonly [string, string]> = [['sqlite', 'SQLite'], ['postgres', 'Postgres']];
const TYPE_ERRORS = 'type-errors';
const ERRORS_GROUP = 'errors';

const subdirs = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort();

function examplesFragment(root: string): string {
  const folders = subdirs(path.join(root, 'examples')).flatMap(group => subdirs(path.join(root, 'examples', group)).map(name => ({ group, name })));
  const presets = folders.filter(f => isPresetFolder(`examples/${f.group}/${f.name}`));
  const has = (group: string, name: string): boolean => presets.some(f => f.group === group && f.name === name);
  for (const { group, name } of presets) {
    if (DIALECTS.some(([g]) => g === group)) entryOf(group, name);
    else if (group !== TYPE_ERRORS && group !== ERRORS_GROUP) throw new Error(`examples/${group} has presets but no place in docs/.vitepress/generate.ts`);
  }
  const topics = TOPICS.map(([topic, rows]) => {
    const lines = rows.flatMap(([name, title, summary]) => {
      const links = DIALECTS.filter(([group]) => has(group, name)).map(([group, label]) => presetLink(label, group, name));
      return links.length === 0 ? [] : [`| ${title} | ${summary} | ${links.join(' · ')} |`];
    });
    return `### ${topic}\n\n| Example | What it shows | Open |\n|---|---|---|\n${lines.join('\n')}`;
  });
  const typeErrors = presets.filter(f => f.group === TYPE_ERRORS).map(({ name }) => `- ${presetLink(errorTitleOf(TYPE_ERRORS, name), TYPE_ERRORS, name)}`);
  const host = folders.filter(f => !presets.includes(f)).map(f => `- \`examples/${f.group}/${f.name}/\``);
  return `${topics.join('\n\n')}\n\n### TypeScript errors in main.ts\n\n${typeErrors.join('\n')}\n\n### Host examples\n\nThese examples rely on Node modules (such as \`node:fs\` or \`pg\`), so they run locally rather than in the browser playground:\n\n${host.join('\n')}\n`;
}

// A message may name a placeholder as `<type>` outside a code span; markdown would read it as an HTML tag. Fenced code blocks and inline code spans keep their `<`.
const escaped = (markdown: string): string =>
  markdown.replace(/```[\s\S]*?```|`[^`\n]+`|</g, (m) => (m === '<' ? '&lt;' : m));

// Text of a skill file as a page fragment. A link into examples/ (a folder's README or main.ts) becomes the folder's preset; any other link target must be an anchor or a web address, since a path
// of the repository is not a page of the site and would 404. The text is kept out of Vue's template syntax (v-pre).
function fragment(markdown: string, from: string): string {
  const text = escaped(markdown).replace(
    /\]\(\.\.\/\.\.\/\.\.\/examples\/([\w-]+)\/([\w-]+)\/(?:README\.md|main\.ts)\)/g,
    (_, group: string, name: string) => {
      if (!isPresetFolder(`examples/${group}/${name}`)) throw new Error(`${from} links examples/${group}/${name}, which has no playground preset`);
      return `]${presetTarget(group, name)}`;
    },
  );
  const stray = /\]\((?!#|https?:\/\/|\.\.\/playground\/)[^)]*\)/.exec(text);
  if (stray !== null) throw new Error(`${from} has a link that no page of the site maps: ${stray[0]}`);
  return `::: v-pre\n${text.trim()}\n:::\n`;
}

const read = (root: string, file: string): string => readFileSync(path.join(root, file), 'utf8');

// The sections of problems.md, from the first `## `.
function errorsFragment(root: string): string {
  const file = `${REFERENCES}problems.md`;
  const text = read(root, file);
  const start = text.indexOf('\n## ');
  if (start < 0) throw new Error(`${file} has no section`);
  return fragment(text.slice(start + 1), file);
}

// What a page takes of a section of a skill file: its text under the heading, or only its table.
type Part = 'text' | 'table';
const SECTIONS: readonly { readonly out: string; readonly source: string; readonly heading: string; readonly part: Part }[] = [
  { out: 'annotations', source: 'files.md', heading: 'Annotations', part: 'table' },
  { out: 'marks', source: 'files.md', heading: 'Dynamic parts', part: 'table' },
  { out: 'options', source: 'types-and-options.md', heading: 'Options', part: 'text' },
  { out: 'type-map', source: 'types-and-options.md', heading: 'Default type map', part: 'table' },
  { out: 'type-options', source: 'types-and-options.md', heading: 'Options that change a type', part: 'text' },
  { out: 'type-annotations', source: 'types-and-options.md', heading: '@type annotations in schema.sql', part: 'text' },
  { out: 'type-arrays', source: 'types-and-options.md', heading: 'Arrays', part: 'text' },
];

function sectionFragment(markdown: string, file: string, heading: string, part: Part): string {
  const at = `\n## ${heading}\n`;
  const start = `\n${markdown}`.indexOf(at);
  if (start < 0) throw new Error(`${file} has no section "${heading}"`);
  const body = `\n${markdown}`.slice(start + at.length).split('\n## ')[0] ?? '';
  const lines = part === 'table' ? body.split('\n').filter(line => line.startsWith('|')) : [body];
  if (lines.length === 0) throw new Error(`${file}: the section "${heading}" has no table`);
  return fragment(lines.join('\n'), file);
}

export function writeGeneratedPages(root: string): void {
  const dir = path.join(root, GENERATED_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'examples.md'), examplesFragment(root));
  writeFileSync(path.join(dir, 'errors.md'), errorsFragment(root));
  for (const { out, source, heading, part } of SECTIONS) writeFileSync(path.join(dir, `${out}.md`), sectionFragment(read(root, REFERENCES + source), REFERENCES + source, heading, part));
}
