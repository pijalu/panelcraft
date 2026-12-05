// SPDX-License-Identifier: GPL-3.0-only
// Sub-diagram findings for the open document: the engine rules, nothing more. A
// child travels inside its owner, so two files may each carry a child at the same
// logical path without that being a conflict the shell should report.
import { describe, expect, it } from 'vitest';
import { auditHierarchy } from './hierarchyAudit';

const owner = (child: string, id = 'shop'): string =>
  `pcd 1.0\nsystem ${id} "Shop" {\n${child}\n}\n`;

const embedded = (path: string): string =>
  `  drilldown embedded "${path}" {\n    pcd 1.0\n    container api "API"\n  }`;

describe('auditHierarchy', () => {
  it('reports a child embedded by two objects of the same document', () => {
    const text = `pcd 1.0
system a "A" {
  drilldown embedded "child.pcd" {
    pcd 1.0
  }
}
system b "B" {
  drilldown embedded "child.pcd" {
    pcd 1.0
  }
}
`;
    const dup = auditHierarchy(text, 'shop.pcd').filter((d) => d.code === 'P211');
    expect(dup).toHaveLength(1);
    expect(dup[0]?.message).toContain('both claim the sub-diagram "child.pcd"');
  });

  it('stays quiet for one owner per child', () => {
    expect(auditHierarchy(owner(embedded('children/shop.pcd')), 'shop.pcd')).toHaveLength(0);
  });

  it('carries the engine rules for the open document (child path shape)', () => {
    const bad = owner(embedded('../escapes.pcd'));
    expect(auditHierarchy(bad, 'shop.pcd').map((d) => d.code)).toContain('P213');
  });

  it('reports nothing without an open or parseable document', () => {
    expect(auditHierarchy(owner(embedded('child.pcd')), null)).toEqual([]);
    expect(auditHierarchy(null, 'x.pcd')).toEqual([]);
    expect(auditHierarchy('not pdl', 'x.pcd')).toEqual([]);
  });
});
