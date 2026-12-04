// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// Image paste rules (IR v16, §3.1): which pastes the canvas may take, and what a
// clipboard actually carries. The point of testing this without a browser is
// that "a paste into the code editor keeps working" is a property of the rule,
// not of an ordering mistake inside a DOM listener.
import { describe, expect, it } from 'vitest';
import {
  pasteMaterial,
  pasteTargetOf,
  readClipboardImage,
  type ClipboardPayload,
  type PasteGate,
} from './imagePaste';

/** A gate that describes "one object selected, canvas in front". */
function gate(over: Partial<PasteGate> = {}): PasteGate {
  return {
    target: document.body,
    active: document.body,
    objects: ['a'],
    links: [],
    dialogOpen: false,
    canvasRoot: null,
    body: document.body,
    ...over,
  };
}

function payload(over: Partial<ClipboardPayload> = {}): ClipboardPayload {
  return { items: [], files: [], getData: () => '', ...over };
}

describe('pasteTargetOf — the canvas takes the paste, nothing else does', () => {
  it('accepts a single selected object with nothing else focused', () => {
    expect(pasteTargetOf(gate())).toBe('canvas');
    expect(pasteTargetOf(gate({ active: null }))).toBe('canvas');
  });

  it('refuses a multi-selection, a link selection and an open dialog', () => {
    expect(pasteTargetOf(gate({ objects: [] }))).toBe('ignore');
    expect(pasteTargetOf(gate({ objects: ['a', 'b'] }))).toBe('ignore');
    expect(pasteTargetOf(gate({ links: ['l1'] }))).toBe('ignore');
    expect(pasteTargetOf(gate({ dialogOpen: true }))).toBe('ignore');
  });

  it('never intercepts a paste into a text surface', () => {
    const input = document.createElement('input');
    const area = document.createElement('textarea');
    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    const inner = document.createElement('div');
    inner.className = 'cm-content';
    editor.append(inner);
    document.body.append(input, area, editor);
    // aimed at the field, or typed into it from the canvas
    expect(pasteTargetOf(gate({ target: input }))).toBe('ignore');
    expect(pasteTargetOf(gate({ active: area }))).toBe('ignore');
    expect(pasteTargetOf(gate({ target: inner, active: inner }))).toBe('ignore');
    input.remove();
    area.remove();
    editor.remove();
  });

  it('requires focus to be on the canvas or nowhere in particular', () => {
    const wrap = document.createElement('div');
    wrap.className = 'canvas-wrap';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    wrap.append(svg);
    const elsewhere = document.createElement('button');
    document.body.append(wrap, elsewhere);
    expect(pasteTargetOf(gate({ active: svg, canvasRoot: wrap }))).toBe('canvas');
    // focus parked in another panel: this paste is that panel's business
    expect(pasteTargetOf(gate({ active: elsewhere, canvasRoot: wrap }))).toBe('ignore');
    wrap.remove();
    elsewhere.remove();
  });
});

describe('pasteMaterial — what the clipboard carries', () => {
  it('takes the first image entry, whatever its image type', () => {
    expect(pasteMaterial(payload({ items: [{ kind: 'string', type: 'text/plain' }] }))).toBeNull();
    expect(pasteMaterial(payload({
      items: [{ kind: 'string', type: 'text/plain' }, { kind: 'file', type: 'image/png' }],
    }))).toEqual({ kind: 'image', index: 1, type: 'image/png' });
    // a GIF is offered to ingest so that it can be refused by name
    expect(pasteMaterial(payload({ items: [{ kind: 'file', type: 'image/gif' }] })))
      .toEqual({ kind: 'image', index: 0, type: 'image/gif' });
  });

  it('falls back to files, then to SVG text', () => {
    expect(pasteMaterial(payload({ files: [{ type: 'image/jpeg' }] })))
      .toEqual({ kind: 'image', index: 0, type: 'image/jpeg' });
    expect(pasteMaterial(payload({ getData: () => '<svg viewBox="0 0 8 8"/>' })))
      .toEqual({ kind: 'text', text: '<svg viewBox="0 0 8 8"/>' });
    expect(pasteMaterial(payload({ getData: () => 'data:image/png;base64,AAAA' })))
      .toEqual({ kind: 'text', text: 'data:image/png;base64,AAAA' });
  });

  it('ignores ordinary text and an empty clipboard', () => {
    expect(pasteMaterial(payload({ getData: () => 'person a "A"' }))).toBeNull();
    expect(pasteMaterial(payload())).toBeNull();
    expect(pasteMaterial(null)).toBeNull();
  });
});

/** Minimal `navigator.clipboard` stand-in for the explicit read. */
function clipboardOf(items: ClipboardItem[] | Error): Pick<Clipboard, 'read'> {
  return {
    read: async () => {
      if (items instanceof Error) throw items;
      return items;
    },
  } as Pick<Clipboard, 'read'>;
}

/** Minimal ClipboardItem: types plus a blob per type. */
function item(blobs: Record<string, Blob>): ClipboardItem {
  return {
    types: Object.keys(blobs),
    getType: async (type: string) => blobs[type] as Blob,
    presentationStyle: 'unspecified',
  } as unknown as ClipboardItem;
}

describe('readClipboardImage — explicit reads are a request, not a right', () => {
  it('returns the image bytes the clipboard holds', async () => {
    const blob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
    const read = await readClipboardImage(clipboardOf([item({ 'image/png': blob })]));
    expect(read.ok).toBe(true);
    if (!read.ok || read.input.kind !== 'bytes') return;
    expect([...read.input.bytes]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it('reports denial, an empty clipboard and a missing API as sentences', async () => {
    const denied = await readClipboardImage(clipboardOf(new Error('NotAllowedError')));
    const empty = await readClipboardImage(clipboardOf([]));
    const text = await readClipboardImage(clipboardOf([item({ 'text/plain': new Blob(['hello']) })]));
    const missing = await readClipboardImage(undefined);
    expect(denied.ok).toBe(false);
    expect(empty.ok).toBe(false);
    expect(text.ok).toBe(false);
    expect(missing.ok).toBe(false);
    if (denied.ok || empty.ok || text.ok || missing.ok) return;
    expect(denied.error).toContain('denied');
    expect(empty.error).toContain('no image');
    expect(text.error).toContain('no image');
    expect(missing.error).toContain('cannot read');
  });

  it('takes SVG text when that is all the clipboard has', async () => {
    const read = await readClipboardImage(clipboardOf([
      item({ 'text/plain': new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>']) }),
    ]));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.input.kind).toBe('text');
  });
});
