// SPDX-License-Identifier: GPL-3.0-only
// A container (or component) that holds the elements it is made of is a
// boundary, not just an element (FILE-FORMAT §3.4). This is the reported case:
// an author drew a person and a system, then put a container around them, and
// nothing was grouped. The list now survives load, the canvas and save.
import { describe, expect, it } from 'vitest';
import { parsePDL } from '../engine/format/parser';
import { printDoc } from '../engine/format/printer';
import { applyCanvasState } from '../engine/model/merge';
import { validateDoc } from '../engine/model/validate';
import { pcdToState } from './workspace';

const AROUND = `pcd 1.0

person o1 "Person 1"
system o2 "System 1"
container o3 "Container 1" {
  contains o1 o2
  size 388 266
  z -1
}

position o1 (188, 46)
position o2 (344, 184)
position o3 (148, 22)
`;

describe('a container that holds its contents (§3.4)', () => {
  it('reaches the canvas as membership, not as an inert attribute', () => {
    const state = pcdToState(AROUND);
    const container = state.objects.find((o) => o.id === 'o3');
    expect(container?.kind).toBe('container');
    expect(container?.contains).toEqual(['o1', 'o2']);
    // Geometry is the author's, not the kind default.
    expect(container?.w).toBe(388);
    expect(container?.h).toBe(266);
  });

  it('survives a canvas save unchanged', () => {
    const doc = parsePDL(AROUND).doc;
    expect(doc).not.toBeNull();
    expect(printDoc(applyCanvasState(doc as NonNullable<typeof doc>, pcdToState(AROUND)))).toBe(AROUND);
  });

  it('reports a contains list on a kind that cannot hold members (§3.4, P227)', () => {
    const stray = 'pcd 1.0\n\nperson p "P" {\n  contains s\n}\nsystem s "S"\n\np -> s : "uses"\n';
    const doc = parsePDL(stray).doc;
    expect(doc).not.toBeNull();
    const codes = validateDoc(doc as NonNullable<typeof doc>).map((d) => d.code);
    expect(codes).toContain('P227');
  });
});
