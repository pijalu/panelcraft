// SPDX-License-Identifier: GPL-3.0-only
// Structure-only copy (Goal 8): the same document, printed by the same printer,
// with the resource section left out.
//
// Why not strip the blocks from the text: a copy is only trustworthy if it is the
// printer's output for the document the rest of the app is working with. Removing
// `icon` blocks with a pattern would keep whatever the pattern missed (a payload
// line with a stray brace, a comment attached to the block) and would produce text
// no part of this code base has ever verified. Printing a document whose `icons`
// list is empty reuses the canonical printer, so the result is a document this
// code base can parse, and the object `icon <handle>` references stay exactly
// where they were.
//
// A missing or invalid resource is therefore still visible in the copy: the
// reference remains, and only the payload section is gone. That is what a reader
// (or a language model) needs to understand the architecture without carrying a
// megabyte of Base64.

import type { Doc } from '../model/types';
import { parsePDL } from './parser';
import { printDoc } from './printer';

/**
 * Canonical text of `doc` without its resource declarations.
 *
 * Only the `icons` list is emptied: object icon references, styles, flows and
 * layout are untouched, so the copy describes the same diagram minus payloads.
 */
export function printStructure(doc: Doc): string {
  return printDoc({ ...doc, icons: [] });
}

/** Why a structure copy is not available: there is no document to describe. */
export type StructureCopyRefusal = 'unparseable';

/** Outcome of asking for the structure copy of a buffer. */
export type StructureCopyResult =
  | { ok: true; text: string }
  | { ok: false; reason: StructureCopyRefusal; message: string };

/**
 * Structure copy of `codeText`, or the reason it cannot be produced.
 *
 * The parser hands back no document when the text has an error, so a buffer in
 * the middle of a mistake refuses instead of copying a partial guess; the message
 * names the first diagnostic so the refusal says which line to fix. Warnings never
 * refuse: an unknown icon handle is exactly what the copy is meant to keep
 * visible.
 */
export function structureCopy(codeText: string): StructureCopyResult {
  const { doc, diagnostics } = parsePDL(codeText);
  if (doc !== null) return { ok: true, text: printStructure(doc) };
  const firstError = diagnostics.find((d) => d.severity === 'error') ?? diagnostics[0];
  return {
    ok: false,
    reason: 'unparseable',
    message: firstError === undefined
      ? 'the code has no document to copy'
      : `${firstError.code} at ${firstError.line}:${firstError.col}: ${firstError.message}`,
  };
}
