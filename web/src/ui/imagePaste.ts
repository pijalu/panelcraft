// SPDX-License-Identifier: GPL-3.0-only
// Image paste decisions, kept pure so the browser behaviour is a property of the
// rules rather than of a DOM listener.
//
// Two questions, one answer each:
//
//   *pasteTargetOf* — is this paste aimed at the canvas, where an image becomes a
//   project icon on the one selected object? Every other surface (CodeMirror,
//   form fields, an open dialog, a multi-selection) keeps exactly the behaviour
//   it has today, which is what makes adding a paste path safe.
//
//   *pasteMaterial* — what does the clipboard actually carry? Image bytes win,
//   then SVG/`data:` text. Everything else belongs to someone else's paste.

import type { ImageInput } from '../workspace/imageIngest';

/** One entry the clipboard advertises (a `DataTransfer` item, or a fake). */
export interface ClipboardEntry {
  kind: 'string' | 'file';
  type: string;
}

/** The slice of a clipboard payload these rules need. */
export interface ClipboardPayload {
  items?: ArrayLike<ClipboardEntry> | null;
  files?: ArrayLike<{ type: string }> | null;
  getData?(type: string): string;
}

/** What a paste should ingest, or `null` when it is not an image paste. */
export type PasteMaterial =
  | { kind: 'image'; index: number; type: string }
  | { kind: 'text'; text: string };

/** Elements whose own paste behaviour must never be intercepted. */
const TEXT_SURFACE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

const isTextSurface = (el: Element | null): boolean => {
  if (el === null) return false;
  // CodeMirror's editing host is a contenteditable div inside `.cm-editor`; the
  // class check is the reliable one, since some builds omit the attribute.
  if (el.closest('.cm-editor') !== null) return true;
  return el.closest(TEXT_SURFACE) !== null;
};

export interface PasteGate {
  /** Where the paste event was aimed. */
  target: Element | null;
  /** `document.activeElement` at the time: who would receive typed input. */
  active: Element | null;
  /** Selected object ids on the canvas. */
  objects: readonly string[];
  /** Selected link ids on the canvas. */
  links: readonly string[];
  /** True while a modal is open: a paste must never act behind it. */
  dialogOpen: boolean;
  /** The element the paste must be "inside" to count as canvas context. */
  canvasRoot: Element | null;
  /** `document.body` (a canvas click leaves focus here). */
  body: Element | null;
}

/**
 * `canvas` when the paste belongs to the canvas, `ignore` otherwise. Canvas
 * context means: nothing else is capturing typing (no editor, no field, no
 * dialog), exactly one object is selected, and focus is on the canvas or held by
 * nothing in particular — a click on the canvas does not move focus, so body
 * focus has to count as "the canvas is what I am looking at".
 */
export function pasteTargetOf(gate: PasteGate): 'canvas' | 'ignore' {
  if (gate.dialogOpen) return 'ignore';
  if (gate.objects.length !== 1 || gate.links.length > 0) return 'ignore';
  if (isTextSurface(gate.target) || isTextSurface(gate.active)) return 'ignore';
  const active = gate.active;
  const onCanvas =
    active === null ||
    active === gate.body ||
    (gate.canvasRoot !== null && gate.canvasRoot.contains(active));
  return onCanvas ? 'canvas' : 'ignore';
}

/** Text that is an image in disguise: SVG markup, or a `data:` URI of one. */
const SVG_TEXT = /^\s*(<svg[\s>]|<svg$|data:image\/(svg\+xml|png|jpeg|gif|webp)[;,])/i;

/** What to ingest from this clipboard payload, or `null`. */
export function pasteMaterial(payload: ClipboardPayload | null): PasteMaterial | null {
  return fileMaterial(payload) ?? textMaterial(payload);
}

/** Every image type is offered to ingest, including the ones it refuses by name. */
const IMAGE_TYPE = /^image\//i;

/** First image among the clipboard's own entries, if any. */
function firstImageItem(
  items: ArrayLike<ClipboardEntry> | null | undefined,
): PasteMaterial | null {
  if (items === null || items === undefined) return null;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item !== undefined && item !== null && item.kind === 'file' && IMAGE_TYPE.test(item.type)) {
      return { kind: 'image', index: i, type: item.type };
    }
  }
  return null;
}

/**
 * First image entry the clipboard advertises, if any. A GIF or WebP entry is an
 * image here on purpose: "GIF is not supported" is the message the user needs,
 * and a silently ignored paste is not.
 */
function fileMaterial(payload: ClipboardPayload | null): PasteMaterial | null {
  const fromItems = firstImageItem(payload?.items);
  if (fromItems !== null) return fromItems;
  const type = payload?.files?.[0]?.type ?? '';
  return IMAGE_TYPE.test(type) ? { kind: 'image', index: 0, type } : null;
}

/** Text that is an image in disguise, if that is what the clipboard holds. */
function textMaterial(payload: ClipboardPayload | null): PasteMaterial | null {
  const text = payload?.getData?.('text/plain') ?? '';
  return text !== '' && SVG_TEXT.test(text) ? { kind: 'text', text } : null;
}

/** Material of an async clipboard read (`navigator.clipboard.read()`). */
export function readMaterialFromTypes(types: readonly string[]): 'image' | 'svg-text' | null {
  if (types.some((t) => /^image\//i.test(t))) return 'image';
  if (types.some((t) => t === 'text/plain' || t === 'text/html')) return 'svg-text';
  return null;
}

/** Outcome of an explicit clipboard read: what to ingest, or why not. */
export type ClipboardRead =
  | { ok: true; input: ImageInput; name?: string }
  | { ok: false; error: string };

const CLIPBOARD_DENIED = 'clipboard access was denied';
const CLIPBOARD_EMPTY = 'the clipboard holds no image';
const CLIPBOARD_UNAVAILABLE = 'this browser cannot read images from the clipboard';

/**
 * The explicit read, used where there is no paste event to listen to (the icon
 * manager's "paste image" action, for instance). It needs clipboard-read
 * permission, so denial is a first-class answer rather than an exception the
 * caller has to guess at: the caller shows the sentence and nothing is written.
 */
export async function readClipboardImage(
  clipboard: Pick<Clipboard, 'read'> | undefined = globalThis.navigator?.clipboard,
): Promise<ClipboardRead> {
  if (clipboard === undefined || typeof clipboard.read !== 'function') {
    return { ok: false, error: CLIPBOARD_UNAVAILABLE };
  }
  let items: ClipboardItem[];
  try {
    items = await clipboard.read();
  } catch {
    return { ok: false, error: CLIPBOARD_DENIED };
  }
  for (const item of items) {
    const type = item.types.find((t) => /^image\//i.test(t));
    if (type === undefined) continue;
    const bytes = new Uint8Array(await (await item.getType(type)).arrayBuffer());
    return { ok: true, input: { kind: 'bytes', bytes } };
  }
  for (const item of items) {
    const type = item.types.find((t) => t === 'text/plain');
    if (type === undefined) continue;
    const text = await (await item.getType(type)).text();
    if (SVG_TEXT.test(text)) return { ok: true, input: { kind: 'text', text } };
  }
  return { ok: false, error: CLIPBOARD_EMPTY };
}

/** The human name of a file or label: no extension, no separators. */
export const labelFromName = (name: string | undefined): string | undefined => {
  if (name === undefined) return undefined;
  const bare = name.replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[_-]+/g, ' ').trim();
  return bare === '' ? undefined : bare;
};

/** Bytes of one image entry, or `null` when it cannot be read. */
export async function entryBytes(
  entry: { getAsFile?(): File | null; arrayBuffer?(): Promise<ArrayBuffer> } | null,
): Promise<Uint8Array | null> {
  if (entry === null) return null;
  const file = entry.getAsFile?.() ?? null;
  const source = file ?? entry;
  if (typeof source.arrayBuffer !== 'function') return null;
  try {
    return new Uint8Array(await source.arrayBuffer());
  } catch {
    return null;
  }
}

/** The ingest input for one image entry, plus the name to label it with. */
export async function imageInputFor(
  entry: { getAsFile?(): File | null; arrayBuffer?(): Promise<ArrayBuffer> } | null,
): Promise<{ input: ImageInput; name?: string } | null> {
  const bytes = await entryBytes(entry);
  if (bytes === null) return null;
  const name = entry?.getAsFile?.()?.name ?? undefined;
  return { input: { kind: 'bytes', bytes }, ...(name === undefined || name === '' ? {} : { name }) };
}
