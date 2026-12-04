// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// Goal 12 performance budgets: the two workloads the stability plan names but the
// interaction-latency gates (opening a file, panning, zooming, resizing) never exercise.
//
// - **Preview grid.** The Diagrams home draws one read-only picture per card, a
//   dozen at a time, each a full parse → layout → serialized SVG. A card grid
//   that took a second per picture would look broken even though every single
//   preview is correct, so the budget is on the whole visible grid.
// - **Dense selection emphasis.** Selecting one object animates every connector
//   that touches it. On a hub with dozens of incident links the cost is per-link
//   DOM and animation-token construction, so the budget is on one selection on a
//   dense diagram rather than on an average one.
//
// Both run under `npm run test:perf`, which is deliberately **uninstrumented**:
// coverage instrumentation would measure the instrumenter as much as the code.
// jsdom has no layout or paint, so these are DOM-cost upper bounds; the browser
// frame baseline lives in `e2e/perf-baseline.spec.ts`. The numbers are logged on
// every run so a regression is visible in CI output, not only when it breaches
// the bound.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDocumentPreviewRenderer, type PreviewTheme } from '../preview/documentPreview';
import { SceneRenderer, type Scene, type SceneLink } from '../render/scenegraph';
import type { SceneObject } from '../render/shapes';
import type { Kind } from '../model/types';
import { SelectionEmphasis, incidentLinks } from '../../ui/selectionEmphasis';
import type { AnimHandle, AnimPlayer, Clock } from '../anim/ports';
import type { PathGeometry } from '../anim/engine';
import type { Doc } from '../model/types';
import type { Rect } from '../render/viewport';

const SVG_NS = 'http://www.w3.org/2000/svg';

function timed<T>(fn: () => T): { ms: number; result: T } {
  const t0 = performance.now();
  const result = fn();
  return { ms: performance.now() - t0, result };
}

async function timedAsync<T>(fn: () => Promise<T>): Promise<{ ms: number; result: T }> {
  const t0 = performance.now();
  const result = await fn();
  return { ms: performance.now() - t0, result };
}

/** A small but realistic drawing: imports none, enough objects to need layout. */
function source(i: number): string {
  const lines = ['pcd 1.0', `title "Card ${i}"`, 'layout auto LR', ''];
  for (let n = 0; n < 8; n++) {
    lines.push(`system s${n} "Service ${n}"`);
  }
  for (let n = 0; n + 1 < 8; n += 2) {
    lines.push(`s${n} -> s${n + 1} : "calls"`);
  }
  return lines.join('\n');
}

/** Theme tokens are CSS variables scoped to each preview host; jsdom does not
 *  resolve the cascade, so a per-host palette is served instead. */
function mockThemedPalette(): void {
  const computed = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const theme = (element as HTMLElement).dataset?.theme;
    if (theme !== 'light' && theme !== 'dark') return computed(element, pseudo);
    const dark = theme === 'dark';
    const values: Record<string, string> = {
      '--pc-bg': dark ? '#14161a' : '#ffffff',
      '--pc-panel-bg': dark ? '#1e2126' : '#ffffff',
      '--pc-canvas': dark ? '#0f1115' : '#fafafa',
      '--pc-ink': dark ? '#e6e8ec' : '#1b1f24',
      '--pc-link': dark ? '#9aa4b2' : '#5b6675',
    };
    return { getPropertyValue: (name: string) => values[name] ?? '' } as CSSStyleDeclaration;
  });
}

const CARDS = 24;

describe('Goal 12 perf — preview grid', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(`a visible grid of ${CARDS} cards renders inside the budget`, { timeout: 120_000 }, async () => {
    mockThemedPalette();
    const renderer = createDocumentPreviewRenderer();
    const sources = Array.from({ length: CARDS }, (_, i) => source(i));
    let drawn = 0;
    let slowest = 0;

    const { ms } = await timedAsync(async () => {
      for (let i = 0; i < CARDS; i++) {
        const card = await timedAsync(() =>
          renderer.render({
            path: `diagram-${i}.pcd`,
            source: sources[i]!,
            width: 320,
            height: 180,
            theme: (i % 2 === 0 ? 'light' : 'dark') as PreviewTheme,
          }),
        );
        if (card.result.kind !== 'svg') {
          throw new Error(`card ${i} did not draw: ${JSON.stringify(card.result)}`);
        }
        // Every card is a complete picture: the objects are in the SVG text, not
        // promised for later.
        expect(card.result.svg).toContain('pc-obj');
        drawn++;
        slowest = Math.max(slowest, card.ms);
      }
    });
    renderer.dispose();

    expect(drawn).toBe(CARDS);
    // Budget 1200 ms for the whole visible grid (the 300 ms open budget in the spec
    // applies to one opened file; a grid is many pictures, drawn one at a time). A miss
    // means the grid stalls while scrolling, which is what this measures.
    expect(ms).toBeLessThan(1200);
    console.log(
      `perf Goal12 preview-grid: ${CARDS} cards in ${ms.toFixed(1)} ms ` +
        `(${(ms / CARDS).toFixed(1)} ms/card, slowest ${slowest.toFixed(1)} ms)`,
    );
  });
});

const N = 300;
const HUB_LINKS = 60;

function denseScene(): { scene: Scene; hub: string } {
  const objects: SceneObject[] = [];
  const cols = 20;
  const kinds: Kind[] = ['system', 'component', 'datastore', 'queue'];
  for (let i = 0; i < N; i++) {
    objects.push({
      id: `o${i}`,
      kind: kinds[i % kinds.length]!,
      x: (i % cols) * 180,
      y: Math.floor(i / cols) * 120,
      w: 160,
      h: 60,
      name: `Object ${i}`,
    });
  }
  // One hub in the middle of the drawing with dozens of incident connectors:
  // the case where selecting an object is most expensive.
  const hubIndex = Math.floor(N / 2);
  const links: SceneLink[] = [];
  for (let i = 0; i < HUB_LINKS; i++) {
    const other = objects[(hubIndex + 7 + i * 4) % N]!;
    const hub = objects[hubIndex]!;
    // Alternate direction so incoming and outgoing are both represented.
    const outgoing = i % 2 !== 0;
    const points =
      outgoing
        ? [
            { x: hub.x + hub.w, y: hub.y + hub.h / 2 },
            { x: other.x, y: other.y + other.h / 2 },
          ]
        : [
            { x: other.x + other.w, y: other.y + other.h / 2 },
            { x: hub.x, y: hub.y + hub.h / 2 },
          ];
    links.push({
      id: `L${i}`,
      points,
      ...(i % 3 === 0 ? { dashed: true } : {}),
    });
  }
  return { scene: { objects, links }, hub: `o${hubIndex}` };
}

/** The dense document the emphasis projection reads — same links as the scene. */
function denseDoc(): { doc: Doc; hub: string } {
  const { hub } = denseScene();
  const hubIndex = Number(hub.slice(1));
  const objects = Array.from({ length: N }, (_, i) => ({
    id: `o${i}`,
    kind: 'system' as const,
    name: `Object ${i}`,
    pos: { line: i + 1 },
  }));
  const links = Array.from({ length: HUB_LINKS }, (_, i) => {
    const other = `o${(hubIndex + 7 + i * 4) % N}`;
    return i % 2 === 0
      ? { id: `L${i}`, from: other, to: hub, pos: { line: 1000 + i } }
      : { id: `L${i}`, from: hub, to: other, pos: { line: 1000 + i } };
  });
  return { doc: { version: 1, objects, links, groups: [], flows: [] } as unknown as Doc, hub };
}

const geometry: PathGeometry = {
  length: () => 240,
  pointAt: () => ({ x: 0, y: 0 }),
};

const inertPlayer: AnimPlayer = {
  animate: (): AnimHandle => ({ cancel: () => {} }),
};

/** Schedules nothing: emphasis reads its first turn only, so the measurement
 *  covers token construction and cannot depend on wall-clock looping. */
const quietClock: Clock = {
  delay: () => 1,
  cancel: () => {},
  now: () => 0,
};

describe('Goal 12 perf — dense selection emphasis', () => {
  it(`selecting the hub of a ${N}-object drawing animates ${HUB_LINKS} connectors inside the budget`, () => {
    const { scene, hub } = denseScene();
    const { doc } = denseDoc();
    const svg = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
    const renderer = new SceneRenderer(svg);
    renderer.render(scene);

    const rects = new Map<string, Rect>(
      scene.objects.map((o) => [o.id, { x: o.x, y: o.y, w: o.w, h: o.h }]),
    );
    const emphasis = new SelectionEmphasis({
      svg,
      rectOf: (id) => rects.get(id) ?? null,
      player: inertPlayer,
      geometry,
      clock: quietClock,
    });

    const projection = timed(() => incidentLinks(doc, hub));
    expect(projection.result).toHaveLength(HUB_LINKS);
    const started = timed(() => emphasis.show(projection.result, false));
    const onScreen = svg.querySelectorAll('.pc-emph-link').length;
    const stopped = timed(() => emphasis.stop());
    const total = projection.ms + started.ms + stopped.ms;

    // One emphasis container per incident connector while running, none after.
    expect(onScreen).toBe(HUB_LINKS);
    expect(svg.querySelectorAll('.pc-emph-link')).toHaveLength(0);
    // Budget 250 ms for one selection on a dense drawing (jsdom upper bound): a
    // selection that took longer would be felt as the click "sticking". Measured
    // here are the projection, one animation turn per connector and the cleanup.
    expect(total).toBeLessThan(250);
    console.log(
      `perf Goal12 selection-emphasis: ${HUB_LINKS}/${N} connectors ` +
        `${total.toFixed(1)} ms (projection ${projection.ms.toFixed(1)} / ` +
        `start ${started.ms.toFixed(1)} / cleanup ${stopped.ms.toFixed(1)})`,
    );
  });
});
