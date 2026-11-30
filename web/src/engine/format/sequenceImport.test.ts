// SPDX-License-Identifier: GPL-3.0-only
// F-21 sequenceDiagram import (FR-M3): participants become objects, messages
// become a flow of msg steps, response arrows stay dashed, blocks warn.

import { describe, expect, it } from 'vitest';
import { fromMermaid } from './mermaid';
import { printDoc } from './printer';

const SRC = `sequenceDiagram
  participant A as Alice
  actor B as Bob
  A->>B: Hello
  B-->>A: Hi
`;

describe('sequenceDiagram import (F-21)', () => {
  it('creates objects from participants/actors', () => {
    const { doc } = fromMermaid(SRC);
    expect(doc.objects.map((o) => [o.id, o.kind, o.name])).toEqual([
      ['A', 'system', 'Alice'],
      ['B', 'person', 'Bob'],
    ]);
  });

  it('turns messages into a flow of msg steps', () => {
    const { doc } = fromMermaid(SRC);
    expect(doc.flows).toHaveLength(1);
    const steps = doc.flows[0]!.steps;
    expect(steps.map((s) => s.type)).toEqual(['msg', 'msg']);
    expect(steps[0]).toMatchObject({ linkRef: 'L1' });
    expect(steps[1]).toMatchObject({ linkRef: 'L2' });
    expect(doc.links.map((link) => [link.id, link.from, link.to, link.label])).toEqual([
      ['L1', 'A', 'B', 'Hello'], ['L2', 'B', 'A', 'Hi'],
    ]);
  });

  it('keeps the response arrow dashed on the link', () => {
    const { doc } = fromMermaid(SRC);
    const reply = doc.links.find((l) => l.label === 'Hi');
    expect(reply?.style?.line).toBe('dashed');
    const question = doc.links.find((l) => l.label === 'Hello');
    expect(question?.style?.line).toBeUndefined();
  });

  it('warns about blocks it cannot represent', () => {
    const { doc, diagnostics } = fromMermaid(`sequenceDiagram\n  participant A\n  loop every minute\n  end\n`);
    expect(diagnostics.map((d) => d.code)).toContain('M200');
    expect(doc.objects).toHaveLength(1);
  });

  it('prints a document that re-parses (flow + links survive)', () => {
    const { doc } = fromMermaid(SRC);
    const text = printDoc(doc);
    expect(text).toContain('flow "Sequence"');
    expect(text).toContain('A -> B');
  });
});
