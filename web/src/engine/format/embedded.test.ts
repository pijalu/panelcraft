// SPDX-License-Identifier: GPL-3.0-only
// A sub-diagram is an embedded document and nothing else: the owner carries its
// child, so a file on disk can never disagree with the object that points at it.
import { describe, expect, it } from 'vitest';
import { parsePDL } from './parser';
import { printDoc } from './printer';
import { serializeDoc } from '../model/serialize';
import { IR_VERSION, type Drilldown } from '../model/types';

const asEmbedded = (target: Drilldown | undefined): Drilldown => {
  if (target === undefined) throw new Error('expected an embedded target');
  return target;
};

const EMBEDDED = `pcd 1.0
title "Context"
level context

system shop "Webshop" {
  drilldown embedded "containers/shop.pcd" {
    pcd 1.0
    title "Containers"
    level container
    container api "API" {
      source {
        language "go"
        text "func Run() {}"
      }
      drilldown embedded "components/api.pcd" {
        pcd 1.0
        component handler "Handler"
      }
    }
    system worker "Worker" {
      drilldown embedded "containers/worker.pcd" {
        pcd 1.0
        title "Worker"
        level component
        component job "Job"
      }
    }
  }
}
`;

describe('embedded sub-diagram', () => {
  it('rejects a bare path: a child travels inside the document that owns it', () => {
    const { doc, diagnostics } = parsePDL('pcd 1.0\nsystem a "A" {\n  drilldown "a.pcd"\n}\n');
    expect(doc).toBeNull();
    const error = diagnostics.find((d) => d.code === 'E122');
    expect(error?.message).toContain('drilldown embedded "path.pcd"');
  });

  it('parses an embedded child as a logical path plus a recursive document', () => {
    const { doc, diagnostics } = parsePDL(EMBEDDED);
    expect(diagnostics).toEqual([]);
    const target = asEmbedded(doc?.objects[0]?.drilldown);
    expect(target.path).toBe('containers/shop.pcd');
    expect(target.doc.title).toBe('Containers');
    expect(target.doc.level).toBe('container');
    expect(target.doc.objects.map((o) => o.id)).toEqual(['api', 'worker']);
    // Source text stays a separate concept rather than becoming a child diagram.
    expect(target.doc.objects[0]?.source?.lines).toEqual(['func Run() {}']);
    expect(target.doc.objects[0]?.drilldown?.path).toBe('components/api.pcd');
    const nested = asEmbedded(target.doc.objects[1]?.drilldown);
    expect(nested.path).toBe('containers/worker.pcd');
    expect(nested.doc.objects[0]?.id).toBe('job');
    // Positions stay relative to the whole file, so diagnostics point at real lines.
    expect(target.doc.objects[0]?.pos.line).toBe(10);
  });

  it('lets any kind of element own a sub-diagram', () => {
    const { doc, diagnostics } = parsePDL(`pcd 1.0
component handler "Handler" {
  drilldown embedded "detail.pcd" {
    pcd 1.0
    component parse "Parse"
  }
}
datastore cache "Cache" {
  drilldown embedded "cache.pcd" {
    pcd 1.0
  }
}
`);
    expect(diagnostics).toEqual([]);
    const [handler, cache] = doc?.objects ?? [];
    expect(asEmbedded(handler?.drilldown).doc.objects[0]?.id).toBe('parse');
    expect(asEmbedded(cache?.drilldown).path).toBe('cache.pcd');
  });

  it('prints and re-parses embedded children without losing the nesting', () => {
    const first = parsePDL(EMBEDDED).doc;
    expect(first).not.toBeNull();
    const text = printDoc(first!);
    expect(text).toContain('drilldown embedded "containers/shop.pcd" {');
    expect(text).toContain('    pcd 1.0');
    const second = parsePDL(text).doc;
    expect(second).not.toBeNull();
    expect(printDoc(second!)).toBe(text);
  });

  it('serializes the path and the recursive document in canonical IR', () => {
    const doc = parsePDL(EMBEDDED).doc!;
    const ir = JSON.parse(serializeDoc(doc));
    expect(ir.irVersion).toBe(IR_VERSION);
    expect(ir.objects[0].drilldown.path).toBe('containers/shop.pcd');
    expect(ir.objects[0].drilldown.doc.title).toBe('Containers');
    expect(ir.objects[0].drilldown.doc.objects[1].drilldown.path).toBe('containers/worker.pcd');
  });

  it('rejects an embedded child without a complete nested document', () => {
    const { doc, diagnostics } = parsePDL(`pcd 1.0
system a "A" {
  drilldown embedded "b.pcd" {
    title "no magic line"
  }
}
`);
    expect(doc).toBeNull();
    expect(diagnostics.some((d) => d.code === 'E103')).toBe(true);
  });
});
