// SPDX-License-Identifier: GPL-3.0-only
// Document icon operations (IR v9, §3.1): add/rename/remove must stay atomic and
// must never leave a reference pointing at nothing. These are the rules the
// management dialog relies on, so they are pinned here without any UI.
import { describe, expect, it } from 'vitest';
import {
  addIcon, addIconAndAssign, declarationProblem, handleProblem, iconHandleBase, iconInventory,
  iconUsageCount, iconUsages, removeIcon, renameIcon, replaceIcon, uniqueIconHandle,
} from './iconOps';
import type { Doc, IconDecl } from './types';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/></svg>';
const EVIL = '<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>';

const decl = (id: string, svg = SVG): IconDecl => ({
  id,
  mediaType: 'image/svg+xml',
  svg,
  pos: { line: 2, col: 1 },
});

const doc = (over: Partial<Doc> = {}): Doc => ({
  irVersion: 9,
  formatVersion: '1.0',
  icons: [],
  imports: [],
  objects: [],
  links: [],
  flows: [],
  ...over,
});

const withRefs = (): Doc => doc({
  icons: [decl('brand'), decl('spare')],
  objects: [
    { kind: 'system', id: 'a', icon: 'brand', pos: { line: 3, col: 1 } },
    { kind: 'system', id: 'b', style: { icon: 'brand' }, pos: { line: 4, col: 1 } },
    { kind: 'system', id: 'c', icon: 'cloud', style: { icon: 'brand' }, pos: { line: 5, col: 1 } },
  ],
});

describe('icon handles (§3.1)', () => {
  it('reserves the built-in namespace and the document’s own handles', () => {
    expect(handleProblem(doc(), 'brand')).toBeNull();
    expect(handleProblem(doc(), 'cloud')).toContain('built-in');
    expect(handleProblem(doc(), '1bad')).toContain('starting with a letter');
    expect(handleProblem(doc({ icons: [decl('brand')] }), 'brand')).toContain('already declared');
    // a rename may keep its own handle while ignoring itself
    expect(handleProblem(doc({ icons: [decl('brand')] }), 'brand', 'brand')).toBeNull();
  });

  it('refuses a payload that is unsafe or not SVG', () => {
    expect(declarationProblem(decl('ok'))).toBeNull();
    expect(declarationProblem(decl('evil', EVIL))).toContain('script');
    expect(declarationProblem({ ...decl('gif'), mediaType: 'image/gif' })).toContain('media type');
    expect(declarationProblem({ id: 'b64', mediaType: 'image/png', data: 'not base64', pos: { line: 1, col: 1 } }))
      .toContain('Base64');
  });

  it('accepts a raster only when its bytes match the declared type', () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const jpeg = '/9j/2Q==';
    const raster = (mediaType: string, data: string): IconDecl => ({ id: 'r', mediaType, data, pos: { line: 1, col: 1 } });
    expect(declarationProblem(raster('image/png', png))).toBeNull();
    expect(declarationProblem(raster('image/jpeg', jpeg))).toBeNull();
    expect(declarationProblem(raster('image/jpeg', png))).toContain('JPEG');
    expect(declarationProblem(raster('image/png', jpeg))).toContain('PNG');
  });

  it('adds, replaces and rejects duplicates', () => {
    const one = addIcon(doc(), decl('brand'));
    expect(one.icons.map((i) => i.id)).toEqual(['brand']);
    expect(() => addIcon(one, decl('brand'))).toThrow();
    expect(() => addIcon(one, decl('cloud'))).toThrow();
    const replaced = replaceIcon(one, decl('brand', EVIL.replace('<script>x</script>', '')));
    expect(replaced.icons[0]?.svg).not.toBe(one.icons[0]?.svg);
    expect(replaced.icons[0]?.pos).toEqual({ line: 2, col: 1 });
  });
});

describe('uniqueIconHandle', () => {
  it('slugifies a file name or label into a usable handle', () => {
    expect(iconHandleBase('Company logo (2024).png')).toBe('company-logo-2024');
    expect(iconHandleBase('3d-cube.svg')).toBe('d-cube');
    expect(iconHandleBase('  ')).toBe('icon');
    expect(iconHandleBase('x'.repeat(120)).length).toBe(64);
  });

  it('avoids built-ins and existing declarations, batch after batch', () => {
    let current = doc({ icons: [decl('brand')] });
    const taken: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const handle = uniqueIconHandle(current, 'brand');
      expect(handleProblem(current, handle)).toBeNull();
      taken.push(handle);
      current = addIcon(current, decl(handle));
    }
    expect(taken).toEqual(['brand2', 'brand3', 'brand4']);
    // a built-in name is never handed out, even with a clean document
    expect(uniqueIconHandle(doc(), 'cloud')).toBe('cloud2');
  });
});

describe('addIconAndAssign', () => {
  it('adds the declaration and points the objects at it in one transition', () => {
    const before = doc({
      objects: [
        { kind: 'system', id: 'a', pos: { line: 3, col: 1 } },
        { kind: 'system', id: 'b', style: { icon: 'cloud', fill: '#fff' }, pos: { line: 4, col: 1 } },
        { kind: 'system', id: 'c', pos: { line: 5, col: 1 } },
      ],
    });
    const res = addIconAndAssign(before, decl('shot'), ['b']);
    expect(res.handle).toBe('shot');
    expect(res.assigned).toEqual(['b']);
    expect(res.doc.icons.map((i) => i.id)).toEqual(['shot']);
    expect(res.doc.objects[1]?.icon).toBe('shot');
    // the stale override is cleared, and the rest of the style survives
    expect(res.doc.objects[1]?.style).toEqual({ fill: '#fff' });
    expect(res.doc.objects[0]?.icon).toBeUndefined();
    // the input document is never mutated (the caller's `before` is its undo)
    expect(before.icons).toEqual([]);
    expect(before.objects[1]?.icon).toBeUndefined();
  });

  it('refuses an unknown object or a taken handle without changing anything', () => {
    const before = doc({ objects: [{ kind: 'system', id: 'a', pos: { line: 3, col: 1 } }] });
    expect(() => addIconAndAssign(before, decl('shot'), ['nope'])).toThrow(/no object nope/);
    expect(() => addIconAndAssign(before, decl('cloud'), ['a'])).toThrow(/built-in/);
    expect(() => addIconAndAssign(before, decl('shot', EVIL), ['a'])).toThrow(/script/);
    expect(before.icons).toEqual([]);
  });
});

describe('renameIcon', () => {
  it('moves the handle and every reference in one transition', () => {
    const before = withRefs();
    const { doc: after, refs } = renameIcon(before, 'brand', 'logo');
    expect(refs).toBe(3);
    expect(after.icons.map((i) => i.id)).toEqual(['logo', 'spare']);
    expect(after.objects[0]?.icon).toBe('logo');
    expect(after.objects[1]?.style?.icon).toBe('logo');
    expect(after.objects[2]?.style?.icon).toBe('logo');
    // untouched references stay untouched
    expect(after.objects[2]?.icon).toBe('cloud');
    expect(iconUsages(after, 'brand').objects).toEqual([]);
    expect(iconUsageCount(iconUsages(after, 'logo'))).toBe(3);
  });

  it('refuses a target that is taken, built-in or malformed, leaving the doc alone', () => {
    const before = withRefs();
    expect(() => renameIcon(before, 'brand', 'cloud')).toThrow(/built-in/);
    expect(() => renameIcon(before, 'spare', 'brand')).toThrow(/already declared/);
    expect(() => renameIcon(before, 'brand', 'x y')).toThrow();
    expect(() => renameIcon(before, 'ghost', 'logo')).toThrow(/no icon/);
    expect(before.icons.map((i) => i.id)).toEqual(['brand', 'spare']);
  });
});

describe('removeIcon', () => {
  it('reports usages instead of deleting a referenced icon', () => {
    const res = removeIcon(withRefs(), 'brand');
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.refs).toBe(3);
    expect(res.usages.objects).toEqual(['a']);
    expect(res.usages.styleObjects).toEqual(['b', 'c']);
  });

  it('clears references only when the caller asks, and drops an emptied style block', () => {
    const res = removeIcon(withRefs(), 'brand', true);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.refs).toBe(3);
    expect(res.doc.icons.map((i) => i.id)).toEqual(['spare']);
    expect(res.doc.objects[0]?.icon).toBeUndefined();
    expect(res.doc.objects[1]?.style).toBeUndefined();
    expect(res.doc.objects[2]?.style).toBeUndefined();
    expect(iconUsageCount(iconUsages(res.doc, 'brand'))).toBe(0);
  });

  it('removes an unused icon without touching anything else', () => {
    const res = removeIcon(withRefs(), 'spare');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.refs).toBe(0);
    expect(res.doc.objects).toHaveLength(3);
  });
});

describe('iconInventory', () => {
  it('counts references per declared icon', () => {
    expect(iconInventory(withRefs())).toEqual([
      { decl: expect.objectContaining({ id: 'brand' }), refs: 3 },
      { decl: expect.objectContaining({ id: 'spare' }), refs: 0 },
    ]);
  });
});
