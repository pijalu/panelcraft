// SPDX-License-Identifier: GPL-3.0-only
// Coordinated single-owner DSL regression coverage (ADR 0009).
import { describe, expect, it } from 'vitest';
import { parsePDL } from './parser';
import { printDoc } from './printer';
import { serializeDoc } from '../model/serialize';
import { validateDoc } from '../model/validate';
import { buildPlan } from '../flows/plan';
import type { Doc } from '../model/types';

const REFERENCE_DOC = `pcd 1.0

person o1 "Person Grub"
container o2 "Container 2"

o1 -uses-> o2 : "Magic" as l3 {
  style {
    head diamond
    route curved
  }
}

flow "Custom flow" as flow1 {
  l3 presentation {
    description "This is where magic happens"
  }
}
`;

function parsed(source: string): Doc {
  const result = parsePDL(source);
  expect(result.diagnostics).toEqual([]);
  expect(result.doc).not.toBeNull();
  return result.doc!;
}

describe('single-owner message steps', () => {
  it('parses and prints a reference without copying relation state', () => {
    const doc = parsed(REFERENCE_DOC);
    const step = doc.flows[0]?.steps[0];
    expect(step).toMatchObject({ type: 'msg', linkRef: 'l3' });
    expect(step).not.toHaveProperty('from');
    expect(step).not.toHaveProperty('to');
    expect(step).not.toHaveProperty('label');
    expect(printDoc(doc)).toBe(REFERENCE_DOC);
    const json = serializeDoc(doc);
    expect(json).toContain('"linkRef": "l3"');
    expect(json).not.toContain('"descriptionLines"');
    expect(json.match(/"from"/g)).toHaveLength(1);
  });

  it('preserves an optional empty label override, flip, dwell, and advance', () => {
    const doc = parsed(REFERENCE_DOC.replace('l3 presentation', 'l3 flip : "" delay 1200 advance click presentation'));
    const step = doc.flows[0]?.steps[0];
    expect(step).toMatchObject({ type: 'msg', linkRef: 'l3', label: '', flip: true, delayMs: 1200, advance: 'click' });
    expect(printDoc(doc)).toContain('  l3 : "" flip delay 1200 advance click presentation {');
  });

  it('rejects the superseded arrow-form message instead of retaining an alias', () => {
    const result = parsePDL(REFERENCE_DOC.replace('  l3 presentation', '  o1 -> o2 as l3 presentation'));
    expect(result.doc).toBeNull();
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });

  it('resolves playback endpoints and inherited label from the current link only', () => {
    const doc = parsed(REFERENCE_DOC);
    const step = doc.flows[0]!.steps[0]!;
    doc.links[0]!.from = 'o2';
    doc.links[0]!.to = 'o1';
    doc.links[0]!.label = 'Current label';
    const plan = buildPlan({ doc, flow: doc.flows[0]! });
    expect(plan.beats[0]).toMatchObject({
      title: 'Current label',
      actors: ['o2', 'o1'],
      links: [{ linkId: 'l3', from: 'o2', to: 'o1', flipped: false }],
    });
    if (step.type === 'msg') step.flip = true;
    const flipped = buildPlan({ doc, flow: doc.flows[0]! });
    expect(flipped.beats[0]?.links[0]).toMatchObject({ from: 'o1', to: 'o2', flipped: true });
  });

  it('never falls back to endpoints and diagnoses missing and duplicate ids', () => {
    const missing = parsed(REFERENCE_DOC.replace('as l3 {', 'as other {'));
    expect(validateDoc(missing).map((d) => d.code)).toContain('P104');
    const duplicate = parsed(REFERENCE_DOC.replace('flow "Custom flow"', 'o1 -> o2 as l3\nflow "Custom flow"'));
    expect(validateDoc(duplicate).filter((d) => d.code === 'P100').map((d) => d.message).join('\n')).toContain('duplicate link id');
  });
});

describe('other single-owner grammar decisions', () => {
  it.each([
    ['direction metadata', 'direction TB\n'],
    ['top-level style statements', 'style o1 { fill #fff }\n'],
  ])('rejects superseded %s', (_name, statement) => {
    const result = parsePDL(`pcd 1.0\nsystem o1 "One"\n${statement}`);
    expect(result.doc).toBeNull();
  });

  it.each([
    ['bare dashed', '  style {\n    dashed\n  }\n'],
    ['a block label', '  label "duplicate"\n'],
  ])('rejects %s instead of preserving it as a raw attribute', (_name, block) => {
    const source = `pcd 1.0\nsystem a "A"\nsystem b "B"\na -> b {\n${block}}\n`;
    const result = parsePDL(source);
    expect(result.doc).toBeNull();
  });

  it('uses layout auto as the only persisted direction', () => {
    const doc = parsed('pcd 1.0\nlayout auto TB\n');
    expect(doc.layout?.directive).toEqual({ mode: 'auto', dir: 'TB' });
    expect(serializeDoc(doc)).not.toContain('"direction"');
  });

  it('keeps style inline and line texture canonical', () => {
    const doc = parsed('pcd 1.0\nsystem a "A" {\n  style {\n    line dashed\n  }\n}\n');
    expect(doc.objects[0]?.style).toEqual({ line: 'dashed' });
    expect(serializeDoc(doc)).not.toContain('"styles"');
    expect(serializeDoc(doc)).not.toContain('"dashed":');
  });

  it('stores flow notes in one string and canonically selects the source form', () => {
    const multiline = parsed('pcd 1.0\nflow "F" as f {\n  description {\n    text "# Heading"\n    text ""\n    text "Body"\n  }\n}\n');
    expect(multiline.flows[0]).toMatchObject({ description: '# Heading\n\nBody' });
    expect(multiline.flows[0]).not.toHaveProperty('descriptionLines');
    expect(printDoc(multiline)).toContain('description {\n    text "# Heading"\n    text ""\n    text "Body"\n  }');

    const oneLineBlock = parsed('pcd 1.0\nflow "F" as f {\n  description {\n    text "Summary"\n  }\n}\n');
    expect(printDoc(oneLineBlock)).toContain('  description "Summary"');
    expect(printDoc(oneLineBlock)).not.toContain('text "Summary"');
  });
});
