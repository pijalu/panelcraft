// SPDX-License-Identifier: GPL-3.0-only
// Selection emphasis (Goal 10): selecting a single object shows how it is wired
// — every connector that touches it animates at the same time, incoming and
// outgoing together, each on its own timeline — without starting a flow.
//
// Two pieces, deliberately separate:
// - `incidentLinks` is the pure projection: a document and one object id in,
//   BeatLink-compatible link descriptors out, in document order. No DOM, no
//   timers, so the selection rules are unit-testable on their own.
// - `SelectionEmphasis` is the owner: one FlowAnimator instance of its own (its
//   own channel, layer and handle set) plus the start/stop policy. Playback can
//   therefore run or stop without touching it, and vice versa.
import { useEffect, useRef } from 'preact/hooks';
import { FlowAnimator, type BeatCtx, type PathGeometry } from '../engine/anim/engine';
import { waapiPlayer, type AnimPlayer, type Clock } from '../engine/anim/ports';
import type { BeatLink } from '../engine/flows/plan';
import { canvasLinkId } from '../engine/model/linkOps';
import type { Doc, Link } from '../engine/model/types';
import type { Rect } from '../engine/render/viewport';
import { useMediaQuery } from './useMediaQuery';

/** Selection shape the canvas publishes (objects xor links). */
export interface SelectionIds {
  objects: string[];
  links: string[];
}

/**
 * The one connector descriptor for `link`, with the document's own direction:
 * emphasis never reverses a connector, so travel shows what the file says. The
 * canvas id keeps parallel connectors apart (`L7` and an anonymous `#12` are two
 * distinct links between the same pair of objects).
 */
function beatLink(link: Link, index: number): BeatLink {
  return {
    linkId: canvasLinkId(link, index),
    from: link.from,
    to: link.to,
    flipped: false,
    ...(link.style?.sparks === undefined ? {} : { sparks: link.style.sparks }),
    ...(link.style?.speed === undefined ? {} : { speed: link.style.speed }),
    ...(link.bidir === true ? { bidir: true } : {}),
  };
}

/**
 * Every connector touching `objectId`, in document order — incoming and outgoing
 * in one list, because the emphasis runs them together rather than as a
 * sequence. Unrelated connectors are excluded, and each link keeps its own
 * spark count, speed and bidirectional flag.
 */
export function incidentLinks(doc: Doc, objectId: string): BeatLink[] {
  const out: BeatLink[] = [];
  doc.links.forEach((link, index) => {
    if (link.from !== objectId && link.to !== objectId) return;
    out.push(beatLink(link, index));
  });
  return out;
}

/**
 * The only selection that emphasises connections: exactly one object and no
 * selected connector. A multi-selection or a selected link means the reader is
 * about to edit, not to read the wiring.
 */
export function emphasisObjectId(selection: SelectionIds): string | null {
  if (selection.links.length > 0) return null;
  return selection.objects.length === 1 ? selection.objects[0]! : null;
}

/** Identity of one emphasis run: same links and same motion preference means
 * "already running", so a re-render cannot restart the animation. */
function emphasisKey(links: readonly BeatLink[], reducedMotion: boolean): string {
  const parts = links.map(
    (l) => `${l.linkId}:${l.from}>${l.to}:${l.sparks ?? ''}:${l.speed ?? ''}:${l.bidir === true ? 'b' : ''}`,
  );
  return `${reducedMotion ? 'still' : 'move'}|${parts.join('|')}`;
}

export interface SelectionEmphasisDeps {
  svg: SVGSVGElement;
  /** World-space rect of a scene object (travel direction and ring geometry). */
  rectOf(id: string): Rect | null;
  player?: AnimPlayer;
  geometry?: PathGeometry;
  clock?: Clock;
}

/**
 * Owner of the selection-emphasis session. It holds a dedicated `FlowAnimator`,
 * so the beat's tokens live in another channel: stopping emphasis cannot remove
 * a playing beat, and starting a beat cannot cancel emphasis through the shared
 * SVG.
 */
export class SelectionEmphasis {
  private readonly deps: SelectionEmphasisDeps;
  private animator: FlowAnimator | null = null;
  private running: string | null = null;

  constructor(deps: SelectionEmphasisDeps) {
    this.deps = deps;
  }

  /** True while a session is on screen (tests and the shell read this). */
  get active(): boolean {
    return this.running !== null;
  }

  private ctx(): BeatCtx {
    return { rectOf: (id) => this.deps.rectOf(id) };
  }

  private animatorFor(reducedMotion: boolean): FlowAnimator {
    if (this.animator !== null) return this.animator;
    this.animator = new FlowAnimator(this.deps.svg, {
      player: this.deps.player ?? waapiPlayer(),
      ...(this.deps.geometry === undefined ? {} : { geometry: this.deps.geometry }),
      ...(this.deps.clock === undefined ? {} : { clock: this.deps.clock }),
      reducedMotion,
    });
    return this.animator;
  }

  /** Start (or keep) the session for `links`. An identical selection with the
   * same motion preference keeps running; anything else cancels the previous
   * handles before the new ones start. */
  show(links: readonly BeatLink[], reducedMotion: boolean): void {
    const key = emphasisKey(links, reducedMotion);
    if (key === this.running) return;
    this.stop();
    if (links.length === 0) return;
    this.running = key;
    this.animatorFor(reducedMotion).emphasize([...links], this.ctx(), { reducedMotion });
  }

  /** Cancel the session: handles, loop timers and the owner's own layer. */
  stop(): void {
    this.running = null;
    this.animator?.stopEmphasis();
  }
}

export interface SelectionEmphasisWiring {
  /** The editor's SVG, null until the canvas has mounted. */
  svg: SVGSVGElement | null;
  /** The open document (null while loading, absent, or on a parse error). */
  doc: Doc | null;
  /** Open file; a change replaces every id the session addresses. */
  activePath: string | null;
  selection: SelectionIds;
  rectOf(id: string): Rect | null;
  /** Playback or presentation owns the connectors while it runs. */
  suspended: boolean;
  /** The Diagrams home hides the editor, so a session would animate unseen. */
  hidden: boolean;
  /** A drag is moving objects: their geometry is mid-flight, so no sparks. */
  moving: boolean;
  /** Injected ports: production takes the WAAPI player, DOM geometry and the
   * system clock; tests replace them to stay deterministic. */
  ports?: { player?: AnimPlayer; geometry?: PathGeometry; clock?: Clock };
}

/**
 * Keep one emphasis session in step with the shell: a single-object selection
 * starts it immediately (no Play), and clearing or widening the selection,
 * switching file, starting playback, presenting, hiding the editor, changing the
 * reduced-motion preference or unmounting stops it.
 */
export function useSelectionEmphasis(w: SelectionEmphasisWiring): void {
  const ownerRef = useRef<SelectionEmphasis | null>(null);
  const rectRef = useRef(w.rectOf);
  rectRef.current = w.rectOf;
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');

  const objectId = emphasisObjectId(w.selection);
  const links =
    w.doc === null || objectId === null || w.hidden || w.suspended || w.moving
      ? []
      : incidentLinks(w.doc, objectId);

  useEffect(() => {
    const svg = w.svg;
    if (svg === null) {
      ownerRef.current?.stop();
      ownerRef.current = null;
      return;
    }
    ownerRef.current ??= new SelectionEmphasis({
      svg,
      rectOf: (id) => rectRef.current(id),
      ...w.ports,
    });
    // `show` is idempotent for an unchanged selection, so running on every
    // render is cheap and keeps the session honest after any state change.
    ownerRef.current.show(links, reduced);
  });

  useEffect(
    () => () => {
      ownerRef.current?.stop();
      ownerRef.current = null;
    },
    [],
  );
}
