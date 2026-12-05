// SPDX-License-Identifier: GPL-3.0-only
// Nested groups (IR v16, FILE-FORMAT §3.4): the flat-group restriction is gone,
// so nesting must be valid, projected once, laid out without clipping and
// converted through mermaid without flattening. These are the Goal 2 slices.
import { describe, expect, it } from 'vitest';
import { parsePDL } from '../format/parser';
import { printDoc } from '../format/printer';
import { fromMermaid } from '../format/mermaid';
import { docToMermaid } from '../format/mermaidExport';
import { validateDoc } from './validate';
import {
  MAX_BOUNDARY_DEPTH, ancestorsOf, childrenMap, depthOf, membershipIssues, parentMap,
} from './parents';
import { dagreLayoutGeometry } from '../layout/dagre';
import type { Doc } from './types';

const HEAD = 'pcd 1.0\n\n';

const parse = (text: string): Doc => {
  const res = parsePDL(HEAD + text);
  expect(res.doc, JSON.stringify(res.diagnostics)).not.toBeNull();
  return res.doc as Doc;
};

const codes = (text: string): string[] => validateDoc(parse(text)).map((d) => d.code);

describe('parent projection (§3.4)', () => {
  it('reports the direct parent only, so a nested member is not claimed twice', () => {
    const doc = parse('group outer "Outer" { contains inner }\ngroup inner "Inner" { contains a }\ncomponent a "A"\n');
    expect(parentMap(doc).get('a')).toBe('inner');
    expect(parentMap(doc).get('inner')).toBe('outer');
    expect(ancestorsOf(doc, 'a')).toEqual(['inner', 'outer']);
    expect(depthOf(doc, 'a')).toBe(2);
    expect(childrenMap(doc).get('outer')).toEqual(['inner']);
  });

  it('is independent of declaration order', () => {
    const a = parse('group outer "Outer" { contains inner }\ngroup inner "Inner" { contains c }\ncomponent c "C"\n');
    const b = parse('component c "C"\ngroup inner "Inner" { contains c }\ngroup outer "Outer" { contains inner }\n');
    const pairs = (doc: Doc): [string, string][] => [...parentMap(doc).entries()].sort();
    expect(pairs(a)).toEqual(pairs(b));
  });

  it('never resolves an ambiguous document silently', () => {
    const doc = parse('group one "1" { contains c }\ngroup two "2" { contains c }\ncomponent c "C"\n');
    const issues = membershipIssues(doc);
    expect(issues.map((i) => i.kind)).toContain('multi-parent');
    expect(codes('group one "1" { contains c }\ngroup two "2" { contains c }\ncomponent c "C"\n')).toContain('P224');
  });
});

describe('membership diagnostics', () => {
  it('accepts three levels of nesting', () => {
    const found = codes('group a "A" { contains b }\ngroup b "B" { contains c }\ngroup c "C" { contains x }\ncomponent x "X"\n');
    expect(found.filter((c) => c.startsWith('P22'))).toEqual([]);
  });

  it('reports a self-containing group (P223)', () => {
    expect(codes('group g "G" { contains g }\n')).toContain('P223');
  });

  it('reports a repeated member in one list (P223)', () => {
    expect(codes('group g "G" { contains c c }\ncomponent c "C"\n')).toContain('P223');
  });

  it('reports a cycle (P226)', () => {
    const found = codes('group a "A" { contains b }\ngroup b "B" { contains a }\n');
    expect(found).toContain('P226');
  });

  it('reports nesting deeper than the limit (P225) without recursing forever', () => {
    const groups: string[] = [];
    const levels = MAX_BOUNDARY_DEPTH + 2;
    for (let i = 0; i < levels; i += 1) {
      const child = i + 1 < levels ? ` { contains g${i + 1} }` : ' { contains leaf }';
      groups.push(`group g${i} "G${i}"${child}`);
    }
    groups.push('component leaf "Leaf"');
    const found = codes(`${groups.join('\n')}\n`);
    expect(found).toContain('P225');
  });

  it('keeps an ambiguous document renderable (parse never fails)', () => {
    const res = parsePDL(`${HEAD}group one "1" { contains c }\ngroup two "2" { contains c }\ncomponent c "C"\n`);
    expect(res.doc).not.toBeNull();
    expect(printDoc(res.doc as Doc)).toContain('contains c');
  });
});

describe('automatic layout with nesting', () => {
  const threeLevels = (): Doc => parse([
    'group outer "Outer" { contains inner }',
    'group inner "Inner" { contains api }',
    'component api "API"',
    'system db "DB"',
    'api -> db as L1',
    '',
  ].join('\n'));

  it('lays out three boundary levels without overlapping members', () => {
    const doc = threeLevels();
    const parents = parentMap(doc);
    const nodes = doc.objects.map((o) => ({
      id: o.id,
      parent: parents.get(o.id),
      size: { width: 120, height: 60 },
      pinnedAt: undefined,
    }));
    const edges = doc.links.map((l) => ({ from: l.from, to: l.to }));
    const { positions } = dagreLayoutGeometry(nodes, edges, { dir: 'LR' });
    for (const o of doc.objects) expect(positions[o.id], o.id).toBeDefined();
    // Nested parents grow to contain their children instead of clipping them.
    const outer = positions.outer!;
    const inner = positions.inner!;
    const api = positions.api!;
    expect(outer.x).toBeLessThanOrEqual(inner.x);
    expect(outer.y).toBeLessThanOrEqual(inner.y);
    expect(inner.x).toBeLessThanOrEqual(api.x);
    expect(inner.y).toBeLessThanOrEqual(api.y);
  });

  it('does not write geometry into the document when laying out', () => {
    const doc = threeLevels();
    const before = printDoc(doc);
    dagreLayoutGeometry(
      doc.objects.map((o) => ({ id: o.id, parent: parentMap(doc).get(o.id), size: { width: 120, height: 60 }, pinnedAt: undefined })),
      doc.links.map((l) => ({ from: l.from, to: l.to })),
      { dir: 'TB' },
    );
    expect(printDoc(doc)).toBe(before);
  });
});

describe('mermaid nesting', () => {
  const source = [
    'flowchart LR',
    '  subgraph outer[Outer]',
    '    subgraph inner[Inner]',
    '      api[API]',
    '    end',
    '  end',
    '  db[(DB)]',
    '  api --> db',
    '',
  ].join('\n');

  it('imports nested subgraphs as nested groups', () => {
    const { doc } = fromMermaid(source);
    const parents = parentMap(doc);
    expect(parents.get('inner')).toBe('outer');
    expect(parents.get('api')).toBe('inner');
  });

  it('exports nested groups as nested subgraph blocks', () => {
    const { doc: imported } = fromMermaid(source);
    const out = docToMermaid(imported).text;
    const lines = out.split('\n').map((l) => l.trimStart());
    const outer = lines.findIndex((l) => l.startsWith('subgraph outer'));
    const inner = lines.findIndex((l) => l.startsWith('subgraph inner'));
    expect(outer).toBeGreaterThanOrEqual(0);
    expect(inner).toBeGreaterThan(outer);
    // the inner block closes before the outer one
    expect(lines.lastIndexOf('end')).toBeGreaterThan(inner);
  });

  it('round-trips the hierarchy without a flattening diagnostic', () => {
    const { doc: imported, diagnostics } = fromMermaid(source);
    expect(diagnostics.map((d) => d.message).join(' ')).not.toContain('nested subgraphs are not supported');
    const again = fromMermaid(docToMermaid(imported).text).doc;
    expect([...parentMap(again).entries()].sort()).toEqual([...parentMap(imported).entries()].sort());
  });

  it('no longer declares nested groups as an export drop', () => {
    const { doc } = fromMermaid(source);
    expect(docToMermaid(doc).dropped).not.toContain('nested groups (group inside group)');
  });
});

describe('membership survives structural edits', () => {
  it('keeps nested ids valid after a rename rewrites contains', () => {
    const doc = parse('group outer "Outer" { contains inner }\ngroup inner "Inner" { contains c }\ncomponent c "C"\n');
    const renamed: Doc = {
      ...doc,
      objects: doc.objects.map((o) => (o.id === 'c' ? { ...o, id: 'c2' } : o.id === 'inner'
        ? { ...o, contains: (o.contains ?? []).map((m) => (m === 'c' ? 'c2' : m)) }
        : o.id === 'outer'
          ? { ...o, contains: (o.contains ?? []).map((m) => (m === 'inner' ? 'inner' : m)) }
          : o)),
    };
    expect(validateDoc(renamed).filter((d) => d.severity === 'error')).toEqual([]);
    expect(parentMap(renamed).get('c2')).toBe('inner');
  });

  it('reports a dangling member after a delete instead of dropping it silently', () => {
    const doc = parse('group outer "Outer" { contains gone }\n');
    expect(validateDoc(doc).map((d) => d.code)).toContain('P105');
  });
});

describe('boundary kinds (§3.4): container and component hold members too', () => {
  it('projects a container and a component as parents, like a group', () => {
    const doc = parse(
      'container shop "Shop" { contains web }\ncomponent web "Web" { contains widget }\ncomponent widget "Widget"\n',
    );
    expect(parentMap(doc).get('web')).toBe('shop');
    expect(parentMap(doc).get('widget')).toBe('web');
    expect(childrenMap(doc).get('shop')).toEqual(['web']);
    expect(depthOf(doc, 'widget')).toBe(2);
    expect(membershipIssues(doc)).toEqual([]);
    // Orphan warnings are unrelated to membership; no error may be reported.
    expect(validateDoc(doc).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('round-trips a container that lists its members', () => {
    const source = 'pcd 1.0\n\ncontainer shop "Shop" {\n  contains web\n}\nsystem web "Web"\n\nshop -> web : "runs"\n';
    const res = parsePDL(source);
    expect(res.doc).not.toBeNull();
    expect(printDoc(res.doc as Doc)).toBe(source);
  });

  it('reports a contains list on a kind that cannot hold members (P227)', () => {
    const text = 'person p "P" { contains s }\nsystem s "S"\n';
    const issues = membershipIssues(parse(text));
    expect(issues.map((i) => i.kind)).toContain('kind');
    expect(issues.find((i) => i.kind === 'kind')?.code).toBe('P227');
    expect(codes(text)).toContain('P227');
    // The stray list is not membership: nothing becomes a child of the person.
    expect(parentMap(parse(text)).get('s')).toBeUndefined();
  });

  it('keeps the boundary depth limit across mixed kinds', () => {
    const kinds = ['group', 'container', 'component'];
    const chain = Array.from({ length: MAX_BOUNDARY_DEPTH + 2 }, (_, index) => `b${index}`);
    const decls = chain.map((id, index) => {
      const kind = kinds[index % kinds.length] as string;
      const next = chain[index + 1];
      return next === undefined ? `${kind} ${id} "${id}"` : `${kind} ${id} "${id}" { contains ${next} }`;
    }).join('\n');
    expect(codes(`${decls}\n`)).toContain('P225');
  });
});
