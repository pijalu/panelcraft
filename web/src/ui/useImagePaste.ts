// SPDX-License-Identifier: GPL-3.0-only
// Canvas image paste (IR v16, FILE-FORMAT §3.1): one gesture — "put this image on
// the object I selected" — becomes one document change.
//
// The shape of the action is what the objective asks for: ingest first, and only
// a fully validated payload reaches the document. A refused paste therefore
// cannot leave a half-applied state behind, because nothing was written yet: the
// message is the whole outcome. On success the declaration and the assignment are
// the *same* document transition (`addIconAndAssign`), committed once, so the
// canvas undo stack holds one entry and undo restores the file exactly.
//
// Which pastes this handles is decided by the pure gate in `imagePaste.ts`
// (single selection, canvas context, no editor or dialog). Everything else is
// left untouched — including the existing object-clipboard paste, which runs from
// the mod+V key handler and prevents the default action before a paste event is
// ever dispatched.

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Doc } from '../engine/model/types';
import { addIconAndAssign, iconHandleBase, uniqueIconHandle } from '../engine/model/iconOps';
import { ingestImage, declarationOf, type ImageInput, type RasterDecoder } from '../workspace/imageIngest';
import { browserRasterDecoder } from './rasterDecoder';
import {
  imageInputFor,
  labelFromName,
  pasteMaterial,
  pasteTargetOf,
  readClipboardImage,
  type ClipboardPayload,
} from './imagePaste';
import { s } from './strings';

export interface ImagePasteHandle {
  /** Why the last paste did nothing, or `null`. Shown verbatim, never a modal. */
  error: string | null;
  /** True while a decode is in flight. */
  busy: boolean;
  dismiss(): void;
  /**
   * Read the clipboard through the async API and ingest what it holds. Needs
   * clipboard-read permission, so a denial is reported like any other refusal.
   */
  pasteFromClipboard(): Promise<boolean>;
}

export interface ImagePasteDeps {
  /** Parsed document of the open file, or `null` while it does not parse. */
  doc: Doc | null;
  /** Canvas selection: exactly one object is the one this paste may fill. */
  selection: { objects: readonly string[]; links: readonly string[] } | undefined;
  /**
   * Apply the declaration and the assignment as ONE undoable action. The canvas
   * owns both halves of it, so the port is a callback rather than a write: a
   * document write alone would not reach the projection.
   */
  assign(args: { handle: string; before: Doc; after: Doc; ids: readonly string[] }): void;
  /** Overridable for tests; the app uses the browser decoder. */
  decoder?: RasterDecoder;
  /** Overridable for tests; defaults to `document`. */
  docElement?: Document;
}

/** Element the paste has to belong to (the canvas svg sits inside it). */
const CANVAS_ROOT = '.canvas-wrap';

const isOpenDialog = (document: Document): boolean =>
  document.querySelector('[role="dialog"], [data-testid="icon-manager-overlay"]') !== null;

/**
 * The whole paste action: ingest, then commit once. Returns the outcome so both
 * the event path and the explicit "paste image" command can share it.
 */
export function useImagePaste(deps: ImagePasteDeps): ImagePasteHandle {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The listener lives outside Preact's render, so it reads the latest deps from
  // a ref instead of capturing the first render's document forever.
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const decoder = deps.decoder ?? browserRasterDecoder;

  const ingest = useCallback(
    async (input: ImageInput, name: string | undefined, explicit: boolean): Promise<boolean> => {
      const { doc, selection, assign } = depsRef.current;
      const ids = selection?.objects ?? [];
      if (doc === null) {
        setError(s('this file does not parse, so an icon cannot be added to it'));
        return false;
      }
      if (ids.length !== 1) {
        // Only reachable from the explicit command: the gate already requires a
        // single selection before a paste event is treated as ours.
        setError(s('select exactly one object to paste an image onto'));
        return false;
      }
      setBusy(true);
      const outcome = await ingestImage(input, decoder);
      setBusy(false);
      if (!outcome.ok) {
        setError(explicit && outcome.error === '' ? s('that image cannot be used') : outcome.error);
        return false;
      }
      const handle = uniqueIconHandle(doc, iconHandleBase(name ?? 'icon'));
      const decl = declarationOf(outcome.payload, {
        id: handle,
        ...(labelFromName(name) === undefined ? {} : { label: labelFromName(name) }),
        pos: { line: 0, col: 0 },
      });
      try {
        const assigned = addIconAndAssign(doc, decl, ids);
        assign({ handle, before: doc, after: assigned.doc, ids });
      } catch (err) {
        setError(err instanceof Error ? err.message : s('that image cannot be used'));
        return false;
      }
      setError(null);
      return true;
    },
    [decoder],
  );

  const pasteEvent = useCallback(
    async (payload: ClipboardPayload | null, event: Event | null): Promise<boolean> => {
      const material = pasteMaterial(payload);
      if (material === null) return false; // someone else's paste: leave it alone
      event?.preventDefault();
      if (material.kind === 'text') return ingest({ kind: 'text', text: material.text }, undefined, true);
      const read = await imageInputFor(payload?.items?.[material.index] as never ?? null);
      if (read === null) {
        setError(s('the clipboard image could not be read'));
        return false;
      }
      return ingest(read.input, read.name, true);
    },
    [ingest],
  );

  useEffect(() => {
    const document_ = deps.docElement ?? document;
    const onPaste = (e: Event): void => {
      const paste = e as ClipboardEvent;
      const gate = pasteTargetOf({
        target: paste.target instanceof Element ? paste.target : null,
        active: document_.activeElement,
        objects: depsRef.current.selection?.objects ?? [],
        links: depsRef.current.selection?.links ?? [],
        dialogOpen: isOpenDialog(document_),
        canvasRoot: document_.querySelector(CANVAS_ROOT),
        body: document_.body,
      });
      if (gate === 'ignore') return;
      void pasteEvent(paste.clipboardData as unknown as ClipboardPayload | null, e);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [pasteEvent, deps.docElement]);

  const pasteFromClipboard = useCallback(async (): Promise<boolean> => {
    const read = await readClipboardImage();
    if (!read.ok) {
      // Denial is the common case here (no user gesture, or no permission), and
      // it is not an error the document should pay for: nothing was written.
      setError(read.error);
      return false;
    }
    return ingest(read.input, read.name, true);
  }, [ingest]);

  return {
    error,
    busy,
    dismiss: () => setError(null),
    pasteFromClipboard,
  };
}
