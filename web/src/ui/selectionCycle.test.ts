// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// Presses that land on stacked elements walk down through them, front-most first:
// the first press selects what is visible, the next selects what it covers, and
// the cycle wraps. Any press elsewhere starts again at the topmost element.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CanvasController, type Snapshot } from './CanvasController';

const SVG_NS = 'http://www.w3.org/2000/svg';

let svg: SVGSVGElement;
let ctrl: CanvasController;
let snapshots: Snapshot[];

function ptr(type: string, x: number, y: number): MouseEvent {
  return new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true });
}

/** Press and release without moving: a click, not a drag. */
function click(x: number, y: number, shift = false): void {
  const down = new MouseEvent('pointerdown', { clientX: x, clientY: y, button: 0, shiftKey: shift, bubbles: true, cancelable: true });
  svg.dispatchEvent(down);
  window.dispatchEvent(ptr('pointerup', x, y));
}

const selected = (): string[] => [...ctrl.snapshot.selection.objects].sort();

beforeEach(() => {
  svg = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  svg.getBoundingClientRect = () =>
    ({ x: 0, y: 0, left: 0, top: 0, width: 1600, height: 1200, right: 1600, bottom: 1200, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(svg);
  snapshots = [];
  ctrl = new CanvasController(svg, { onState: (s) => snapshots.push(s) });
});

afterEach(() => {
  ctrl.destroy();
  svg.remove();
});

describe('a press cycles through what is stacked under it', () => {
  it('takes the topmost element first, then the container beneath it', () => {
    const sys = ctrl.addObject('system', { x: 400, y: 300 });
    ctrl.addDrawnAt('container', { x: 300, y: 220, w: 360, h: 240 });
    const box = ctrl.snapshot.objects.find((o) => o.id !== sys)?.id as string;
    const inside = { x: ctrl.snapshot.objects.find((o) => o.id === sys)!.x + 20, y: ctrl.snapshot.objects.find((o) => o.id === sys)!.y + 20 };
    // Both the member and the container hold this point.
    click(inside.x, inside.y);
    expect(selected()).toEqual([sys]);
    click(inside.x, inside.y);
    expect(selected()).toEqual([box]);
    // …and the cycle wraps back to the element on top.
    click(inside.x, inside.y);
    expect(selected()).toEqual([sys]);
  });

  it('starts again at the topmost element after a press somewhere else', () => {
    const sys = ctrl.addObject('system', { x: 400, y: 300 });
    const box = ctrl.addDrawnAt('container', { x: 300, y: 220, w: 360, h: 240 });
    const at = { x: ctrl.snapshot.objects.find((o) => o.id === sys)!.x + 20, y: ctrl.snapshot.objects.find((o) => o.id === sys)!.y + 20 };
    click(at.x, at.y);
    click(at.x, at.y);
    expect(selected()).toEqual([box]);
    // A press far away (empty canvas) breaks the cycle…
    click(1400, 1000);
    expect(selected()).toEqual([]);
    // …so the next press on the stack is the topmost element again.
    click(at.x, at.y);
    expect(selected()).toEqual([sys]);
  });

  it('cycles only among the elements actually under the press', () => {
    const a = ctrl.addObject('system', { x: 300, y: 300 });
    const b = ctrl.addObject('system', { x: 1200, y: 800 });
    const at = { x: ctrl.snapshot.objects.find((o) => o.id === a)!.x + 10, y: ctrl.snapshot.objects.find((o) => o.id === a)!.y + 10 };
    click(at.x, at.y);
    click(at.x, at.y);
    expect(selected()).toEqual([a]);
    expect(selected()).not.toContain(b);
  });

  it('a drag is not a repeat click: the next press starts at the topmost element', () => {
    const sys = ctrl.addObject('system', { x: 400, y: 300 });
    ctrl.addDrawnAt('container', { x: 300, y: 220, w: 360, h: 240 });
    const at = {
      x: ctrl.snapshot.objects.find((o) => o.id === sys)!.x + 20,
      y: ctrl.snapshot.objects.find((o) => o.id === sys)!.y + 20,
    };
    // Press on the member and move: this is a drag, not a click on the stack.
    svg.dispatchEvent(new MouseEvent('pointerdown', { clientX: at.x, clientY: at.y, button: 0, bubbles: true, cancelable: true }));
    window.dispatchEvent(ptr('pointermove', at.x + 200, at.y + 160));
    window.dispatchEvent(ptr('pointerup', at.x + 200, at.y + 160));
    expect(selected()).toEqual([sys]);
    // Undo puts it back where it was, so the next press lands on the same point as
    // the drag's press — the one case where the cycle could still be alive.
    ctrl.undoCommand();
    click(at.x, at.y);
    // Back to what is visible, not one step down the stack.
    expect(selected()).toEqual([sys]);
  });

  it('a document change between two presses starts a new gesture', () => {
    const sys = ctrl.addObject('system', { x: 400, y: 300 });
    const box = ctrl.addDrawnAt('container', { x: 300, y: 220, w: 360, h: 240 });
    const at = {
      x: ctrl.snapshot.objects.find((o) => o.id === sys)!.x + 20,
      y: ctrl.snapshot.objects.find((o) => o.id === sys)!.y + 20,
    };
    click(at.x, at.y);
    expect(selected()).toEqual([sys]);
    // Editing an object is a new gesture: the next press must not step down the
    // stack. A rename leaves the paint order alone, so only the cycle can explain
    // the difference.
    ctrl.updateObject(sys, { name: 'A renamed system' });
    click(at.x, at.y);
    expect(selected()).toEqual([sys]);
    // An undo ends the cycle too.
    click(at.x, at.y);
    expect(selected()).toEqual([box]);
    ctrl.undoCommand();
    click(at.x, at.y);
    expect(selected()).toEqual([sys]);
  });
});
