// SPDX-License-Identifier: GPL-3.0-only
// Sub-diagram findings for the open document (FILE-FORMAT.md §3.2). Every rule now
// lives in the engine (`engine/model/hierarchy.ts`): a child travels inside the
// document that owns it, so the shell has nothing workspace-wide left to check —
// two files may each carry a child at the same logical path without conflict.
import type { Diagnostic } from '../engine/format/diagnostics';
import { parsePDL } from '../engine/format/parser';
import { checkHierarchy } from '../engine/model/hierarchy';

/**
 * Findings for the document at `path`: the engine's own rules. An unparseable
 * document yields no findings — the code view already reports the parse error,
 * and a cascade of guesses about intent helps nobody.
 */
export function auditHierarchy(text: string | null, path: string | null): Diagnostic[] {
  if (text === null || path === null) return [];
  const doc = parsePDL(text).doc;
  if (doc === null) return [];
  const out: Diagnostic[] = [];
  checkHierarchy(doc, path, out);
  return out.sort((a, b) => a.line - b.line || a.col - b.col || (a.code < b.code ? -1 : 1));
}
