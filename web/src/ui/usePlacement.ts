// SPDX-License-Identifier: GPL-3.0-only
// Drawing preference as App-side glue: how a newly chosen shape gets its
// geometry. The pure model lives in `placementMode.ts`; this hook adopts the
// stored value and persists every change. It never reaches the document.
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { WorkspaceManager } from '../workspace/workspace';
import { normalisePlacement, type PlacementMode } from './placementMode';

export interface PlacementHandle {
  mode: PlacementMode;
  setMode: (mode: PlacementMode) => void;
}

/**
 * @param manager  workspace manager (settings persistence)
 * @param ready    workspace initialized (stored preference available)
 * @param version  manager version bump (adopt restored settings)
 */
export function usePlacement(
  manager: WorkspaceManager,
  ready: boolean,
  version: number,
): PlacementHandle {
  const [mode, setModeState] = useState<PlacementMode>(() => normalisePlacement(manager.settings.canvasPlacement));
  const modeRef = useRef<PlacementMode>(mode);
  const adoptedFrom = useRef<unknown>(undefined);
  const touched = useRef(false);

  const stored = manager.settings.canvasPlacement;
  if (ready && stored !== adoptedFrom.current) {
    adoptedFrom.current = stored;
    // A choice made before the workspace finished loading wins: it is already in
    // the manager, and re-adopting the old value would undo it.
    if (!touched.current) {
      const next = normalisePlacement(stored);
      modeRef.current = next;
      setModeState(next);
    }
  }

  const setMode = useCallback(
    (next: PlacementMode) => {
      touched.current = true;
      modeRef.current = next;
      setModeState(next);
      // Persist immediately: a reload right after the change must keep it.
      manager.setSetting('canvasPlacement', next);
    },
    [manager],
  );

  useEffect(() => {
    if (!ready || !touched.current) return;
    manager.setSetting('canvasPlacement', modeRef.current);
    // Revision-only effect: the value is read from the ref on purpose.
  }, [manager, ready, version]);

  return { mode, setMode };
}
