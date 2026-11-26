import type { DefaultTheme } from 'vitepress';

export const SIDEBAR: DefaultTheme.SidebarItem[] = [
  { text: 'Getting started', items: [
    { text: 'How hyper-sql works', link: '/guide/' },
    { text: 'Quick start', link: '/guide/quick-start' },
  ] },
  { text: 'Writing queries', items: [
    { text: 'Query files and annotations', link: '/guide/query-files' },
    { text: 'Calling queries', link: '/guide/call-a-query' },
  ] },
  { text: 'Types & lock file', items: [
    { text: 'The lock file and hyper-sql pull', link: '/guide/lock-file' },
    { text: 'Types', link: '/guide/types' },
  ] },
  { text: 'Running your app', items: [
    { text: 'Runtime', link: '/guide/run-time' },
  ] },
  { text: 'Try it out', items: [
    { text: 'Examples', link: '/guide/examples' },
    { text: 'Playground', link: '/guide/playground' },
    { text: 'Agent skill', link: '/guide/agent-skill' },
  ] },
  { text: 'Reference', items: [
    { text: 'Errors', link: '/reference/errors' },
    { text: 'Options', link: '/reference/options' },
    { text: 'CLI', link: '/reference/cli' },
  ] },
];
