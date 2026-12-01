// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  arrowDirection,
  crossingEntities,
  polylineLength,
  routeLink,
  type RouteInput,
} from './router';
import type { Point, Rect } from './viewport';

function box(x: number, y: number, w = 60, h = 60): Rect {
  return { x, y, w, h };
}

function cross(a: Point, b: Point, c: Point, d: Point): boolean {
  const direction = (p: Point, q: Point, r: Point) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return direction(a, b, c) * direction(a, b, d) < 0 &&
    direction(c, d, a) * direction(c, d, b) < 0;
}

function intersectsSolid(points: Point[], rect: Rect): boolean {
  return points.slice(1).some((point, index) => {
    const previous = points[index]!;
    return cross(previous, point, { x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y }) ||
      cross(previous, point, { x: rect.x + rect.w, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }) ||
      cross(previous, point, { x: rect.x + rect.w, y: rect.y + rect.h }, { x: rect.x, y: rect.y + rect.h }) ||
      cross(previous, point, { x: rect.x, y: rect.y + rect.h }, { x: rect.x, y: rect.y }) ||
      (point.x > rect.x && point.x < rect.x + rect.w && point.y > rect.y && point.y < rect.y + rect.h);
  });
}

const PERSON = box(96, 64, 120, 72);
const CONTAINING_SYSTEM = box(32, 184, 400, 256);
const SYSTEM_1 = box(76, 235.5, 160, 60);
const NEIGHBOR_ROUTE = [{ x: 156, y: 136 }, { x: 156, y: 235.5 }];

function reportedInput(to: Rect): RouteInput {
  return {
    from: SYSTEM_1,
    to,
    obstacles: [PERSON, CONTAINING_SYSTEM],
    routes: [{ id: 'l4', points: NEIGHBOR_ROUTE }],
  };
}

describe('CX-02 best-effort link avoidance', () => {
  it('routes an ordinary link around an intervening solid object', () => {
    const routed = routeLink({
      from: box(20, 100), to: box(500, 100),
      obstacles: [box(250, 80, 80, 100)],
    });
    expect(intersectsSolid(routed, box(250, 80, 80, 100))).toBe(false);
  });

  it('reconsiders a legacy detour that crosses a second solid object', () => {
    const obstacles = [box(250, 80, 80, 100), box(350, 170, 80, 100)];
    const routed = routeLink({ from: box(20, 100), to: box(500, 100), obstacles });
    expect(intersectsSolid(routed, obstacles[0]!)).toBe(false);
    expect(intersectsSolid(routed, obstacles[1]!)).toBe(false);
  });

  it('avoids an existing connector route and is deterministic', () => {
    const input = {
      from: box(100, 160), to: box(400, 160),
      routes: [{ id: 'existing', points: [{ x: 160, y: 190 }, { x: 400, y: 190 }] }],
    };
    const first = routeLink(input);
    const second = routeLink(input);
    expect(first).toEqual(second);
    expect(first).not.toEqual(input.routes[0]);
    expect(first.some((point) => point.y !== 190)).toBe(true);
  });

  it('separates coincident links on opposite sides of an object', () => {
    const obstacles = [box(280, 80, 100, 100)];
    const from = box(40, 100, 160, 60);
    const to = box(520, 100, 160, 60);
    const first = routeLink({ from, to, obstacles });
    const second = routeLink({
      from, to, obstacles,
      routes: [{ id: 'first', points: first }],
    });
    expect(second).not.toEqual(first);
    expect(intersectsSolid(second, obstacles[0]!)).toBe(false);
    expect(second.some((point) => point.y === 56)).toBe(true);
  });

  it('separates coincident non-aligned links with opposite endpoint legs', () => {
    const obstacles = [box(280, 80, 100, 100)];
    const from = box(40, 160, 160, 60);
    const to = box(520, 100, 160, 60);
    const first = routeLink({ from, to, obstacles });
    const second = routeLink({ from, to, obstacles, routes: [{ id: 'first', points: first }] });
    expect(second).not.toEqual(first);
    expect(intersectsSolid(second, obstacles[0]!)).toBe(false);
    expect(second).toEqual([
      { x: 200, y: 190 }, { x: 212, y: 190 }, { x: 212, y: 204 },
      { x: 508, y: 204 }, { x: 508, y: 130 }, { x: 520, y: 130 },
    ]);
  });

  it('allows a per-link overlap exception for objects and routes', () => {
    const routed = routeLink({
      from: box(20, 100), to: box(500, 100), allowOverlap: true,
      obstacles: [box(250, 80, 80, 100)],
      routes: [{ id: 'existing', points: [{ x: 200, y: 80 }, { x: 200, y: 180 }] }],
    });
    expect(routed).toHaveLength(2);
  });

  it('keeps an authored waypoint authoritative over automatic avoidance', () => {
    // The waypoint is outside every entity, so the user's detour wins over the
    // shorter automatic route — and the leg bends around the obstacle.
    const routed = routeLink({
      from: box(20, 100), to: box(500, 100),
      waypoints: [[280, 250]],
      obstacles: [box(250, 80, 80, 100)],
      routes: [{ id: 'existing', points: [{ x: 200, y: 80 }, { x: 200, y: 180 }] }],
    });
    expect(routed).toContainEqual({ x: 280, y: 250 });
    expect(intersectsSolid(routed, box(250, 80, 80, 100))).toBe(false);
  });

  it('keeps shared endpoints and falls back deterministically when no clear route exists', () => {
    const routed = routeLink({
      from: box(20, 100), to: box(500, 100),
      routes: [{ id: 'shared', points: [{ x: 80, y: 130 }, { x: 500, y: 130 }] }],
      obstacles: [box(0, 0, 1000, 300)],
    });
    expect(routed).toEqual([{ x: 80, y: 130 }, { x: 500, y: 130 }]);
  });
});

describe('automatic route regression coverage', () => {
  it('uses the Manhattan-shortest clear route for the supplied capture geometry', () => {
    // The supplied 2x capture places System 2 at (173,336). Both systems are
    // inside the large external-system rectangle, so crossing that containing
    // rectangle is unavoidable; crossing either endpoint or the person is not.
    const input = reportedInput(box(173, 336, 160, 60));
    const routed = routeLink(input);
    const shortest = [
      { x: 156, y: 295.5 },
      { x: 156, y: 315.75 },
      { x: 253, y: 315.75 },
      { x: 253, y: 336 },
    ];

    // 97 + 40.5 is the Manhattan lower bound between the visible ports.
    expect(polylineLength(shortest)).toBe(137.5);
    expect(polylineLength(routed)).toBe(137.5);
    expect(routed).toEqual(shortest);
    expect(routed[0]).toEqual({ x: 156, y: SYSTEM_1.y + SYSTEM_1.h });
    expect(routed.at(-1)).toEqual({ x: 253, y: input.to.y });
    expect(arrowDirection(routed)).toEqual({ x: 0, y: 1 });
    expect(crossingEntities(routed, input)).toEqual([CONTAINING_SYSTEM]);
  });

  it('does not move the exact supplied document off its direct middle channel', () => {
    // With no stored position for System 2, docToState uses its fourth grid
    // slot at (610,40). The containing rectangle cannot be cleared, so it must
    // not displace the otherwise direct route around its outside edge.
    const input = reportedInput(box(610, 40, 160, 60));
    const withoutContainingSystem = routeLink({ ...input, obstacles: [PERSON] });
    const routed = routeLink(input);

    expect(withoutContainingSystem).toEqual([
      { x: 236, y: 265.5 },
      { x: 423, y: 265.5 },
      { x: 423, y: 70 },
      { x: 610, y: 70 },
    ]);
    expect(routed).toEqual(withoutContainingSystem);
    expect(polylineLength(routed)).toBe(374 + 195.5);
    expect(arrowDirection(routed)).toEqual({ x: 1, y: 0 });
    expect(crossingEntities(routed, input)).toEqual([CONTAINING_SYSTEM]);
  });

  it('still avoids an intervening obstacle when a containing system is present', () => {
    const input = reportedInput(box(610, 40, 160, 60));
    const blocker = box(400, 100, 40, 100);
    const withoutContainingSystem = routeLink({ ...input, obstacles: [PERSON, blocker] });
    const routed = routeLink({ ...input, obstacles: [PERSON, CONTAINING_SYSTEM, blocker] });

    expect(routed).toEqual(withoutContainingSystem);
    expect(routed).not.toEqual(routeLink({ ...input, obstacles: [PERSON] }));
    expect(crossingEntities(routed, { ...input, obstacles: [PERSON, blocker] })).toEqual([]);
  });

  it('uses the clear vertical gap in the reopened position instead of looping', () => {
    const input = reportedInput(box(208, 352, 160, 60));
    const routed = routeLink(input);
    const shortest = [
      { x: 156, y: 295.5 },
      { x: 156, y: 323.75 },
      { x: 288, y: 323.75 },
      { x: 288, y: 352 },
    ];

    // The horizontal center displacement is larger, but the systems overlap in
    // x and have a clear vertical gap. Face that gap instead of turning back
    // through System 1 from a horizontal port.
    expect(polylineLength(shortest)).toBe(188.5);
    expect(routed).toEqual(shortest);
    expect(polylineLength(routed)).toBe(188.5);
    expect(arrowDirection(routed)).toEqual({ x: 0, y: 1 });
    expect(crossingEntities(routed, input)).toEqual([CONTAINING_SYSTEM]);
    expect(routed).toEqual(routeLink({ ...input, obstacles: [PERSON] }));
  });

  it('bounds candidate work for dense route sets', () => {
    const routes = Array.from({ length: 32 }, (_, index) => ({
      id: `L${index}`,
      points: [{ x: 80, y: 50 + index * 8 }, { x: 700, y: 50 + index * 8 }],
    }));
    const start = performance.now();
    const routed = routeLink({ from: box(20, 120), to: box(750, 120), routes });
    expect(performance.now() - start).toBeLessThan(1500);
    expect(routed[0]).toEqual({ x: 80, y: 150 });
  });
});
