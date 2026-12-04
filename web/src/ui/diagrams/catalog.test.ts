// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { buildCatalog, filterCatalog, isDiagramPath, type CatalogSources } from './catalog';

function sources(files: Record<string, string>): CatalogSources & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    list: () => Object.keys(files),
    read: (path) => {
      reads.push(path);
      return files[path] ?? null;
    },
  };
}

const CHECKOUT = `pcd 1.0

system shop "Shop"
system pay "Payments"

shop -> pay : "charges"
`;

describe('buildCatalog', () => {
  it('lists only .pcd files, ordered by title then path', () => {
    const catalog = buildCatalog(sources({
      'zeta.pcd': CHECKOUT,
      'notes.md': 'not a drawing',
      'flows/checkout.pcd': CHECKOUT,
      'alpha.pcd': CHECKOUT,
    }));
    expect(catalog.map((e) => e.path)).toEqual(['alpha.pcd', 'flows/checkout.pcd', 'zeta.pcd']);
    expect(catalog[1]).toMatchObject({ title: 'checkout', folder: 'flows' });
  });

  it('reports a file that does not parse instead of dropping it', () => {
    const catalog = buildCatalog(sources({ 'broken.pcd': 'pcd 1.0\nsystem\n' }));
    expect(catalog).toHaveLength(1);
    expect(catalog[0]?.invalid).toMatch(/E\d+ at \d+:\d+/);
  });

  it('counts the objects a card would draw', () => {
    const [entry] = buildCatalog(sources({ 'x.pcd': CHECKOUT }));
    expect(entry?.objectCount).toBe(2);
    // An untouched file is a blank document, not a broken one, and holds nothing.
    expect(buildCatalog(sources({ 'empty.pcd': '' }))[0]).toMatchObject({ invalid: null, objectCount: 0 });
  });

  it('keys a picture by its own content', () => {
    const a = buildCatalog(sources({ 'x.pcd': CHECKOUT }))[0];
    const b = buildCatalog(sources({ 'x.pcd': `${CHECKOUT}\nsystem extra "Extra"\n` }))[0];
    expect(a?.key).toBe(buildCatalog(sources({ 'x.pcd': CHECKOUT }))[0]?.key);
    expect(a?.key).not.toBe(b?.key);
  });

  it('keys a picture by the imports it reaches, not just its own text', () => {
    const base = `pcd 1.0\nimport shared as "shared.pcd"\n\nsystem a "A"\n`;
    const withShared = (shared: string): string | undefined =>
      buildCatalog(sources({ 'main.pcd': base, 'shared.pcd': shared }))[0]?.key;
    expect(withShared('pcd 1.0\nsystem s "S"\n')).not.toBe(withShared('pcd 1.0\nsystem s "S2"\n'));
  });

  it('survives an import that points at a missing file, and at a cycle', () => {
    const missing = buildCatalog(sources({ 'main.pcd': `pcd 1.0\nimport x as "gone.pcd"\n` }));
    expect(missing).toHaveLength(1);
    const cyclic = buildCatalog(sources({
      'a.pcd': `pcd 1.0\nimport b as "b.pcd"\n`,
      'b.pcd': `pcd 1.0\nimport a as "a.pcd"\n`,
    }));
    expect(cyclic.map((e) => e.path)).toEqual(['a.pcd', 'b.pcd']);
  });
});

describe('filterCatalog', () => {
  const entries = () => buildCatalog(sources({
    'checkout.pcd': CHECKOUT,
    'flows/api.pcd': CHECKOUT,
    'warehouse.pcd': CHECKOUT,
  }));

  it('returns everything for an empty or whitespace query', () => {
    expect(filterCatalog(entries(), '')).toHaveLength(3);
    expect(filterCatalog(entries(), '   ')).toHaveLength(3);
  });

  it('matches name and folder case-insensitively, in any word order', () => {
    expect(filterCatalog(entries(), 'CHECK').map((e) => e.path)).toEqual(['checkout.pcd']);
    expect(filterCatalog(entries(), 'api flows').map((e) => e.path)).toEqual(['flows/api.pcd']);
    expect(filterCatalog(entries(), 'flows api').map((e) => e.path)).toEqual(['flows/api.pcd']);
  });

  it('returns nothing when a word matches nothing', () => {
    expect(filterCatalog(entries(), 'api warehouse')).toEqual([]);
  });
});

describe('isDiagramPath', () => {
  it('accepts .pcd in any case and nothing else', () => {
    expect(isDiagramPath('a.pcd')).toBe(true);
    expect(isDiagramPath('dir/a.PCD')).toBe(true);
    expect(isDiagramPath('a.mmd')).toBe(false);
    expect(isDiagramPath('pcd')).toBe(false);
  });
});
