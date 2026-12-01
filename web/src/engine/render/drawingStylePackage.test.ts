// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  DRAWING_STYLE_PACKAGE_LIMIT,
  DRAWING_STYLE_STORAGE_KEY,
  DrawingStylePackageError,
  parseDrawingStylePackage,
  readDrawingStylePackages,
  writeDrawingStylePackages,
} from './drawingStylePackage';
import { HAND_DRAWN_STYLE } from './drawingStyle';

const valid = () => ({
  schemaVersion: 1,
  id: 'pencil',
  name: 'Pencil',
  description: 'Local pencil strokes',
  primitives: Object.fromEntries(['shape', 'connector', 'marker', 'label'].map((key) => [key, {
    roughness: 1, bowing: 0.5, passes: 2,
  }])),
});

describe('drawing style package validation', () => {
  it('accepts the complete data-only schema and preserves its fields', () => {
    expect(parseDrawingStylePackage(JSON.stringify(valid()))).toMatchObject({ id: 'pencil', name: 'Pencil' });
  });

  it.each([
    ['schemaVersion', { ...valid(), schemaVersion: 2 }],
    ['id', { ...valid(), id: 'hand-drawn' }],
    ['id', { ...valid(), id: 'cyber' }],
    ['name', { ...valid(), name: '<img src=x>' }],
    ['primitives.shape.passes', { ...valid(), primitives: { ...valid().primitives, shape: { roughness: 1, bowing: 1, passes: 3 } } }],
    ['primitives.marker', (() => { const value = valid(); delete (value.primitives as Record<string, unknown>).marker; return value; })()],
    ['package.script', { ...valid(), script: 'alert(1)' }],
  ])('rejects invalid field %s', (field, value) => {
    expect(() => parseDrawingStylePackage(value)).toThrowError(expect.objectContaining({ field }));
  });

  it('rejects oversized UTF-8 input before parsing', () => {
    expect(() => parseDrawingStylePackage('x'.repeat(DRAWING_STYLE_PACKAGE_LIMIT + 1))).toThrow(DrawingStylePackageError);
  });

  it('round-trips a bounded local registry and ignores corrupt entries', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };
    const style = parseDrawingStylePackage(valid());
    writeDrawingStylePackages(storage, [style]);
    expect(readDrawingStylePackages(storage)).toEqual([style]);
    values.set(DRAWING_STYLE_STORAGE_KEY, JSON.stringify([style, { script: 'bad' }]));
    expect(readDrawingStylePackages(storage)).toEqual([style]);
    values.set(DRAWING_STYLE_STORAGE_KEY, 'not json');
    expect(readDrawingStylePackages(storage)).toEqual([]);
  });

  it('does not allow an uploaded package to replace a built-in definition', () => {
    expect(() => parseDrawingStylePackage({ ...valid(), id: HAND_DRAWN_STYLE.id })).toThrow(/already installed or built in/);
  });
});
