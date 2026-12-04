// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// Container membership and the four ordering commands as the *canvas* drives
// them (FILE-FORMAT §3, §3.4; Goal 11). The pure rules live in
// `engine/model/containment.ts` and `engine/model/stackingOps.ts` and are tested
// there; this file proves the canvas invokes those same operations: an armed
// boundary drag claims exactly the fully enclosed roots, a moved or resized
// object re-derives only its own membership, geometry + membership + automatic
// stacking are one undo step, and every surface (context menu, properties panel)
// calls one controller entry point.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CanvasController, type Snapshot } from './CanvasController';
import { stackObjects } from '../engine/model/stackingOps';

const SVG_NS = 'http://www.w3.org/2000/svg';

let svg: SVGSVGElement;
let ctrl: CanvasController;
let snapshots: Snapshot[];

function ptr(type: string, x: number, y: number): MouseEvent {
  return new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true });
}

const obj = (id: string) => {
  const found = ctrl.snapshot.objects.find((o) => o.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
};

/** A canvas whose object ids are known: place each at a snapped point. */
const place = (kind: 'group' | 'system', x: number, y: number): string => ctrl.addObject(kind, { x, y });

const members = (groupId: string): string[] => ctrl.membersOf(groupId);
/** Paint order, bottom to top — the projection the four commands act on. */
const visualOrder = (): string[] => stackObjects(ctrl.snapshot.objects).map((o) => o.id);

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

describe('containment: membership from geometry', () => {
  it('a created object joins the boundary that fully encloses it', () => {
    // addObject centres on the point, so the boundary sits around the centre.
    const sys = place('system', 400, 300);
    const group = place('group', 400, 300);
    expect(members(group)).toEqual([sys]);
    expect(ctrl.containedBy(sys)).toBe(group);
  });

  it('partial overlap adds no membership, and the object stays loose', () => {
    const group = place('group', 300, 300);
    // The object's left half sits outside the boundary: an overlap, not an
    // enclosure, so nothing is claimed.
    const sys = place('system', 300 + 160, 300);
    expect(ctrl.containedBy(sys)).toBeNull();
    expect(members(group)).toEqual([]);
  });

  it('the smallest enclosing boundary wins and a tie keeps document order', () => {
    const outer = place('group', 500, 400);
    const sys = place('system', 500, 400);
    const inner = place('group', 500, 400);
    // The newest (equal-area) boundary does not steal the member: both enclose,
    // the areas are equal, and the earlier group keeps it.
    expect(ctrl.containedBy(sys)).toBe(outer);
    ctrl.setContainedBy(inner, outer);
    expect(ctrl.containedBy(inner)).toBe(outer);
  });
});

describe('containment: gesture commits', () => {
  it('moving an object out of a boundary drops the membership in one undo step', () => {
    const sys = place('system', 400, 300);
    const group = place('group', 400, 300);
    expect(ctrl.containedBy(sys)).toBe(group);
    const start = { x: obj(sys).x + 10, y: obj(sys).y + 10 };
    svg.dispatchEvent(ptr('pointerdown', start.x, start.y));
    window.dispatchEvent(ptr('pointermove', start.x + 900, start.y));
    window.dispatchEvent(ptr('pointerup', start.x + 900, start.y));
    // Geometry and membership left together.
    expect(ctrl.containedBy(sys)).toBeNull();
    expect(members(group)).toEqual([]);
    ctrl.undoCommand();
    expect(ctrl.containedBy(sys)).toBe(group);
    expect(obj(sys).x).toBeLessThan(start.x);
  });

  it('resizing an object into a boundary adds the membership', () => {
    const group = place('group', 500, 400); // spans (340,280)-(660,520)
    const sys = place('system', 1000, 900);
    // Move it until it only overlaps the boundary: the south-east corner is
    // inside it, the north-west corner still is not — nothing is enclosed.
    const from = obj(sys);
    svg.dispatchEvent(ptr('pointerdown', from.x + from.w / 2, from.y + from.h / 2));
    window.dispatchEvent(ptr('pointermove', 380, 290));
    window.dispatchEvent(ptr('pointerup', 380, 290));
    expect(ctrl.containedBy(sys)).toBeNull();
    expect(members(group)).toEqual([]);

    // The north-west handle pulls the whole rectangle inside the boundary, and
    // the resize commit derives the membership — no explicit set is involved.
    const moved = obj(sys);
    const handle = svg.querySelector('.pc-resize-handle[data-handle="nw"]');
    if (!handle) throw new Error('no nw resize handle for the moved system');
    const corner = obj(group);
    handle.dispatchEvent(ptr('pointerdown', moved.x, moved.y));
    window.dispatchEvent(ptr('pointermove', corner.x + 8, corner.y + 8));
    window.dispatchEvent(ptr('pointerup', corner.x + 8, corner.y + 8));
    expect(ctrl.containedBy(sys)).toBe(group);
    expect(members(group)).toEqual([sys]);

    // Geometry and membership go back together in one history step.
    ctrl.undoCommand();
    expect(ctrl.containedBy(sys)).toBeNull();
  });

  it('a prospective parent is not written during the drag, only on commit', () => {
    const sys = place('system', 1000, 900);
    const group = place('group', 1000, 900);
    const start = { x: obj(sys).x + 10, y: obj(sys).y + 10 };
    svg.dispatchEvent(ptr('pointerdown', start.x, start.y));
    window.dispatchEvent(ptr('pointermove', start.x + 400, start.y));
    // Mid-gesture the document still says "member of the boundary" — the
    // highlight is view-only until the pointer is released.
    expect(ctrl.containedBy(sys)).toBe(group);
    window.dispatchEvent(ptr('pointerup', start.x + 400, start.y));
    expect(ctrl.containedBy(sys)).toBeNull();
  });
});

describe('containment: manual membership (Properties → Contained by)', () => {
  it('moves a member between boundaries and back to none', () => {
    const sys = place('system', 700, 500);
    const a = place('group', 200, 300);
    const b = place('group', 1200, 800);
    ctrl.setContainedBy(sys, b);
    expect(ctrl.containedBy(sys)).toBe(b);
    expect(members(a)).toEqual([]);
    expect(members(b)).toEqual([sys]);
    ctrl.setContainedBy(sys, null);
    expect(ctrl.containedBy(sys)).toBeNull();
    expect(members(b)).toEqual([]);
  });

  it('is one undo step per change and writes nothing when nothing changes', () => {
    const sys = place('system', 700, 500);
    const a = place('group', 200, 300);
    const before = snapshots.length;
    ctrl.setContainedBy(sys, a);
    // Already a member of `a`: the second write must not reach the document.
    ctrl.setContainedBy(sys, a);
    expect(snapshots.length).toBe(before + 1);
    ctrl.undoCommand();
    expect(ctrl.containedBy(sys)).toBeNull();
  });

  it('refuses a choice that would close a membership cycle', () => {
    const outer = ctrl.addGroupAt({ x: 100, y: 100, w: 800, h: 600 });
    const inner = ctrl.addGroupAt({ x: 200, y: 200, w: 400, h: 300 });
    // Drawn inside: the inner boundary is a child of the outer one.
    expect(ctrl.containedBy(inner)).toBe(outer);
    // outer inside inner would be circular: the candidate says so and the
    // controller refuses the write.
    const candidates = ctrl.containmentCandidates(outer);
    expect(candidates.find((c) => c.id === inner)).toMatchObject({ eligible: false, reason: 'cycle' });
    ctrl.setContainedBy(outer, inner);
    expect(ctrl.containedBy(outer)).toBeNull();
  });
});

describe('ordering commands', () => {
  const order = (): string[] => visualOrder();

  it('brings the selection to front and back as one block', () => {
    const a = place('system', 200, 200);
    const b = place('system', 400, 200);
    const c = place('system', 600, 200);
    ctrl.setSelection([a, b]);
    ctrl.orderSelected('front');
    expect(order()).toEqual([c, a, b]);
    ctrl.orderSelected('back');
    expect(order()).toEqual([a, b, c]);
  });

  it('crosses exactly one neighbour and stops at the extremes', () => {
    const a = place('system', 200, 200);
    const b = place('system', 400, 200);
    ctrl.setSelection([a]);
    expect(ctrl.canOrder('backward')).toBe(false);
    expect(ctrl.canOrder('forward')).toBe(true);
    ctrl.orderSelected('forward');
    expect(order()).toEqual([b, a]);
    expect(ctrl.canOrder('forward')).toBe(false);
    ctrl.orderSelected('backward');
    expect(order()).toEqual([a, b]);
  });

  it('is one undo step per command and restores the previous order', () => {
    const a = place('system', 200, 200);
    const b = place('system', 400, 200);
    ctrl.setSelection([a]);
    ctrl.orderSelected('front');
    expect(order()).toEqual([b, a]);
    ctrl.undoCommand();
    expect(order()).toEqual([a, b]);
  });

  it('refuses to order an empty selection', () => {
    place('system', 200, 200);
    ctrl.setSelection([]);
    for (const command of ['front', 'forward', 'backward', 'back'] as const) {
      expect(ctrl.canOrder(command)).toBe(false);
    }
  });
});

describe('drawn boundary tool', () => {
  it('claims every fully enclosed root and sits behind them', () => {
    const a = place('system', 300, 300);
    const b = place('system', 500, 300);
    const outside = place('system', 1200, 900);
    // The boundary is drawn with an explicit rectangle around two objects.
    const group = ctrl.addGroupAt({ x: 180, y: 200, w: 500, h: 260 });
    expect(members(group).sort()).toEqual([a, b].sort());
    expect(ctrl.containedBy(outside)).toBeNull();
    // Automatic stacking: the boundary sits below the contents it claimed.
    expect(obj(group).z).toBeLessThan(obj(a).z ?? 0);
    expect(obj(group).z).toBeLessThan(obj(b).z ?? 0);
  });

  it('is one undo step: undo removes the boundary and its membership', () => {
    const a = place('system', 300, 300);
    ctrl.addGroupAt({ x: 180, y: 200, w: 500, h: 260 });
    expect(ctrl.snapshot.objects).toHaveLength(2);
    ctrl.undoCommand();
    expect(ctrl.snapshot.objects).toHaveLength(1);
    expect(obj(a).z).toBeUndefined();
    expect(ctrl.containedBy(a)).toBeNull();
  });

  it('a click keeps the default placement instead of drawing', () => {
    ctrl.armBoundaryTool();
    expect(ctrl.toolArmed()).toBe(true);
    svg.dispatchEvent(ptr('pointerdown', 600, 400));
    window.dispatchEvent(ptr('pointerup', 601, 400));
    const created = ctrl.snapshot.objects;
    expect(created).toHaveLength(1);
    expect(created[0]?.kind).toBe('group');
    expect(ctrl.toolArmed()).toBe(false);
  });

  it('Escape cancels the armed tool without touching the document', () => {
    place('system', 300, 300);
    const before = ctrl.snapshot.objects;
    ctrl.armBoundaryTool();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(ctrl.toolArmed()).toBe(false);
    expect(ctrl.snapshot.objects).toBe(before);
  });

  it('a drawn drag creates the boundary and disarms the tool', () => {
    const sys = place('system', 400, 300);
    ctrl.armBoundaryTool();
    svg.dispatchEvent(ptr('pointerdown', 200, 150));
    window.dispatchEvent(ptr('pointermove', 700, 450));
    window.dispatchEvent(ptr('pointerup', 700, 450));
    const drawn = ctrl.snapshot.objects.find((o) => o.kind === 'group');
    expect(drawn).toBeDefined();
    expect(ctrl.containedBy(sys)).toBe(drawn?.id);
    expect(ctrl.toolArmed()).toBe(false);
    expect(drawn?.size).toEqual({ w: drawn?.w, h: drawn?.h });
  });
});

describe('references stay valid', () => {
  it('deleting a member drops it from its boundary', () => {
    const sys = place('system', 400, 300);
    const group = place('group', 400, 300);
    ctrl.setSelection([sys]);
    ctrl.deleteSelection();
    expect(ctrl.membersOf(group)).toEqual([]);
  });

  it('pasting a boundary claims only the copied members', () => {
    const sys = place('system', 400, 300);
    const group = place('group', 400, 300);
    ctrl.setSelection([sys, group]);
    ctrl.copySelected();
    const pasted = ctrl.pasteCopied({ x: 0, y: 0 });
    const newGroup = pasted.find((id) => id !== sys && obj(id).kind === 'group') as string;
    const newMember = pasted.find((id) => id !== group && obj(id).kind === 'system') as string;
    expect(ctrl.membersOf(newGroup)).toEqual([newMember]);
    // The source membership is untouched.
    expect(ctrl.membersOf(group)).toEqual([sys]);
  });

  it('a renamed object keeps its membership', () => {
    const sys = place('system', 400, 300);
    const group = place('group', 400, 300);
    ctrl.updateObject(sys, { name: 'Renamed' });
    expect(ctrl.containedBy(sys)).toBe(group);
  });
});
