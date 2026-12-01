// SPDX-License-Identifier: GPL-3.0-only
// Validation for data-only drawing-style packages. No package value is ever
// evaluated, fetched, or assigned to an HTML/SVG URL.

import type { DrawingStylePackage, DrawingStylePrimitive, DrawingStylePrimitiveSpec } from './drawingStyle';

export const DRAWING_STYLE_PACKAGE_LIMIT = 64 * 1024;
export const DRAWING_STYLE_REGISTRY_LIMIT = 32;
export const DRAWING_STYLE_STORAGE_KEY = 'panelcraft.drawing-styles.v1';
const PRIMITIVES: readonly DrawingStylePrimitive[] = ['shape', 'connector', 'marker', 'label'];
const IDENTIFIER = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const TOP_LEVEL_KEYS = new Set(['schemaVersion', 'id', 'name', 'description', 'primitives', 'glyph']);
const PRIMITIVE_KEYS = new Set(['roughness', 'bowing', 'passes']);

export class DrawingStylePackageError extends Error {
  constructor(public readonly field: string, message: string) {
    super(`${field}: ${message}`);
    this.name = 'DrawingStylePackageError';
  }
}

function plainObject(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new DrawingStylePackageError(field, 'expected an object');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new DrawingStylePackageError(field, 'expected a plain JSON object');
  }
  return value as Record<string, unknown>;
}

function keysOnly(value: Record<string, unknown>, allowed: Set<string>, field: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new DrawingStylePackageError(`${field}.${key}`, 'unknown or executable field');
  }
}

function text(value: unknown, field: string, max: number, required: boolean): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'string') throw new DrawingStylePackageError(field, 'expected text');
  const length = [...value].length;
  if (length < 1 || length > max) throw new DrawingStylePackageError(field, `must contain 1–${max} characters`);
  if (/[<>]/.test(value) || value.includes(String.fromCharCode(0)) || /(?:javascript|data|https?):/i.test(value)) {
    throw new DrawingStylePackageError(field, 'markup, URLs and executable text are not allowed');
  }
  return value;
}

function numberInRange(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 4) {
    throw new DrawingStylePackageError(field, 'expected a finite number from 0 through 4');
  }
  return value;
}

function primitive(value: unknown, field: string): DrawingStylePrimitiveSpec {
  const object = plainObject(value, field);
  keysOnly(object, PRIMITIVE_KEYS, field);
  const passes = object.passes;
  if (passes !== 1 && passes !== 2) throw new DrawingStylePackageError(`${field}.passes`, 'expected integer 1 or 2');
  return {
    roughness: numberInRange(object.roughness, `${field}.roughness`),
    bowing: numberInRange(object.bowing, `${field}.bowing`),
    passes,
  };
}

function decodePackage(input: string | unknown): unknown {
  if (typeof input !== 'string') return input;
  if (new TextEncoder().encode(input).byteLength > DRAWING_STYLE_PACKAGE_LIMIT) {
    throw new DrawingStylePackageError('package', 'must be at most 64 KiB of UTF-8 JSON');
  }
  try {
    return JSON.parse(input) as unknown;
  } catch {
    throw new DrawingStylePackageError('package', 'invalid JSON');
  }
}

function packageId(value: unknown, existing: Iterable<string> | undefined): string {
  const id = text(value, 'id', 64, true)!;
  if (!IDENTIFIER.test(id)) throw new DrawingStylePackageError('id', 'must be an ordinary PDL identifier');
  const taken = new Set(['technical', 'hand-drawn', 'cyber', ...(existing ?? [])]);
  if (taken.has(id)) throw new DrawingStylePackageError('id', `style '${id}' is already installed or built in`);
  return id;
}

/** Parse and validate the complete candidate before any registry mutation. */
export function parseDrawingStylePackage(
  input: string | unknown,
  options: { existingIds?: Iterable<string> } = {},
): DrawingStylePackage {
  const object = plainObject(decodePackage(input), 'package');
  keysOnly(object, TOP_LEVEL_KEYS, 'package');
  if (object.schemaVersion !== 1) throw new DrawingStylePackageError('schemaVersion', 'expected the number 1');
  const id = packageId(object.id, options.existingIds);
  const name = text(object.name, 'name', 80, true)!;
  const description = text(object.description, 'description', 240, false);
  const source = plainObject(object.primitives, 'primitives');
  keysOnly(source, new Set(PRIMITIVES), 'primitives');
  const primitives = {} as DrawingStylePackage['primitives'];
  for (const key of PRIMITIVES) {
    if (!Object.hasOwn(source, key)) throw new DrawingStylePackageError(`primitives.${key}`, 'is required');
    primitives[key] = primitive(source[key], `primitives.${key}`);
  }
  // Optional, same grammar as a primitive: a package may quieten icons without
  // losing them. Without the entry the style keeps using `shape` for glyphs.
  const glyph = object.glyph === undefined ? undefined : primitive(object.glyph, 'glyph');
  return { schemaVersion: 1, id, name, ...(description === undefined ? {} : { description }), primitives, ...(glyph === undefined ? {} : { glyph }) };
}

/** Read only valid stored data; a corrupt old entry is ignored, never executed. */
export function readDrawingStylePackages(storage: Pick<Storage, 'getItem'> | undefined): DrawingStylePackage[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(DRAWING_STYLE_STORAGE_KEY);
    if (!raw) return [];
    const decoded: unknown = JSON.parse(raw);
    if (!Array.isArray(decoded)) return [];
    const result: DrawingStylePackage[] = [];
    for (const candidate of decoded.slice(0, DRAWING_STYLE_REGISTRY_LIMIT)) {
      try {
        result.push(parseDrawingStylePackage(candidate, { existingIds: result.map((item) => item.id) }));
      } catch {
        // One damaged entry must not hide the other locally installed styles.
      }
    }
    return result;
  } catch {
    return [];
  }
}

/** Serialize only the validated data schema, with stable registry ordering. */
export function writeDrawingStylePackages(
  storage: Pick<Storage, 'setItem'>,
  packages: readonly DrawingStylePackage[],
): void {
  storage.setItem(DRAWING_STYLE_STORAGE_KEY, JSON.stringify(packages));
}
