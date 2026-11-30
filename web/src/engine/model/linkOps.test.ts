// SPDX-License-Identifier: GPL-3.0-only
// Structured connector operations keep every nested flow reference atomic.
import { describe, expect, it } from 'vitest';
import { parsePDL } from '../format/parser';
import type { Doc, FlowStep } from './types';
import { removeLinkReferences, renameLinkId } from './linkOps';

function fixture(): Doc {
  const { doc, diagnostics } = parsePDL(`pcd 1.0
person a "A"
system b "B"
a -> b as L1
b -> a as L2
flow "Nested" as f {
  L1 : "top"
  alt "choice" {
    "yes" { L1 : "branch" }
  }
  par {
    { L2 : "other" }
    { L1 : "lane" }
  }
}
`);
  expect(diagnostics).toEqual([]);
  return doc!;
}

function refs(doc: Doc): string[] {
  const out: string[] = [];
  const visit = (steps: FlowStep[]): void => {
    for (const step of steps) {
      if (step.type === 'msg') out.push(step.linkRef);
      else if (step.type === 'alt') for (const branch of step.branches) visit(branch.steps);
      else if (step.type === 'par') for (const lane of step.lanes) visit(lane);
    }
  };
  visit(doc.flows[0]?.steps ?? []);
  return out;
}

describe('structured connector identity', () => {
  it('renames an id and all nested message references in one transition', () => {
    const doc = fixture();
    expect(renameLinkId(doc, 'L1', 'orders')).toBe(true);
    expect(doc.links[0]?.id).toBe('orders');
    expect(refs(doc)).toEqual(['orders', 'orders', 'L2', 'orders']);
  });

  it('rejects malformed, colliding, and missing renames without changes', () => {
    const doc = fixture();
    for (const [from, to] of [['L1', 'L2'], ['L1', '#3'], ['missing', 'L3']]) {
      expect(renameLinkId(doc, from!, to!)).toBe(false);
      expect(refs(doc)).toEqual(['L1', 'L1', 'L2', 'L1']);
    }
  });

  it('prunes deleted links from branches and lanes without touching other steps', () => {
    const doc = fixture();
    removeLinkReferences(doc, new Set(['L1']));
    const flow = doc.flows[0]!;
    expect(flow.steps[0]?.type).toBe('alt');
    expect(flow.steps[0]?.type === 'alt' && flow.steps[0].branches[0]?.steps).toEqual([]);
    expect(flow.steps[1]?.type).toBe('par');
    expect(flow.steps[1]?.type === 'par' && flow.steps[1].lanes.map((lane) => lane.length)).toEqual([1, 0]);
  });
});
