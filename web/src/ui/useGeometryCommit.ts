// SPDX-License-Identifier: GPL-3.0-only
// F-14 geometry commit: a drag or resize hands the shell the positions that
// actually changed, and this hook persists them into the document.
//
// Extracted from useWorkspace so the debounce and its flush can be tested
// without standing up the whole shell.
import { useEffect, useRef } from 'preact/hooks';
import { parsePDL } from '../engine/format/parser';
import { printDoc } from '../engine/format/printer';
import { writePositions } from '../engine/layout/apply';
import type { WorkspaceManager } from '../workspace/workspace';
import type { CommitDoc, DocumentSource } from './useDocumentSource';

/** How long successive gestures are coalesced before one write. */
export const GEOMETRY_COMMIT_DELAY_MS = 250;

/**
 * Persist drag/resize geometry into the top-level layout (debounced). Only the
 * ids that moved are written; other layout lines, flows, styles and imports are
 * untouched (writePositions replaces just those ids). Never called for
 * open/switch — only for interaction end.
 */
export function useGeometryCommit(
  manager: WorkspaceManager,
  commitDocRef: { current: CommitDoc | null },
  source?: DocumentSource,
): (positions: Record<string, { x: number; y: number }>) => void {
  const geometryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingGeometry = useRef<Record<string, { x: number; y: number }>>({});

  /** Write everything pending now. Safe to call with nothing pending. */
  const flush = (): void => {
    if (geometryTimer.current !== null) {
      clearTimeout(geometryTimer.current);
      geometryTimer.current = null;
    }
    const moved = pendingGeometry.current;
    pendingGeometry.current = {};
    if (Object.keys(moved).length === 0) return;
    const path = source?.root ?? manager.activePath;
    if (path === null) return;
    const { doc } = parsePDL(source?.text ?? manager.text(path));
    if (doc === null) return;
    const { doc: updated, written } = writePositions(doc, moved);
    if (written.length === 0) return;
    // F-14: go through the sync machine so the code view shows the commit
    // immediately (a bare file write would leave the buffer stale).
    const commitDoc = commitDocRef.current;
    if (commitDoc) commitDoc(updated);
    else manager.saveText(path, printDoc(updated));
  };

  // A page that is going away never fires the debounce, so a reload or a close
  // inside the coalescing window used to drop the gesture that just ended: drag
  // an object and reload at once and it snapped back to where it started. The
  // pending positions are written while the page still exists. `pagehide` covers
  // the reload/close path, and a hidden document covers a browser that freezes a
  // background tab instead of unloading it.
  useEffect(() => {
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onHide);
    };
  });

  return (positions: Record<string, { x: number; y: number }>): void => {
    pendingGeometry.current = { ...pendingGeometry.current, ...positions };
    if (geometryTimer.current !== null) clearTimeout(geometryTimer.current);
    geometryTimer.current = setTimeout(flush, GEOMETRY_COMMIT_DELAY_MS);
  };
}
