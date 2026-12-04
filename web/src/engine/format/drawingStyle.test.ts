// SPDX-License-Identifier: GPL-3.0-only
// IR v15: optional document drawing-style declaration. An unavailable custom id
// is data, not a parse failure, and absence never canonicalises into Technical.
import { describe, expect, it } from 'vitest';
import { parsePDL } from './parser';
import { printDoc } from './printer';
import { serializeDoc } from '../model/serialize';
import { IR_VERSION } from '../model/types';

function parsed(source: string) {
  const result = parsePDL(source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(result.doc).not.toBeNull();
  return result.doc!;
}

describe('drawingStyle declaration (IR v15)', () => {
  it('keeps an absent declaration absent in canonical PDL and IR', () => {
    const source = 'pcd 1.0\ntitle "Plain"\ntheme dark\nsystem shop "Shop"\n';
    const doc = parsed(source);
    expect(IR_VERSION).toBe(16);
    expect(doc.drawingStyle).toBeUndefined();
    expect(printDoc(doc)).toBe('pcd 1.0\ntitle "Plain"\ntheme dark\n\nsystem shop "Shop"\n');
    expect(serializeDoc(doc)).not.toContain('drawingStyle');
  });

  it('round-trips built-in and unavailable custom ids without resolution', () => {
    for (const id of ['technical', 'hand-drawn', 'customer-pencil']) {
      const doc = parsed(`pcd 1.0\ntheme light\ndrawingStyle ${id}\nsystem shop "Shop"\n`);
      expect(doc.drawingStyle).toBe(id);
      expect(printDoc(doc)).toContain(`theme light\ndrawingStyle ${id}\n`);
      expect(JSON.parse(serializeDoc(doc)).drawingStyle).toBe(id);
    }
  });

  it('uses the fixed IR key order after theme', () => {
    const json = serializeDoc(parsed('pcd 1.0\ntheme dark\ndrawingStyle pencil\nsystem shop "Shop"\n'));
    expect(json.indexOf('"theme"')).toBeLessThan(json.indexOf('"drawingStyle"'));
    expect(json.indexOf('"drawingStyle"')).toBeLessThan(json.indexOf('"objects"'));
  });

  it('keeps the first duplicate and reports W100', () => {
    const result = parsePDL('pcd 1.0\ndrawingStyle hand-drawn\ndrawingStyle pencil\n');
    expect(result.doc?.drawingStyle).toBe('hand-drawn');
    expect(result.diagnostics.map((d) => d.code)).toEqual(['W100']);
    expect(printDoc(result.doc!)).toBe('pcd 1.0\ndrawingStyle hand-drawn\n');
  });

  it('rejects malformed identifiers instead of silently repairing them', () => {
    for (const declaration of ['drawingStyle "hand-drawn"', 'drawingStyle 1bad']) {
      const result = parsePDL(`pcd 1.0\n${declaration}\n`);
      expect(result.doc).toBeNull();
      expect(result.diagnostics.some((d) => d.severity === 'error')).toBe(true);
    }
  });

  it('scopes declarations to an embedded document', () => {
    const doc = parsed(`pcd 1.0
drawingStyle hand-drawn
system shop "Shop" {
  drilldown embedded "child.pcd" {
    pcd 1.0
    drawingStyle pencil
  }
}
`);
    expect(doc.drawingStyle).toBe('hand-drawn');
    const child = doc.objects[0]?.drilldown;
    expect(child?.kind === 'embedded' ? child.doc.drawingStyle : undefined).toBe('pencil');
  });
});
