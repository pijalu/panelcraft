// SPDX-License-Identifier: GPL-3.0-only
// Shared selection policy for route/layout reset (bugs.md, ADR 0007). Pure so
// the canvas context menu and the hamburger menu adapters compute identical
// enablement from one selection model.
import { describe, expect, it } from 'vitest';
import { routeResetTarget, subdiagramOwner } from './commandPolicy';
import { parsePDL } from '../engine/format/parser';

describe('route reset selection policy', () => {
  it('no selection → reset all routes', () => {
    expect(routeResetTarget({ objects: [], links: [] })).toEqual({ kind: 'all' });
  });

  it('exactly one selected connection → reset that route', () => {
    expect(routeResetTarget({ objects: [], links: ['L1'] })).toEqual({ kind: 'one', linkId: 'L1' });
  });

  it('object, mixed or multiple-link selections disable route reset', () => {
    expect(routeResetTarget({ objects: ['a'], links: [] }).kind).toBe('off');
    expect(routeResetTarget({ objects: ['a'], links: ['L1'] }).kind).toBe('off');
    expect(routeResetTarget({ objects: [], links: ['L1', 'L2'] }).kind).toBe('off');
  });
});

describe('new sub-diagram selection policy', () => {
  const doc = (src: string) => {
    const parsed = parsePDL(`pcd 1.0\n${src}\n`).doc;
    if (parsed === null) throw new Error('fixture did not parse');
    return parsed;
  };
  const plain = doc('system api "API"\ncontainer db "DB"');

  it('names the one selected element that owns no sub-diagram yet', () => {
    expect(subdiagramOwner(plain, { objects: ['api'], links: [] })).toBe('api');
    // Any kind may own one: what a shape holds is an authoring choice.
    expect(subdiagramOwner(plain, { objects: ['db'], links: [] })).toBe('db');
  });

  it('offers nothing without exactly one element', () => {
    expect(subdiagramOwner(plain, { objects: [], links: [] })).toBeNull();
    expect(subdiagramOwner(plain, { objects: ['api', 'db'], links: [] })).toBeNull();
    expect(subdiagramOwner(plain, { objects: ['api'], links: ['l1'] })).toBeNull();
    expect(subdiagramOwner(null, { objects: ['api'], links: [] })).toBeNull();
  });

  it('offers nothing for an element that already owns a drawing', () => {
    // The command starts a drawing; a second run would replace the author's work.
    const owned = doc('system api "API" {\n  drilldown embedded "api.pcd" {\n    pcd 1.0\n  }\n}');
    expect(subdiagramOwner(owned, { objects: ['api'], links: [] })).toBeNull();
  });
});
