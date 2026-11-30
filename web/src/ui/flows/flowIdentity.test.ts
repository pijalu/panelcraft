// SPDX-License-Identifier: GPL-3.0-only
// Durable connector identity when virtual flows become authored source.
import { describe, expect, it } from 'vitest';
import { parsePDL } from '../../engine/format/parser';
import { printDoc } from '../../engine/format/printer';
import { derivedFlow, flowForEdit } from './derivedFlow';
import { diagramSteps } from './flowDoc';

const ANONYMOUS = `pcd 1.0
system a "A"
system b "B"

a -> b : "Inherited"
`;

describe('custom-flow link identity', () => {
  it('uses virtual references only in Default and materialises a stable id in source', () => {
    const initial = parsePDL(ANONYMOUS).doc!;
    const derived = derivedFlow(initial)!;
    expect(derived.steps[0]).toMatchObject({ type: 'msg', linkRef: '#0' });
    expect(derived.steps[0]).not.toHaveProperty('from');
    expect(derived.steps[0]).not.toHaveProperty('label');

    const custom = flowForEdit(initial, derived.id!)!;
    expect(custom.steps[0]).toMatchObject({ type: 'msg', linkRef: 'L1' });
    expect(initial.links[0]?.id).toBe('L1');
    const source = printDoc(initial);
    expect(source).toContain('a -> b : "Inherited" as L1');
    expect(source).toContain('  L1\n');
    expect(source).not.toContain('#0');

    const reloaded = parsePDL(source).doc!;
    expect(reloaded.links[0]?.id).toBe('L1');
    expect(reloaded.flows[0]?.steps[0]).toMatchObject({ type: 'msg', linkRef: 'L1' });
    expect(printDoc(reloaded)).toBe(source);
  });

  it('allocates the first collision-free id without copying labels or using pairs', () => {
    const source = ANONYMOUS.replace('a -> b : "Inherited"', 'a -> b : "Inherited"\na -> b as L1\nb -> a as L3');
    const doc = parsePDL(source).doc!;
    const steps = diagramSteps(doc);
    expect(steps[0]).toMatchObject({ type: 'msg', linkRef: '#0' });
    expect(steps[1]).toMatchObject({ type: 'msg', linkRef: 'L1' });
    const custom = flowForEdit(doc, derivedFlow(doc)!.id!)!;
    expect(doc.links.map((link) => link.id)).toEqual(['L2', 'L1', 'L3']);
    expect(custom.steps[0]).toMatchObject({ type: 'msg', linkRef: 'L2' });
    expect(custom.steps[0]).not.toHaveProperty('label');
  });
});
