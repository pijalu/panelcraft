// SPDX-License-Identifier: GPL-3.0-only
// Browser-local drawing-style registry. Packages are data, shared by origin,
// never part of a workspace ZIP, and installed only after storage succeeds.
import { useCallback, useMemo, useRef, useState } from 'preact/hooks';
import {
  createDrawingStyleRegistry,
  type DrawingStylePackage,
  type DrawingStyleRegistry,
} from '../engine/render/drawingStyle';
import {
  DRAWING_STYLE_REGISTRY_LIMIT,
  parseDrawingStylePackage,
  readDrawingStylePackages,
  writeDrawingStylePackages,
} from '../engine/render/drawingStylePackage';

export interface DrawingStylesHandle {
  registry: DrawingStyleRegistry;
  custom: readonly DrawingStylePackage[];
  message: { kind: 'success' | 'error'; text: string } | null;
  upload(file: File): Promise<boolean>;
}

function browserStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export function useDrawingStyles(): DrawingStylesHandle {
  const [custom, setCustom] = useState<readonly DrawingStylePackage[]>(() => readDrawingStylePackages(browserStorage()));
  const customRef = useRef(custom);
  const [message, setMessage] = useState<DrawingStylesHandle['message']>(null);
  const registry = useMemo(() => createDrawingStyleRegistry(custom), [custom]);

  const upload = useCallback(async (file: File): Promise<boolean> => {
    try {
      const current = customRef.current;
      if (current.length >= DRAWING_STYLE_REGISTRY_LIMIT) {
        throw new Error(`registry: at most ${DRAWING_STYLE_REGISTRY_LIMIT} custom styles can be installed`);
      }
      const candidate = parseDrawingStylePackage(await file.text(), { existingIds: current.map((style) => style.id) });
      const next = [...current, candidate];
      const storage = browserStorage();
      if (!storage) throw new Error('storage: browser-local storage is unavailable; style was not installed');
      // The one write is the commit point. State is changed only after it works.
      writeDrawingStylePackages(storage, next);
      customRef.current = next;
      setCustom(next);
      setMessage({ kind: 'success', text: `Installed drawing style “${candidate.name}”.` });
      return true;
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'Style upload failed; nothing was installed.' });
      return false;
    }
  }, []);

  return { registry, custom, message, upload };
}
