// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// Canvas controller tests (M2-WP1/4/6 wiring): viewport, selection, drag with
// snap+guides, rubber band, link halo→commit, delete/undo/redo, quick-add,
// properties updates, group resize. addObject() centers shapes at `at`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { CanvasController, type Snapshot } from './CanvasController';
import { GRID_SIZE } from '../engine/render/snap';

const SVG_NS = 'http://www.w3.org/2000/svg';

let svg: SVGSVGElement;
let ctrl: CanvasController;
let snapshots: Snapshot[];

function stubRect(): void {
  svg.getBoundingClientRect = () =>
    ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, toJSON: () => ({}) }) as DOMRect;
}

function ptr(
  type: string,
  x: number,
  y: number,
  opts: Partial<MouseEventInit & { pointerId: number }> = {},
): MouseEvent {
  return new MouseEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    bubbles: true,
    cancelable: true,
    ...opts,
  });
}

function key(type: string, init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
}

beforeEach(() => {
  svg = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  stubRect();
  document.body.appendChild(svg);
  snapshots = [];
  ctrl = new CanvasController(svg, { onState: (s) => snapshots.push(s) });
});

afterEach(() => {
  ctrl.destroy();
  svg.remove();
});

const obj = (id: string) => {
  const o = ctrl.snapshot.objects.find((ob) => ob.id === id);
  if (!o) throw new Error(`missing ${id}`);
  return o;
};

const center = (id: string) => {
  const o = obj(id);
  return { x: o.x + o.w / 2, y: o.y + o.h / 2 };
};

const drag = (from: { x: number; y: number }, to: { x: number; y: number }): void => {
  svg.dispatchEvent(ptr('pointerdown', from.x, from.y));
  window.dispatchEvent(ptr('pointermove', to.x, to.y));
  window.dispatchEvent(ptr('pointerup', to.x, to.y));
};

/** pointerdown on an overlay handle element (halo/resize), then drag via window. */
const dragFromEl = (el: Element, to: { x: number; y: number }): void => {
  const x = Number(el.getAttribute('cx'));
  const y = Number(el.getAttribute('cy'));
  el.dispatchEvent(ptr('pointerdown', x, y));
  window.dispatchEvent(ptr('pointermove', to.x, to.y));
  window.dispatchEvent(ptr('pointerup', to.x, to.y));
};

describe('viewport (FR-C1)', () => {
  it('wheel pinch zooms around cursor', () => {
    const before = ctrl.viewport;
    svg.dispatchEvent(
      new WheelEvent('wheel', { clientX: 400, clientY: 300, deltaY: -120, ctrlKey: true, cancelable: true }),
    );
    const after = ctrl.viewport;
    expect(after.k).toBeGreaterThan(before.k);
  });

  it('plain wheel pans', () => {
    const before = ctrl.viewport;
    svg.dispatchEvent(new WheelEvent('wheel', { deltaX: 0, deltaY: 100, cancelable: true }));
    expect(ctrl.viewport.y).toBeLessThan(before.y);
  });

  it('zoom clamps to 400 %', () => {
    for (let i = 0; i < 30; i++) {
      svg.dispatchEvent(
        new WheelEvent('wheel', { clientX: 400, clientY: 300, deltaY: -120, ctrlKey: true, cancelable: true }),
      );
    }
    expect(ctrl.viewport.k).toBeLessThanOrEqual(4);
  });

  for (const [button, name] of [[1, 'middle'], [2, 'secondary']] as const) {
    it(`${name}-button drag pans without selecting, editing, or opening a context menu`, () => {
      ctrl.addObject('system', { x: 280, y: 230 });
      const beforeObjects = ctrl.snapshot.objects.map((o) => ({ ...o }));
      const beforeSelection = ctrl.snapshot.selection;
      const beforeUndo = ctrl.undo.size;
      const c = center('o1');
      const down = ptr('pointerdown', c.x, c.y, { button });

      svg.dispatchEvent(down);
      const nativeMenu = button === 2
        ? ptr('contextmenu', c.x, c.y, { button: 2 })
        : undefined;
      if (nativeMenu) svg.dispatchEvent(nativeMenu);
      window.dispatchEvent(ptr('pointermove', c.x + 60, c.y + 40, { button }));
      window.dispatchEvent(ptr('pointerup', c.x + 60, c.y + 40, { button }));

      expect(down.defaultPrevented).toBe(true);
      expect(ctrl.viewport).toEqual({ x: 60, y: 40, k: 1 });
      expect(ctrl.snapshot.objects).toEqual(beforeObjects);
      expect(ctrl.snapshot.selection).toEqual(beforeSelection);
      expect(ctrl.undo.size).toBe(beforeUndo);

      if (button === 2) expect(nativeMenu?.defaultPrevented).toBe(true);
    });
  }

  it('a stationary secondary click defers then preserves the context menu', () => {
    svg.dispatchEvent(ptr('pointerdown', 100, 100, { button: 2 }));
    const nativeMenu = ptr('contextmenu', 100, 100, { button: 2 });
    svg.dispatchEvent(nativeMenu);
    expect(nativeMenu.defaultPrevented).toBe(true);

    const deferredMenus: MouseEvent[] = [];
    svg.addEventListener('contextmenu', (event) => deferredMenus.push(event as MouseEvent));
    window.dispatchEvent(ptr('pointerup', 100, 100, { button: 2 }));
    expect(deferredMenus).toHaveLength(1);
    expect(deferredMenus[0]?.defaultPrevented).toBe(false);
  });

  it('space+drag pans; arrows pan; 0 resets', () => {
    window.dispatchEvent(key('keydown', { key: ' ' }));
    svg.dispatchEvent(ptr('pointerdown', 100, 100));
    window.dispatchEvent(ptr('pointermove', 160, 140));
    window.dispatchEvent(ptr('pointerup', 160, 140));
    window.dispatchEvent(key('keyup', { key: ' ' }));
    expect(ctrl.viewport.x).toBe(60);
    expect(ctrl.viewport.y).toBe(40);

    window.dispatchEvent(key('keydown', { key: 'ArrowLeft' }));
    expect(ctrl.viewport.x).toBe(100);
    window.dispatchEvent(key('keydown', { key: '0' }));
    expect(ctrl.viewport).toEqual({ x: 0, y: 0, k: 1 });
  });
});

describe('selection + drag (FR-C2/C4)', () => {
  // system 160×60 centered at (280,230) → top-left (200,200)
  beforeEach(() => {
    ctrl.addObject('system', { x: 280, y: 230 });
    expect(obj('o1')).toMatchObject({ x: 200, y: 200, w: 160, h: 60 });
  });

  it('click selects object; empty click clears', () => {
    const c = center('o1');
    svg.dispatchEvent(ptr('pointerdown', c.x, c.y));
    window.dispatchEvent(ptr('pointerup', c.x, c.y));
    expect(ctrl.snapshot.selection.objects).toEqual(['o1']);
    svg.dispatchEvent(ptr('pointerdown', 10, 10));
    window.dispatchEvent(ptr('pointerup', 10, 10));
    expect(ctrl.snapshot.selection.objects).toEqual([]);
  });

  it('hides editing chrome without clearing selection, including after later renders', () => {
    expect(svg.querySelector('.pc-obj.pc-selected')).not.toBeNull();
    expect(svg.querySelectorAll('.pc-resize-handle')).toHaveLength(8);

    ctrl.setEditingChromeVisible(false);
    expect(svg.querySelector('.pc-selected, .pc-link-selected')).toBeNull();
    expect(svg.querySelector('.pc-layer-overlay')?.childNodes).toHaveLength(0);
    expect(ctrl.snapshot.selection.objects).toEqual(['o1']);

    ctrl.updateObject('o1', { name: 'Still selected' });
    expect(svg.querySelector('.pc-selected, .pc-link-selected')).toBeNull();
    expect(svg.querySelector('.pc-layer-overlay')?.childNodes).toHaveLength(0);
    expect(ctrl.snapshot.selection.objects).toEqual(['o1']);

    ctrl.setEditingChromeVisible(true);
    expect(svg.querySelector('.pc-obj.pc-selected[data-id="o1"]')).not.toBeNull();
    expect(svg.querySelectorAll('.pc-resize-handle')).toHaveLength(8);
  });

  it('drag moves with grid snap and pushes one undo command', () => {
    const c = center('o1'); // (280,230)
    drag(c, { x: c.x + 10, y: c.y + 3 });
    expect(obj('o1').x).toBe(208); // 200+10 → snap(210) = 208
    expect(obj('o1').y).toBe(200); // 200+3 → snap(203) = 200
    expect(ctrl.undo.size).toBe(2); // add + move
    ctrl.undo.undo();
    expect(obj('o1').x).toBe(200);
    expect(obj('o1').y).toBe(200);
    expect(Number(GRID_SIZE)).toBe(8);
  });

  it('sub-threshold click does not push a move command', () => {
    const c = center('o1');
    const n = ctrl.undo.size;
    svg.dispatchEvent(ptr('pointerdown', c.x, c.y));
    window.dispatchEvent(ptr('pointermove', c.x + 1, c.y));
    window.dispatchEvent(ptr('pointerup', c.x + 1, c.y));
    expect(ctrl.undo.size).toBe(n);
  });

  it('alignment guide overrides grid snap (FR-C2)', () => {
    // o2 top-left at (500,400): center (580,430)
    ctrl.addObject('system', { x: 580, y: 430 });
    const c1 = center('o1'); // (280,230)
    // drag so o1's right edge (x+160) aligns to o2.x=500 → x=340 → dx=+140
    drag(c1, { x: c1.x + 140, y: c1.y + 70 });
    const o1 = obj('o1');
    expect(o1.x).toBe(340); // guide hit: exact alignment, no grid re-snap (grid would give 336/344)
    expect(o1.x + o1.w).toBe(500); // edge-aligned with o2.x
  });

  it('shift-click toggles multi-selection', () => {
    ctrl.addObject('system', { x: 580, y: 430 });
    const c1 = center('o1');
    svg.dispatchEvent(ptr('pointerdown', c1.x, c1.y));
    window.dispatchEvent(ptr('pointerup', c1.x, c1.y));
    const c2 = center('o2');
    svg.dispatchEvent(ptr('pointerdown', c2.x, c2.y, { shiftKey: true }));
    window.dispatchEvent(ptr('pointerup', c2.x, c2.y, { shiftKey: true }));
    expect(ctrl.snapshot.selection.objects.sort()).toEqual(['o1', 'o2']);
  });

  it('rubber band selects intersecting objects only', () => {
    ctrl.addObject('system', { x: 580, y: 430 }); // o2 at (500,400)..(660,460)
    drag({ x: 150, y: 150 }, { x: 600, y: 260 }); // covers o1, not o2 (y)
    expect(ctrl.snapshot.selection.objects).toEqual(['o1']);
  });
});

describe('link creation via halo (FR-C7)', () => {
  beforeEach(() => {
    ctrl.addObject('system', { x: 280, y: 230 }); // o1 (200,200)
    ctrl.addObject('system', { x: 580, y: 430 }); // o2 (500,400)
  });

  it('halo drag → ghost → commit an untyped link (F-08: no injected type)', () => {
    svg.dispatchEvent(ptr('pointerdown', center('o1').x, center('o1').y));
    window.dispatchEvent(ptr('pointerup', center('o1').x, center('o1').y));
    const halo = svg.querySelector('.pc-halo');
    if (!halo) throw new Error('no halo drawn');
    dragFromEl(halo, center('o2'));
    const links = ctrl.snapshot.links;
    expect(links).toHaveLength(1);
    expect(links[0]?.from).toBe('o1');
    expect(links[0]?.to).toBe('o2');
    expect(links[0]?.type).toBeUndefined();
    expect(svg.querySelectorAll('.pc-route')).toHaveLength(1);
    ctrl.undo.undo();
    expect(ctrl.snapshot.links).toHaveLength(0);
    ctrl.undo.redo();
    expect(ctrl.snapshot.links).toHaveLength(1);
  });

  it('ghost line visible during halo drag', () => {
    svg.dispatchEvent(ptr('pointerdown', center('o1').x, center('o1').y));
    window.dispatchEvent(ptr('pointerup', center('o1').x, center('o1').y));
    const halo = svg.querySelector('.pc-halo');
    if (!halo) throw new Error('no halo');
    const hx = Number(halo.getAttribute('cx'));
    const hy = Number(halo.getAttribute('cy'));
    halo.dispatchEvent(ptr('pointerdown', hx, hy));
    window.dispatchEvent(ptr('pointermove', 400, 300));
    expect(svg.querySelectorAll('.pc-ghost')).toHaveLength(1);
    window.dispatchEvent(ptr('pointerup', 400, 300));
    expect(ctrl.snapshot.links).toHaveLength(0);
  });

  it('clicking a route selects the link', () => {
    svg.dispatchEvent(ptr('pointerdown', center('o1').x, center('o1').y));
    window.dispatchEvent(ptr('pointerup', center('o1').x, center('o1').y));
    const halo = svg.querySelector('.pc-halo');
    if (!halo) throw new Error('no halo');
    dragFromEl(halo, center('o2'));
    const l = ctrl.snapshot.links[0];
    if (!l) throw new Error('no link');
    // horizontal-dominant route: (360,230) → channel x=430 → (500,430); click on channel
    svg.dispatchEvent(ptr('pointerdown', 430, 330));
    window.dispatchEvent(ptr('pointerup', 430, 330));
    expect(ctrl.snapshot.selection.links).toEqual([l.id]);
    expect(ctrl.snapshot.selection.objects).toEqual([]);
  });
});

describe('delete + undo/redo keys (FR-C9)', () => {
  beforeEach(() => {
    ctrl.addObject('system', { x: 280, y: 230 });
  });

  it('Delete removes selection; mod+z / mod+shift+z restore/re-delete', () => {
    const c = center('o1');
    svg.dispatchEvent(ptr('pointerdown', c.x, c.y));
    window.dispatchEvent(ptr('pointerup', c.x, c.y));
    window.dispatchEvent(key('keydown', { key: 'Delete' }));
    expect(ctrl.snapshot.objects).toHaveLength(0);
    window.dispatchEvent(key('keydown', { key: 'z', metaKey: true }));
    expect(ctrl.snapshot.objects).toHaveLength(1);
    window.dispatchEvent(key('keydown', { key: 'z', metaKey: true, shiftKey: true }));
    expect(ctrl.snapshot.objects).toHaveLength(0);
  });

  it('typing in inputs does not trigger canvas keys', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(key('keydown', { key: 'Delete' }));
    expect(ctrl.snapshot.objects).toHaveLength(1);
    input.remove();
  });

  it('quick-add keys 1..9 place objects at view center (FR-C3)', () => {
    window.dispatchEvent(key('keydown', { key: '1' })); // person
    window.dispatchEvent(key('keydown', { key: '6' })); // datastore
    expect(ctrl.snapshot.objects.map((o) => o.kind)).toEqual(['system', 'person', 'datastore']);
    window.dispatchEvent(key('keydown', { key: 'Escape' }));
    expect(ctrl.snapshot.selection.objects).toEqual([]);
  });
});

describe('properties + grid + resize', () => {
  // group 320×240 centered at (260,220) → top-left (100,100)
  beforeEach(() => {
    ctrl.addObject('group', { x: 260, y: 220 });
    expect(obj('o1')).toMatchObject({ x: 100, y: 100, w: 320, h: 240 });
  });

  it('updateObject patches fields with undo (FR-C6)', () => {
    ctrl.updateObject('o1', { name: 'Payments', technology: 'Java' });
    expect(obj('o1').name).toBe('Payments');
    ctrl.undo.undo();
    expect(obj('o1').name).not.toBe('Payments');
  });

  it('updateObject label text reaches the DOM', () => {
    ctrl.updateObject('o1', { name: 'Payments' });
    // A boundary's name is a caption in the label layer, so a member can never
    // be painted over it.
    const caption = svg.querySelector('.pc-caption[data-caption-for="o1"]');
    expect(caption?.textContent).toBe('Payments');
    expect(caption?.closest('.pc-layer-labels')).not.toBeNull();
  });

  it('a live custom icon reserves label space without a reload', () => {
    const before = obj('o1').w;
    ctrl.updateObject('o1', { style: { icon: 'cloud' } });
    expect(obj('o1').w).toBeGreaterThanOrEqual(before); // grow-only defaults may already fit
    expect(svg.querySelector('g[data-id="o1"] .pc-glyph-icon')).not.toBeNull();
    const label = svg.querySelector('.pc-caption[data-caption-for="o1"] text.pc-label');
    expect(Number(label?.getAttribute('x'))).toBeLessThan(obj('o1').w / 2);
  });

  it('grid draws the chosen type (UX08-WP05, FR-C2)', () => {
    // The fresh default is the subtle dots grid, so the first toggle hides it
    // and the second restores the remembered type.
    expect(ctrl.gridSettings()).toMatchObject({ type: 'dots', snap: true });
    expect(ctrl.toggleGrid()).toBe('off');
    expect(ctrl.toggleGrid()).toBe('dots');
  });

  it('grid visibility and snapping are independent (UX08-WP05)', () => {
    const noSnap = { version: 2 as const, type: 'lines' as const, snap: false, last: 'lines' as const };
    const snapped = { version: 2 as const, type: 'off' as const, snap: true, last: 'dots' as const };

    // Snapping off: the object follows the pointer exactly (13 px stays 13 px).
    ctrl.applyGrid(noSnap);
    const before = obj('o1').x;
    drag({ x: 260, y: 220 }, { x: 273, y: 233 });
    expect(obj('o1').x).toBe(before + 13);

    // Snapping on with the grid hidden: the move lands on the 8 px grid.
    ctrl.applyGrid(snapped);
    const moved = obj('o1').x;
    drag({ x: 273, y: 233 }, { x: 286, y: 246 });
    expect(obj('o1').x % GRID_SIZE).toBe(0);
    expect(obj('o1').x).not.toBe(moved + 13);
  });

  it('remembers the last visible grid type across the toggle', () => {
    ctrl.applyGrid({ version: 2, type: 'lines', snap: true, last: 'lines' });
    ctrl.toggleGrid();
    const off = ctrl.gridSettings();
    expect(off).toMatchObject({ type: 'off', last: 'lines', snap: true });
    ctrl.toggleGrid();
    expect(ctrl.gridSettings()).toMatchObject({ type: 'lines', last: 'lines' });
  });

  it('group resize via corner handle snaps far edge, anchors top-left (FR-C4)', () => {
    const c = center('o1');
    svg.dispatchEvent(ptr('pointerdown', c.x, c.y));
    window.dispatchEvent(ptr('pointerup', c.x, c.y));
    // F-13: eight anchors — the corner drag uses the south-east one
    const handle = svg.querySelector('.pc-resize-handle[data-handle="se"]');
    if (!handle) throw new Error('no se resize handle for group');
    // handle at (420,340); move +13,+5 → x2 snap(433)=432, y2 snap(345)=344
    dragFromEl(handle, { x: 433, y: 345 });
    const o = obj('o1');
    expect(o.x).toBe(100); // anchored
    expect(o.w).toBe(332);
    expect(o.h).toBe(244);
    ctrl.undo.undo();
    expect(obj('o1').w).toBe(320);
  });
});

describe('UX-06 equal-size resize interaction', () => {
  const seed = (): void => {
    ctrl.loadState({
      objects: [
        { id: 'target', kind: 'system', name: 'Target', x: 100, y: 100, w: 120, h: 60 },
        { id: 'match', kind: 'group', name: 'Wide', x: 400, y: 300, w: 200, h: 100 },
      ],
      links: [],
    });
    ctrl.setSelection(['target'], []);
  };

  const start = (handleName: string): Element => {
    const handle = svg.querySelector(`.pc-resize-handle[data-handle="${handleName}"]`);
    if (!handle) throw new Error(`missing ${handleName} handle`);
    handle.dispatchEvent(ptr('pointerdown', 0, 0));
    return handle;
  };

  it('shows an accessible group match only during resize and keeps one undo command', () => {
    seed();
    const undoBefore = ctrl.undo.size;
    start('e');
    window.dispatchEvent(ptr('pointermove', 296, 0));
    expect(obj('target').w).toBe(200);
    expect(svg.querySelectorAll('.pc-resize-cue-width')).toHaveLength(1);
    expect(svg.getAttribute('aria-description')).toContain('Wide');
    expect(snapshots.at(-1)?.objects.find((o) => o.id === 'target')?.w).toBe(120);
    window.dispatchEvent(ptr('pointerup', 296, 0));
    expect(snapshots.at(-1)?.objects.find((o) => o.id === 'target')?.w).toBe(200);
    expect(svg.querySelectorAll('.pc-resize-cue')).toHaveLength(0);
    expect(svg.hasAttribute('aria-description')).toBe(false);
    expect(ctrl.undo.size).toBe(undoBefore + 1);
    ctrl.undo.undo();
    expect(obj('target').w).toBe(120);
    expect(obj('target').size).toBeUndefined();
    ctrl.undo.redo();
    expect(obj('target').w).toBe(200);
  });

  it('clears cues on Escape without committing the drag', () => {
    seed();
    const undoBefore = ctrl.undo.size;
    start('e');
    window.dispatchEvent(ptr('pointermove', 296, 0));
    expect(svg.querySelectorAll('.pc-resize-cue')).toHaveLength(1);
    window.dispatchEvent(key('keydown', { key: 'Escape' }));
    expect(svg.querySelectorAll('.pc-resize-cue')).toHaveLength(0);
    expect(svg.hasAttribute('aria-description')).toBe(false);
    expect(obj('target').w).toBe(120);
    expect(obj('target').size).toBeUndefined();
    window.dispatchEvent(ptr('pointerup', 296, 0));
    expect(ctrl.undo.size).toBe(undoBefore);
  });

  it('matches read-only imported geometry without mutating the ghost', () => {
    ctrl.loadState({
      objects: [{ id: 'target', kind: 'system', x: 100, y: 100, w: 120, h: 60 }],
      links: [],
    });
    ctrl.setGhosts([{
      id: 'imported', path: 'library.pcd', kind: 'system', name: 'Imported',
      x: 400, y: 300, w: 200, h: 96,
    }]);
    ctrl.setSelection(['target'], []);
    start('se');
    window.dispatchEvent(ptr('pointermove', 296, 192));
    expect(obj('target')).toMatchObject({ w: 200, h: 96 });
    expect(svg.querySelectorAll('.pc-resize-cue')).toHaveLength(2);
    expect(svg.getAttribute('aria-description')).toContain('Imported');
    expect(ctrl.snapshot.objects).toHaveLength(1);
    expect(svg.querySelector('g.pc-obj[data-id="imported"] rect.pc-shape')?.getAttribute('width')).toBe('200');
    window.dispatchEvent(ptr('pointerup', 296, 192));
  });
});

describe('UX-08 size hints during resize (WP06)', () => {
  const seed = (): void => {
    ctrl.loadState({
      objects: [
        { id: 'target', kind: 'system', name: 'Target', x: 100, y: 100, w: 120, h: 60 },
        { id: 'peer', kind: 'group', name: 'Peer', x: 400, y: 300, w: 200, h: 100 },
      ],
      links: [],
    });
    ctrl.setSelection(['target', 'peer'], []);
  };

  const start = (handleName: string): void => {
    const handle = svg.querySelector(`.pc-resize-handle[data-handle="${handleName}"]`);
    if (!handle) throw new Error(`missing ${handleName} handle`);
    handle.dispatchEvent(ptr('pointerdown', 0, 0));
  };

  it('describes the active size and every other selected object without any match', () => {
    seed();
    start('e');
    // 237 snaps to 240 → width 140, which is nowhere near the 200 peer width.
    window.dispatchEvent(ptr('pointermove', 237, 0));
    expect(obj('target').w).toBe(140);
    expect(svg.querySelectorAll('.pc-resize-cue')).toHaveLength(0);

    const active = svg.querySelector('.pc-size-hint-active');
    expect(active?.getAttribute('data-id')).toBe('target');
    expect(active?.textContent).toBe('140 × 60');
    const peer = svg.querySelector('[data-testid="size-hint-peer"]');
    expect(peer?.textContent).toBe('200 × 100');
    expect(svg.querySelectorAll('.pc-size-hint')).toHaveLength(2);

    // Screen-readable, announced once through the canvas description.
    expect(svg.getAttribute('aria-description')).toContain('140 × 60');
    window.dispatchEvent(ptr('pointerup', 237, 0));
  });

  it('keeps equal-size references visually distinct from the plain size hints', () => {
    seed();
    start('e');
    window.dispatchEvent(ptr('pointermove', 296, 0));
    expect(obj('target').w).toBe(200);
    expect(svg.querySelectorAll('.pc-resize-cue-width')).toHaveLength(1);
    const active = svg.querySelector('.pc-size-hint-active');
    expect(active?.textContent).toBe('200 × 60');
    expect(svg.querySelectorAll('.pc-size-hint')).toHaveLength(2);
    window.dispatchEvent(ptr('pointerup', 296, 0));
  });

  it('clears every hint on Escape and on commit, keeping one undo entry', () => {
    seed();
    const undoBefore = ctrl.undo.size;
    start('e');
    window.dispatchEvent(ptr('pointermove', 237, 0));
    expect(svg.querySelectorAll('.pc-size-hint')).toHaveLength(2);
    window.dispatchEvent(key('keydown', { key: 'Escape' }));
    expect(svg.querySelectorAll('.pc-size-hint')).toHaveLength(0);
    expect(obj('target').w).toBe(120);
    window.dispatchEvent(ptr('pointerup', 237, 0));
    expect(ctrl.undo.size).toBe(undoBefore);

    // Escape also drops the selection, so the same objects are picked again.
    ctrl.setSelection(['target', 'peer'], []);
    start('e');
    window.dispatchEvent(ptr('pointermove', 237, 0));
    window.dispatchEvent(ptr('pointerup', 237, 0));
    expect(svg.querySelectorAll('.pc-size-hint')).toHaveLength(0);
    expect(ctrl.undo.size).toBe(undoBefore + 1);
    // The non-active selection never changed size.
    expect(obj('peer')).toMatchObject({ w: 200, h: 100 });
  });
});

describe('link visual model (F-12)', () => {
  const seed = (): void => {
    ctrl.loadState({
      objects: [
        { id: 'o1', kind: 'system', x: 0, y: 0, w: 160, h: 60, name: 'A' },
        { id: 'o2', kind: 'system', x: 300, y: 0, w: 160, h: 60, name: 'B' },
      ],
      links: [{ id: 'L1', from: 'o1', to: 'o2' }],
    });
  };

  it('Shift+A cycles the selected link head through the marker shapes', () => {
    seed();
    ctrl.setSelection([], ['L1']);
    const heads: string[] = [];
    for (let i = 0; i < 3; i++) {
      window.dispatchEvent(key('keydown', { key: 'A', shiftKey: true }));
      heads.push(ctrl.snapshot.links[0]?.head ?? 'arrow');
    }
    expect(heads).toEqual(['open', 'diamond', 'circle']);
  });

  it('Shift+A is undoable as one command per press', () => {
    seed();
    ctrl.setSelection([], ['L1']);
    window.dispatchEvent(key('keydown', { key: 'A', shiftKey: true }));
    expect(ctrl.snapshot.links[0]?.head).toBe('open');
    ctrl.undo.undo();
    expect(ctrl.snapshot.links[0]?.head).toBeUndefined();
  });

  it('renders the marker for the selected head/tail model', () => {
    seed();
    ctrl.updateLink('L1', { head: 'diamond', tail: 'circle', line: 'dotted', width: 3 });
    const path = svg.querySelector('g.pc-link[data-id="L1"] path.pc-route')!;
    expect(path.getAttribute('marker-end')).toBe('url(#pc-marker-diamond)');
    expect(path.getAttribute('marker-start')).toBe('url(#pc-marker-circle)');
    expect(path.getAttribute('stroke-width')).toBe('3');
    expect(svg.querySelector('g.pc-link[data-id="L1"]')!.classList.contains('pc-dotted')).toBe(true);
  });

  it('applies per-link route modes to the rendered path', () => {
    seed();
    ctrl.loadState({
      objects: ctrl.snapshot.objects,
      links: ctrl.snapshot.links.map((l) => ({ ...l, waypoints: [[150, 100]] })),
    });
    ctrl.updateLink('L1', { route: 'curved' });
    expect(svg.querySelector('g.pc-link[data-id="L1"] path.pc-route')!.getAttribute('d')).toContain(' C ');
    ctrl.updateLink('L1', { route: 'straight' });
    expect(svg.querySelector('g.pc-link[data-id="L1"] path.pc-route')!.getAttribute('d')).not.toContain(' C ');
  });
});

describe('C4 boundary routing', () => {
  it('routes through a containing boundary instead of treating it as a solid obstacle', () => {
    ctrl.loadState({
      objects: [
        { id: 'a', kind: 'person', x: 0, y: 100, w: 120, h: 72, size: { w: 120, h: 72 } },
        { id: 'b', kind: 'container', x: 300, y: 106, w: 160, h: 60, size: { w: 160, h: 60 } },
        { id: 'boundary', kind: 'group', x: 130, y: 40, w: 60, h: 180, size: { w: 60, h: 180 } },
      ],
      links: [{ id: 'L1', from: 'a', to: 'b' }],
    });
    const path = svg.querySelector('g.pc-link[data-id="L1"] path.pc-route')!;
    expect(path.getAttribute('d')?.match(/L/g)).toHaveLength(1);
  });
});

describe('clipboard + alignment (F-19)', () => {
  const seed = (): void => {
    ctrl.loadState({
      objects: [
        { id: 'o1', kind: 'system', x: 100, y: 100, w: 160, h: 60, name: 'A' },
        { id: 'o2', kind: 'system', x: 400, y: 200, w: 160, h: 60, name: 'B' },
      ],
      links: [{ id: 'L1', from: 'o1', to: 'o2' }],
    });
  };

  it('copy + paste remaps ids and keeps the internal link', () => {
    seed();
    ctrl.setSelection(['o1', 'o2'], ['L1']);
    expect(ctrl.copySelected()).toBe(true);
    const pasted = ctrl.pasteCopied();
    expect(pasted).toHaveLength(2);
    const ids = ctrl.snapshot.objects.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length); // four unique ids
    const links = ctrl.snapshot.links;
    expect(links).toHaveLength(2);
    const copy = links.find((l) => !['L1'].includes(l.id))!;
    expect(pasted).toContain(copy.from);
    expect(pasted).toContain(copy.to);
    ctrl.undo.undo();
    expect(ctrl.snapshot.objects).toHaveLength(2);
  });

  it('duplicate never reuses an id, even repeated', () => {
    seed();
    ctrl.setSelection(['o1']);
    ctrl.duplicateSelected();
    ctrl.duplicateSelected();
    const ids = ctrl.snapshot.objects.map((o) => o.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
  });

  it('align left is one undoable command', () => {
    seed();
    ctrl.setSelection(['o1', 'o2']);
    ctrl.alignSelected('left');
    expect(ctrl.snapshot.objects.map((o) => o.x)).toEqual([100, 100]);
    ctrl.undo.undo();
    expect(ctrl.snapshot.objects.map((o) => o.x).sort()).toEqual([100, 400]);
  });

  it('equal size gives both objects the largest box', () => {
    ctrl.loadState({
      objects: [
        { id: 'o1', kind: 'system', x: 0, y: 0, w: 100, h: 60 },
        { id: 'o2', kind: 'system', x: 200, y: 0, w: 200, h: 40 },
      ],
      links: [],
    });
    ctrl.setSelection(['o1', 'o2']);
    ctrl.equalSizeSelected();
    expect(ctrl.snapshot.objects.map((o) => [o.w, o.h])).toEqual([[200, 60], [200, 60]]);
  });
});

describe('endpoint anchor dragging (CX-01)', () => {
  beforeEach(() => {
    ctrl.loadState({
      objects: [
        { id: 'a', kind: 'person', x: 0, y: 0, w: 160, h: 60, name: 'A' },
        { id: 'b', kind: 'datastore', x: 400, y: 200, w: 160, h: 80, name: 'B' },
      ],
      links: [{ id: 'L1', from: 'a', to: 'b', waypoints: [[260, 100]] }],
    });
    ctrl.setSelection([], ['L1']);
  });

  it('shows both endpoints alongside waypoints and keeps one undo per drag', () => {
    expect(svg.querySelectorAll('.pc-endpoint')).toHaveLength(2);
    expect(svg.querySelectorAll('.pc-waypoint')).toHaveLength(1);
    const undoBefore = ctrl.undo.size;
    dragFromEl(svg.querySelector('.pc-endpoint[data-end="from"]')!, { x: 80, y: 20 });
    expect(ctrl.snapshot.links[0]?.fromAnchor).toBe(0.125);
    expect(ctrl.undo.size).toBe(undoBefore + 1);
    dragFromEl(svg.querySelector('.pc-endpoint[data-end="to"]')!, { x: 420, y: 240 });
    expect(ctrl.snapshot.links[0]?.toAnchor).toBe(0.875);
    expect(ctrl.undo.size).toBe(undoBefore + 2);
    const d = svg.querySelector('g.pc-link[data-id="L1"] path.pc-route')!.getAttribute('d');
    expect(d).toContain('M 80 0');
    expect(d).toContain('400 240');
    ctrl.undo.undo();
    expect(ctrl.snapshot.links[0]?.toAnchor).toBeUndefined();
    ctrl.undo.undo();
    expect(ctrl.snapshot.links[0]?.fromAnchor).toBeUndefined();
    ctrl.undo.redo();
    expect(ctrl.snapshot.links[0]?.fromAnchor).toBe(0.125);
  });

  it('clamps an outside drop to a corner and Escape restores the original anchor', () => {
    const handle = svg.querySelector('.pc-endpoint[data-end="from"]')!;
    handle.dispatchEvent(ptr('pointerdown', 0, 0));
    window.dispatchEvent(ptr('pointermove', 200, -40));
    expect(ctrl.snapshot.links[0]?.fromAnchor).toBe(0.25);
    window.dispatchEvent(key('keydown', { key: 'Escape' }));
    expect(ctrl.snapshot.links[0]?.fromAnchor).toBeUndefined();
    expect(svg.querySelectorAll('.pc-endpoint')).toHaveLength(0);
  });
});

describe('waypoint dragging (F-19)', () => {
  beforeEach(() => {
    ctrl.loadState({
      objects: [
        { id: 'o1', kind: 'system', x: 0, y: 0, w: 160, h: 60, name: 'A' },
        { id: 'o2', kind: 'system', x: 400, y: 200, w: 160, h: 60, name: 'B' },
      ],
      links: [{ id: 'L1', from: 'o1', to: 'o2', waypoints: [[200, 120]] }],
    });
  });

  it('exposes drag handles for the selected link and moves the waypoint', () => {
    ctrl.setSelection([], ['L1']);
    const handle = svg.querySelector('.pc-waypoint');
    expect(handle).not.toBeNull();
    expect(handle!.getAttribute('data-wp-index')).toBe('0');

    dragFromEl(handle as Element, { x: 260, y: 160 });
    const wp = ctrl.snapshot.links[0]?.waypoints?.[0];
    expect(wp).toBeDefined();
    expect(wp![0]).not.toBe(200); // moved
    // snapped to the 8 px grid
    expect(wp![0] % 8).toBe(0);
    expect(wp![1] % 8).toBe(0);
  });

  it('the waypoint drag is one undoable command', () => {
    ctrl.setSelection([], ['L1']);
    const handle = svg.querySelector('.pc-waypoint') as Element;
    dragFromEl(handle, { x: 260, y: 160 });
    expect(ctrl.snapshot.links[0]?.waypoints?.[0]).not.toEqual([200, 120]);
    ctrl.undo.undo();
    expect(ctrl.snapshot.links[0]?.waypoints?.[0]).toEqual([200, 120]);
  });
});

describe('object stacking (CX-03)', () => {
  beforeEach(() => {
    ctrl.loadState({
      objects: [
        { id: 'auto', kind: 'system', x: 0, y: 0, w: 100, h: 60 },
        { id: 'front', kind: 'system', x: 0, y: 0, w: 100, h: 60, z: 2 },
        { id: 'back', kind: 'system', x: 0, y: 0, w: 100, h: 60, z: -1 },
      ],
      links: [],
    });
  });

  it('keeps document state order but renders and selects by effective z', () => {
    expect(ctrl.snapshot.objects.map((o) => o.id)).toEqual(['auto', 'front', 'back']);
    const order = [...svg.querySelectorAll('.pc-layer-objects .pc-obj')].map((el) => el.getAttribute('data-id'));
    expect(order).toEqual(['back', 'auto', 'front']);
    svg.dispatchEvent(ptr('pointerdown', 50, 30));
    window.dispatchEvent(ptr('pointerup', 50, 30));
    expect(ctrl.snapshot.selection.objects).toEqual(['front']);
  });

  it('makes z edits undoable and reorders both rendering and hit-testing', () => {
    ctrl.updateObject('front', { z: -2 });
    expect(obj('front').z).toBe(-2);
    const order = [...svg.querySelectorAll('.pc-layer-objects .pc-obj')].map((el) => el.getAttribute('data-id'));
    expect(order).toEqual(['front', 'back', 'auto']);
    svg.dispatchEvent(ptr('pointerdown', 50, 30));
    window.dispatchEvent(ptr('pointerup', 50, 30));
    expect(ctrl.snapshot.selection.objects).toEqual(['auto']);
    ctrl.undo.undo();
    expect(obj('front').z).toBe(2);
    ctrl.undo.redo();
    expect(obj('front').z).toBe(-2);
    ctrl.updateObject('front', { z: undefined });
    expect(obj('front').z).toBeUndefined();
  });
});

describe('keyboard object navigation (F-22)', () => {
  beforeEach(() => {
    ctrl.loadState({
      objects: [
        { id: 'o1', kind: 'system', x: 0, y: 0, w: 100, h: 60, name: 'A' },
        { id: 'o2', kind: 'system', x: 400, y: 0, w: 100, h: 60, name: 'B' },
        { id: 'o3', kind: 'system', x: 0, y: 300, w: 100, h: 60, name: 'C' },
      ],
      links: [],
    });
  });

  it('scene nodes are reachable: role, tabindex and an accessible label', () => {
    const el = svg.querySelector('g.pc-obj[data-id="o1"]')!;
    expect(el.getAttribute('role')).toBe('button');
    expect(el.getAttribute('tabindex')).toBe('-1');
    expect(el.getAttribute('aria-label')).toBe('system A');
  });

  it('Tab roves focus through the objects and selects them', () => {
    window.dispatchEvent(key('keydown', { key: 'Tab' }));
    expect(ctrl.snapshot.selection.objects).toEqual(['o1']);
    window.dispatchEvent(key('keydown', { key: 'Tab' }));
    expect(ctrl.snapshot.selection.objects).toEqual(['o2']);
    window.dispatchEvent(key('keydown', { key: 'Tab', shiftKey: true }));
    expect(ctrl.snapshot.selection.objects).toEqual(['o1']);
  });

  it('an inert surface takes no keyboard input: the home never edits the hidden drawing', () => {
    // The Diagrams home keeps the editor mounted inside an inert wrapper.
    window.dispatchEvent(key('keydown', { key: 'Tab' }));
    expect(ctrl.snapshot.selection.objects).toEqual(['o1']);
    const host = document.createElement('div');
    host.setAttribute('inert', '');
    document.body.appendChild(host);
    host.appendChild(svg);
    window.dispatchEvent(key('keydown', { key: 'Delete' }));
    window.dispatchEvent(key('keydown', { key: '1' }));
    window.dispatchEvent(key('keydown', { key: 'Tab' }));
    expect(ctrl.snapshot.objects.map((o) => o.id)).toEqual(['o1', 'o2', 'o3']);
    expect(ctrl.snapshot.selection.objects).toEqual(['o1']);
    expect(ctrl.undo.canUndo).toBe(false);
    // Leaving the inert surface hands the keyboard straight back.
    host.removeAttribute('inert');
    window.dispatchEvent(key('keydown', { key: 'Tab' }));
    expect(ctrl.snapshot.selection.objects).toEqual(['o2']);
    host.remove();
  });

  it('arrow keys pick the nearest object in that direction', () => {
    ctrl.focusObject('o1');
    window.dispatchEvent(key('keydown', { key: 'ArrowRight' }));
    expect(ctrl.snapshot.selection.objects).toEqual(['o2']);
    ctrl.focusObject('o1');
    window.dispatchEvent(key('keydown', { key: 'ArrowDown' }));
    expect(ctrl.snapshot.selection.objects).toEqual(['o3']);
  });

  it('F2 renames the focused object (routed through the rename request)', () => {
    const requested: string[] = [];
    const c2 = new CanvasController(svg, { onRenameRequest: (id) => requested.push(id) });
    c2.loadState({
      objects: [{ id: 'o9', kind: 'system', x: 0, y: 0, w: 100, h: 60, name: 'Z' }],
      links: [],
    });
    c2.setSelection(['o9']);
    window.dispatchEvent(key('keydown', { key: 'F2' }));
    expect(requested).toEqual(['o9']);
    c2.destroy();
  });
});

describe('state notifications', () => {
  it('onState fires on mutations', () => {
    const spy = vi.fn();
    const c2 = new CanvasController(svg, { onState: spy });
    c2.addObject('note', { x: 50, y: 50 });
    expect(spy).toHaveBeenCalled();
    c2.destroy();
  });

  // BUG-08: undo/redo repaint the canvas but must also publish a snapshot, or
  // every panel that reads the selected object/link from `onState` keeps showing
  // the pre-undo values (the properties radio group did exactly that).
  it('onState fires when a command is undone and re-applied, with the new values', () => {
    const spy = vi.fn();
    const c2 = new CanvasController(svg, { onState: spy });
    c2.loadState({
      objects: [
        { id: 'a', kind: 'system', name: 'A', x: 100, y: 100, w: 120, h: 60 },
        { id: 'b', kind: 'system', name: 'B', x: 400, y: 100, w: 120, h: 60 },
      ],
      links: [{ id: 'L1', from: 'a', to: 'b' }],
    });
    c2.updateLink('L1', { line: 'dashed' });
    expect(c2.snapshot.links[0]?.line).toBe('dashed');

    spy.mockClear();
    expect(c2.undoCommand()).toBe(true);
    expect(spy).toHaveBeenCalled();
    expect(spy.mock.calls.at(-1)?.[0].links[0]?.line).toBeUndefined();

    spy.mockClear();
    expect(c2.redoCommand()).toBe(true);
    expect(spy).toHaveBeenCalled();
    expect(spy.mock.calls.at(-1)?.[0].links[0]?.line).toBe('dashed');
    c2.destroy();
  });

  it('publishes an explicit link rename and its inverse through undo/redo', () => {
    const spy = vi.fn();
    const c2 = new CanvasController(svg, { onState: spy });
    c2.loadState({
      objects: [
        { id: 'a', kind: 'system', name: 'A', x: 100, y: 100, w: 120, h: 60 },
        { id: 'b', kind: 'system', name: 'B', x: 400, y: 100, w: 120, h: 60 },
      ],
      links: [{ id: 'L1', from: 'a', to: 'b' }],
    });
    c2.setSelection([], ['L1']);
    spy.mockClear();

    c2.updateLink('L1', { id: 'orders' });
    expect(spy.mock.calls.at(-1)?.[0]).toMatchObject({
      links: [{ id: 'orders' }],
      selection: { links: ['orders'] },
      linkRename: { from: 'L1', to: 'orders' },
    });

    c2.undoCommand();
    expect(spy.mock.calls.at(-1)?.[0]).toMatchObject({
      links: [{ id: 'L1' }],
      linkRename: { from: 'orders', to: 'L1' },
    });
    c2.redoCommand();
    expect(spy.mock.calls.at(-1)?.[0]).toMatchObject({
      links: [{ id: 'orders' }],
      linkRename: { from: 'L1', to: 'orders' },
    });
    c2.destroy();
  });
});

describe('M6 session fade + positions (FR-V1/V2/V3)', () => {
  it('setFaded applies pc-faded classes without emitting state or touching undo', () => {
    ctrl.addObject('system', { x: 10, y: 10 });
    const id = ctrl.snapshot.objects[0]!.id;
    const before = snapshots.length;
    ctrl.setFaded([id], []);
    expect(svg.querySelector('g.pc-obj')?.classList.contains('pc-faded')).toBe(true);
    expect(snapshots.length).toBe(before); // visual only — no state emit
    ctrl.setFaded([], []);
    expect(svg.querySelector('g.pc-obj')?.classList.contains('pc-faded')).toBe(false);
  });

  it('applyPositions moves objects + recomputes routes, not undoable, not persisted', () => {
    ctrl.addObject('system', { x: 10, y: 10 });
    ctrl.addObject('datastore', { x: 300, y: 200 });
    const [a, b] = ctrl.snapshot.objects.map((o) => o.id);
    const undoDepthBefore = ctrl.undo.size;
    ctrl.applyPositions({ [a!]: { x: 500, y: 400 }, [b!]: { x: 40, y: 20 } });
    const o1 = obj(a!);
    expect({ x: o1.x, y: o1.y }).toEqual({ x: 500, y: 400 });
    expect(obj(b!).y).toBe(20);
    expect(snapshots.length).toBeGreaterThan(0); // re-render emits (session state)
    const undoDepthAfter = ctrl.undo.size;
    expect(undoDepthAfter).toBe(undoDepthBefore); // not undoable
  });

  it('currentPositions returns top-left coords keyed by id', () => {
    ctrl.addObject('system', { x: 15, y: 25 });
    const id = ctrl.snapshot.objects[0]!.id;
    expect(ctrl.currentPositions()[id]).toEqual({ x: obj(id).x, y: obj(id).y });
  });

  it('applyPositions ignores unknown ids', () => {
    ctrl.addObject('system', { x: 15, y: 25 });
    const id = ctrl.snapshot.objects[0]!.id;
    ctrl.applyPositions({ ghost: { x: 1, y: 1 } });
    expect(obj(id).x).not.toBe(1);
  });

  it('reveal paints the selection immediately (search/deps jump, M6)', () => {
    ctrl.addObject('system', { x: 15, y: 25 });
    const id = ctrl.snapshot.objects[0]!.id;
    ctrl.reveal(id);
    const g = svg.querySelector(`g.pc-obj[data-id="${id}"]`);
    expect(g?.classList.contains('pc-selected')).toBe(true); // rendered now
    const world = svg.querySelector('.pc-world')?.getAttribute('transform');
    expect(world).not.toBe('translate(0 0) scale(1)'); // camera centered
    ctrl.reveal('ghost'); // unknown id: no-op, selection untouched
    expect(svg.querySelector(`g.pc-obj[data-id="${id}"]`)?.classList.contains('pc-selected')).toBe(true);
  });
});

describe('properties request (UX08-WP08)', () => {
  const seed = (): void => {
    ctrl.loadState({
      objects: [
        { id: 'o1', kind: 'system', x: 0, y: 0, w: 160, h: 60, name: 'A' },
        { id: 'o2', kind: 'system', x: 300, y: 0, w: 160, h: 60, name: 'B' },
      ],
      links: [{ id: 'L1', from: 'o1', to: 'o2' }],
    });
  };
  /** A point on L1's route between the two shapes (y = vertical centre). */
  const onRoute = (): MouseEvent => new MouseEvent('dblclick', {
    clientX: 230, clientY: 30, button: 0, bubbles: true, cancelable: true,
  });

  it('double-clicking link geometry asks for its properties', () => {
    const asked: Array<{ kind: string; id: string }> = [];
    const renames: string[] = [];
    const c2 = new CanvasController(svg, {
      onPropertiesRequest: (r) => asked.push(r),
      onRenameRequest: (id) => renames.push(id),
    });
    c2.loadState(ctrl.snapshot);
    c2.loadState({
      objects: [
        { id: 'o1', kind: 'system', x: 0, y: 0, w: 160, h: 60, name: 'A' },
        { id: 'o2', kind: 'system', x: 300, y: 0, w: 160, h: 60, name: 'B' },
      ],
      links: [{ id: 'L1', from: 'o1', to: 'o2' }],
    });
    svg.dispatchEvent(onRoute());
    expect(asked).toEqual([{ kind: 'link', id: 'L1' }]);
    expect(renames).toEqual([]);
    c2.destroy();
  });

  it('double-clicking an object still starts inline rename (non-regression)', () => {
    seed();
    const asked: string[] = [];
    const renames: string[] = [];
    const c2 = new CanvasController(svg, {
      onPropertiesRequest: (r) => asked.push(r.id),
      onRenameRequest: (id) => renames.push(id),
    });
    c2.loadState(ctrl.snapshot);
    svg.dispatchEvent(new MouseEvent('dblclick', { clientX: 80, clientY: 30, bubbles: true }));
    expect(renames).toEqual(['o1']);
    expect(asked).toEqual([]);
    c2.destroy();
  });

  it('Enter opens properties when exactly one link is selected', () => {
    seed();
    const asked: Array<{ kind: string; id: string }> = [];
    const c2 = new CanvasController(svg, { onPropertiesRequest: (r) => asked.push(r) });
    c2.loadState(ctrl.snapshot);
    c2.setSelection([], ['L1']);
    window.dispatchEvent(key('keydown', { key: 'Enter' }));
    expect(asked).toEqual([{ kind: 'link', id: 'L1' }]);
    c2.destroy();
  });

  it('Enter keeps roving object selection and ignores typing in a field', () => {
    seed();
    const asked: string[] = [];
    const c2 = new CanvasController(svg, { onPropertiesRequest: (r) => asked.push(r.id) });
    c2.loadState(ctrl.snapshot);
    c2.setSelection([], ['L1']);
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(key('keydown', { key: 'Enter' }));
    expect(asked).toEqual([]);
    input.remove();
    c2.destroy();
  });

  it('leaves Enter on a focused shell control to that control (UX08-WP12)', () => {
    seed();
    const asked: string[] = [];
    const c2 = new CanvasController(svg, { onPropertiesRequest: (r) => asked.push(r.id) });
    c2.loadState(ctrl.snapshot);
    c2.setSelection([], ['L1']);
    const button = document.createElement('button');
    document.body.appendChild(button);
    const ev = key('keydown', { key: 'Enter' });
    button.dispatchEvent(ev);
    expect(asked).toEqual([]);
    expect(ev.defaultPrevented).toBe(false);
    button.remove();
    c2.destroy();
  });

  it('openProperties() serves the same path for the context menu', () => {
    seed();
    const asked: Array<{ kind: string; id: string }> = [];
    const c2 = new CanvasController(svg, { onPropertiesRequest: (r) => asked.push(r) });
    c2.loadState(ctrl.snapshot);
    c2.setSelection([], ['L1']);
    expect(c2.openProperties()).toBe(true);
    expect(asked).toEqual([{ kind: 'link', id: 'L1' }]);
    c2.setSelection([]); // nothing selected: no request, menu item disabled
    expect(c2.openProperties()).toBe(false);
    c2.destroy();
  });
});

/**
 * The shell needs to know that the user touched the diagram: that gesture ends
 * whatever panel-started editing session was open (a flow step, for example).
 * The controller reports the press instead of the shell listening on the SVG,
 * because the shell cannot tell a canvas press from a press on the shell around
 * it, and its own listener goes stale when the SVG node is replaced.
 */
describe('user press signal', () => {
  const seed = (): void => {
    ctrl.loadState({
      objects: [
        { id: 'o1', kind: 'system', x: 0, y: 0, w: 160, h: 60, name: 'A' },
        { id: 'o2', kind: 'system', x: 300, y: 0, w: 160, h: 60, name: 'B' },
      ],
      links: [{ id: 'L1', from: 'o1', to: 'o2' }],
    });
  };

  it('reports a press on empty canvas, an object and a connector', () => {
    seed();
    const presses: number[] = [];
    const c2 = new CanvasController(svg, { onUserPointer: () => presses.push(1) });
    c2.loadState(ctrl.snapshot);
    svg.dispatchEvent(ptr('pointerdown', 400, 400)); // empty area
    // o1's centre: a press that starts a drag still ends the panel edit
    svg.dispatchEvent(ptr('pointerdown', 80, 30));
    // L1's route runs along y = 30 between the two shapes
    svg.dispatchEvent(ptr('pointerdown', 230, 30));
    expect(presses.length).toBe(3);
    c2.destroy();
  });

  it('reports a secondary-button press too (pan), but not a wheel', () => {
    seed();
    const presses: string[] = [];
    const c2 = new CanvasController(svg, {
      onUserPointer: () => presses.push('press'),
    });
    c2.loadState(ctrl.snapshot);
    svg.dispatchEvent(ptr('pointerdown', 400, 400, { button: 2 }));
    svg.dispatchEvent(new WheelEvent('wheel', { clientX: 400, clientY: 400, bubbles: true, cancelable: true }));
    expect(presses).toEqual(['press']);
    c2.destroy();
  });

  it('is optional: a controller without the handler still works', () => {
    seed();
    expect(() => svg.dispatchEvent(ptr('pointerdown', 400, 400))).not.toThrow();
  });
});

describe('the gesture the shell has to hear about (sparks off while dragging)', () => {
  /** One object on the canvas; returns its centre for a pointer press. */
  const place = (): { x: number; y: number } => {
    ctrl.addObject('system', { x: 400, y: 300 });
    return center('o1');
  };

  it('reports a drag while it happens and clears it when the pointer is up', () => {
    const from = place();
    snapshots.length = 0;
    svg.dispatchEvent(ptr('pointerdown', from.x, from.y));
    window.dispatchEvent(ptr('pointermove', from.x + 80, from.y + 40));
    expect(snapshots.at(-1)?.gesture, 'a moved object is a gesture in progress').toBe('drag');
    window.dispatchEvent(ptr('pointerup', from.x + 80, from.y + 40));
    expect(snapshots.at(-1)?.gesture, 'the gesture is over at pointer-up').toBeUndefined();
  });

  it('says nothing for a press that never became a drag', () => {
    const from = place();
    snapshots.length = 0;
    svg.dispatchEvent(ptr('pointerdown', from.x, from.y));
    window.dispatchEvent(ptr('pointerup', from.x, from.y));
    expect(snapshots.some((s) => s.gesture === 'drag')).toBe(false);
  });
});

describe('sub-diagram badge (bugs.md item 3)', () => {
  it('draws the `+` on a selected element that owns a sub-diagram', () => {
    const id = ctrl.addObject('container', { x: 280, y: 230 });
    ctrl.setOpenSubdiagram(() => {});
    // Nothing owned yet: the badge would promise a drawing that does not exist.
    expect(svg.querySelector('.pc-subdiagram-badge')).toBeNull();
    ctrl.setSubdiagramOwners([id]);
    const badge = svg.querySelector('.pc-subdiagram-badge');
    if (!badge) throw new Error('no badge drawn');
    expect(badge.getAttribute('data-id')).toBe(id);
    expect(badge.getAttribute('role')).toBe('button');
    expect(badge.getAttribute('aria-label')).toBe('Open sub-diagram of Container 1');
    // Inside the element's own box, clear of the corner resize anchor.
    const disc = badge.querySelector('.pc-subdiagram-badge-disc');
    const box = ctrl.snapshot.objects[0];
    if (disc === null || box === undefined) throw new Error('missing geometry');
    const cx = Number(disc.getAttribute('cx'));
    const cy = Number(disc.getAttribute('cy'));
    expect(cx).toBeLessThan(box.x + box.w);
    expect(cy).toBeLessThan(box.y + box.h);
    expect(cx).toBeGreaterThan(box.x + box.w / 2);
    // The press target is larger than the glyph, so the affordance is reachable
    // with a pointer without aiming at a 16 px circle.
    const hit = badge.querySelector('.pc-subdiagram-badge-hit');
    if (hit === null) throw new Error('missing hit target');
    expect(Number(hit.getAttribute('r')) * 2).toBeGreaterThanOrEqual(24);
  });

  it('opens the child on a press, and only for the elements that own one', () => {
    const id = ctrl.addObject('system', { x: 280, y: 230 });
    const opened: string[] = [];
    ctrl.setSubdiagramOwners([id]);
    ctrl.setOpenSubdiagram((target) => opened.push(target));
    const badge = svg.querySelector('.pc-subdiagram-badge');
    if (!badge) throw new Error('no badge');
    const hit = badge.querySelector('.pc-subdiagram-badge-hit');
    if (hit === null) throw new Error('no hit target');
    const cx = Number(hit.getAttribute('cx'));
    const cy = Number(hit.getAttribute('cy'));
    // Pressed 12 px off centre — outside the drawn `+`, inside the target.
    hit.dispatchEvent(ptr('pointerdown', cx + 12, cy));
    expect(opened).toEqual([id]);
    // Opening a drawing is not a press on a shape: the element stays selected
    // and no drag gesture started.
    expect(ctrl.snapshot.selection.objects).toEqual([id]);
    expect(ctrl.snapshot.gesture).toBeUndefined();
  });

  it('hides with the rest of the editing chrome and without a handler', () => {
    const id = ctrl.addObject('system', { x: 280, y: 230 });
    ctrl.setSubdiagramOwners([id]);
    ctrl.setOpenSubdiagram(null);
    expect(svg.querySelector('.pc-subdiagram-badge')).toBeNull();
    const opened: string[] = [];
    ctrl.setOpenSubdiagram((target) => opened.push(target));
    expect(svg.querySelector('.pc-subdiagram-badge')).not.toBeNull();
    // Presentation hides selection chrome: nothing to press in a slideshow.
    ctrl.setEditingChromeVisible(false);
    expect(svg.querySelector('.pc-subdiagram-badge')).toBeNull();
  });
});
