// SPDX-License-Identifier: GPL-3.0-only
// M5-WP8 App wiring for flow playback: builds the real FlowAnimator +
// CameraController once the SVG world group exists, bridges canvas rects
// (screen → world) into the player, and adapts the workspace manager to the
// narrow FlowPlayerDeps ports. Camera commits go through ctrl.applyCamera
// (no snapshot emit — playback must not feed the canvas→machine bridge).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { FlowAnimator } from '../engine/anim/engine';
import { CameraController } from '../engine/anim/camera';
import { waapiPlayer, systemClock } from '../engine/anim/ports';
import { panBy, screenRectToCanvas, zoomAt, type Rect, type Size, type Transform } from '../engine/render/viewport';
import { useFlowPlayer, type FlowPlayerApi } from './flows/useFlowPlayer';
import type { WorkspaceManager } from '../workspace/workspace';
import type { CanvasHandle } from './useWorkspace';
import type { IllustrationId } from '../engine/anim/illustrations';
import { exportSvg as svgToText } from '../workspace/io';
import { downloadText } from './download';

export interface FlowStageDeps {
  manager: WorkspaceManager;
  canvas: CanvasHandle;
  activePath: string | null;
  /** F-17: illustration style for playback ('auto' = per beat kind). */
  illustration?: IllustrationId | 'auto';
  /**
   * Document text by address: a workspace file, else a sub-diagram's logical path.
   * A flow step may name either, so playback asks the shell rather than assuming
   * every target is a file.
   */
  textOf?(path: string): string | null;
  /** Navigate to an address: open the file, or walk into the sub-diagram. */
  openAt?(path: string): void;
}

/** Painted world transform, including a camera glide that has not committed yet. */
function paintedTransform(world: Element, fallback: Transform): Transform {
  if (typeof getComputedStyle !== 'function' || typeof DOMMatrixReadOnly !== 'function') return fallback;
  const css = getComputedStyle(world).transform;
  if (css === 'none') return fallback;
  const matrix = new DOMMatrixReadOnly(css);
  return { x: matrix.e, y: matrix.f, k: matrix.a };
}

/** DOM rect of a scene element in SCREEN coordinates (null when invisible). */
function screenRectOf(svg: SVGSVGElement, id: string): Rect | null {
  const el = svg.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (el === null || !(el instanceof SVGGraphicsElement)) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null; // jsdom / hidden scene
  return { x: r.x, y: r.y, w: r.width, h: r.height };
}

/** DOM rect in the world's current (including in-flight WAAPI) coordinates. */
export function canvasRectOf(svg: SVGSVGElement, id: string, viewport: Transform): Rect | null {
  const r = screenRectOf(svg, id);
  if (r === null) return null;
  const world = svg.querySelector('.pc-world');
  const matrix = world instanceof SVGGraphicsElement ? world.getScreenCTM() : null;
  if (matrix === null) {
    return screenRectToCanvas(r, svg.getBoundingClientRect(), viewport);
  }
  const inverse = matrix.inverse();
  const a = new DOMPoint(r.x, r.y).matrixTransform(inverse);
  const b = new DOMPoint(r.x + r.w, r.y + r.h).matrixTransform(inverse);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

export function useFlowStage(deps: FlowStageDeps): FlowPlayerApi {
  const { manager, canvas } = deps;
  const [stage, setStage] = useState<{
    animator: FlowAnimator;
    camera: CameraController;
  } | null>(null);

  // One-time build of the real animator/camera once the world group mounts.
  useEffect(() => {
    const svg = canvas.svgRef.current;
    if (stage !== null || svg === null) return;
    const world = svg.querySelector('.pc-world');
    if (world === null) return;
    const reducedMotion =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false;
    const camera = new CameraController({
      el: world,
      apply: (t) => canvas.ctrlRef.current?.applyCamera(t),
      read: () => paintedTransform(world, canvas.ctrlRef.current?.viewport ?? { x: 0, y: 0, k: 1 }),
      view: (): Size => ({ w: svg.clientWidth, h: svg.clientHeight }),
      // One player per channel: the camera glide and the beat's tokens share the
      // scene but never a transport control. Pausing a beat must not freeze the
      // framing, and settling a step must not cut a glide short.
      player: waapiPlayer(),
      clock: systemClock,
      // F-16: reduced-motion users get instant camera moves and no beat animation.
      reducedMotion,
    });
    setStage({
      animator: new FlowAnimator(svg, { player: waapiPlayer(), reducedMotion }),
      camera,
    });
  }, [stage, canvas.svgRef, canvas.ctrlRef]);

  // A file change invalidates the beat's actor ids and geometry. Cancel only
  // this animator's work; camera glides and other players are untouched.
  useEffect(() => {
    if (stage !== null) stage.animator.stop();
  }, [stage, deps.activePath]);

  // F-17: apply the flow's illustration choice to the animator
  useEffect(() => {
    if (stage === null) return;
    stage.animator.setIllustration(
      deps.illustration === undefined || deps.illustration === 'auto' ? null : deps.illustration,
    );
  }, [stage, deps.illustration]);

  const noopBeat = useMemo(
    () => ({ play: () => {}, stop: () => {}, pause: () => {}, resume: () => {}, settle: () => {} }),
    [],
  );
  const noopCam = useMemo(
    () => ({ focus: () => {}, save: () => {}, restoreSaved: () => {}, fitAll: () => {} }),
    [],
  );

  const textOf = useMemo(
    () => (path: string): string | null => {
      if (deps.textOf !== undefined) return deps.textOf(path);
      try {
        return manager.text(path);
      } catch {
        return null;
      }
    },
    [manager, deps.textOf],
  );

  const openAt = useMemo(
    () => (path: string): void => {
      if (deps.openAt !== undefined) {
        deps.openAt(path);
        return;
      }
      manager.openFile(path);
    },
    [manager, deps.openAt],
  );

  const player = useFlowPlayer({
    textOf,
    openFile: openAt,
    animator: stage === null ? noopBeat : stage.animator,
    camera: stage === null ? noopCam : stage.camera,
    clock: systemClock,
    currentViewport: () => canvas.ctrlRef.current?.viewport ?? { x: 0, y: 0, k: 1 },
  });

  // Canvas rects → the runner (screen space converted with the viewport).
  useEffect(() => {
    player.setRectProvider({
      rectOf: (id) => {
        const svg = canvas.svgRef.current;
        if (svg === null) return null;
        const viewport = canvas.ctrlRef.current?.viewport ?? { x: 0, y: 0, k: 1 };
        return canvasRectOf(svg, id, viewport);
      },
    });
  });

  // F-25: the closing card can export the canvas as it stands.
  return {
    ...player,
    exportSvg: () => {
      const svg = canvas.svgRef.current;
      if (svg === null) return;
      downloadText(svgToText(svg), 'flow.svg', 'image/svg+xml');
    },
    // Presentation navigation (bugs.md item 3): the presentation's advance
    // surface covers the canvas, so it forwards the reader's drag and wheel here.
    // `applyCamera` rather than `panBy`: the camera did not change the document,
    // so the code-sync bridge must not see a scene change.
    panBy: (dx: number, dy: number) => {
      const ctrl = canvas.ctrlRef.current;
      if (ctrl !== null) ctrl.applyCamera(panBy(ctrl.viewport, dx, dy));
    },
    zoomAt: (clientX: number, clientY: number, factor: number) => {
      const ctrl = canvas.ctrlRef.current;
      const svg = canvas.svgRef.current;
      if (ctrl === null || svg === null) return;
      const box = svg.getBoundingClientRect();
      ctrl.applyCamera(zoomAt(ctrl.viewport, { x: clientX - box.left, y: clientY - box.top }, factor));
    },
  };
}
