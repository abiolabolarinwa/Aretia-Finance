import { describe, expect, it } from 'vitest';
import { addPreloads, preloadList, staticImports } from './modulePreload.mjs';

describe('modulePreload', () => {
  it('finds static imports but not dynamic ones', () => {
    const code = 'import{a as b}from"./x.js";import"./y.js";export*from"../z.js";const q=()=>import("./lazy.js");';
    expect(staticImports(code).sort()).toEqual(['../z.js', './x.js', './y.js']);
  });

  it('follows imports all the way down, once each', () => {
    const files: Record<string, string> = {
      '/_astro/entry.js': 'import"./a.js";import{x}from"./b.js";',
      '/_astro/a.js': 'import"./b.js";import"./c.js";',
      '/_astro/b.js': 'export const x=1;',
      '/_astro/c.js': 'const l=()=>import("./d.js");',
    };
    expect(preloadList(['/_astro/entry.js'], (f: string) => files[f] ?? null)).toEqual(['/_astro/a.js', '/_astro/b.js', '/_astro/c.js']);
  });

  it('adds links before </head> and leaves pages without module scripts alone', () => {
    const read = (f: string) => (f === '/_astro/e.js' ? 'import"./f.js";' : '');
    const html = '<html><head><title>t</title></head><body><script type="module" src="/_astro/e.js"></script></body></html>';
    expect(addPreloads(html, read)).toContain('<link rel="modulepreload" href="/_astro/f.js"></head>');
    const plain = '<html><head></head><body></body></html>';
    expect(addPreloads(plain, read)).toBe(plain);
  });
});
