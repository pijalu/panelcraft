// SPDX-License-Identifier: GPL-3.0-only
// Boundary parent projection (FILE-FORMAT §3.4, IR v16): the single place that
// turns boundary-owned `contains` lists into the question "who is your direct
// parent?".
//
// One author: only a boundary (`group`, `container` or `component`) names members,
// and a member never names its boundary. One projection: validation, automatic
// layout, the properties panel and the canvas all ask this module instead of
// re-deriving parents with their own rule, which is how a document could
// previously mean two different things in two places (last-writer-wins map
// overwrite order).
//
// Pure over the document: no DOM, no Preact, no storage.

import { isBoundaryKind, type Doc, type Obj } from './types';

/** Maximum nesting depth of boundaries (§3.4). */
export const MAX_BOUNDARY_DEPTH = 8;

/** Direct parent of every member id, chosen deterministically. */
export type ParentMap = ReadonlyMap<string, string>;

/** Why one membership edge is invalid, in the order the format documents it. */
export type MembershipIssueKind =
  | 'self'
  | 'duplicate'
  | 'multi-parent'
  | 'cycle'
  | 'depth'
  | 'kind';

/** One invalid membership edge: the boundary, the member and the reason. */
export interface MembershipIssue {
  kind: MembershipIssueKind;
  /** The boundary whose `contains` list is at fault. */
  boundary: Obj;
  /** The member id named in that list (empty when the kind cannot hold any). */
  member: string;
  /** Diagnostic code the format assigns to this kind (`P223`–`P227`). */
  code: string;
  /** Human sentence used by both engines. */
  message: string;
}

const ISSUE_CODES: Record<MembershipIssueKind, string> = {
  self: 'P223',
  duplicate: 'P223',
  'multi-parent': 'P224',
  cycle: 'P226',
  depth: 'P225',
  kind: 'P227',
};

const OBJECTS = (doc: Doc): Map<string, Obj> => new Map(doc.objects.map((o) => [o.id, o]));

/**
 * Every `contains` entry in document order, as (boundary, member) pairs. Repeated
 * entries and self-references are kept: the caller reports them instead of the
 * projection hiding them. A `contains` list on a kind that cannot hold members is
 * reported too (P227) — it names members nothing will ever read.
 */
export function membershipPairs(doc: Doc): { boundary: Obj; member: string }[] {
  const pairs: { boundary: Obj; member: string }[] = [];
  for (const o of doc.objects) {
    for (const member of o.contains ?? []) pairs.push({ boundary: o, member });
  }
  return pairs;
}

/**
 * First-claim-wins projection: for each member, the boundary that lists it. A
 * document where two boundaries claim one object is invalid (`P224`) and is
 * reported by {@link membershipIssues}; this map still answers so a broken file
 * stays renderable, using document order as the tie-break.
 */
export function parentMap(doc: Doc): ParentMap {
  const parent = new Map<string, string>();
  for (const { boundary, member } of membershipPairs(doc)) {
    if (member === boundary.id) continue;
    if (!isBoundaryKind(boundary.kind)) continue; // a stray list is P227, not membership
    if (!parent.has(member)) parent.set(member, boundary.id);
  }
  return parent;
}

/** Direct members of each boundary, in `contains` order. */
export function childrenMap(doc: Doc): ReadonlyMap<string, string[]> {
  const children = new Map<string, string[]>();
  for (const o of doc.objects) {
    if (!isBoundaryKind(o.kind)) continue;
    children.set(o.id, [...(o.contains ?? [])]);
  }
  return children;
}

/** Ancestor chain of `id`, innermost first; stops at a cycle. */
export function ancestorsOf(doc: Doc, id: string): string[] {
  const parents = parentMap(doc);
  const out: string[] = [];
  const seen = new Set<string>([id]);
  let current = parents.get(id);
  while (current !== undefined && !seen.has(current)) {
    out.push(current);
    seen.add(current);
    current = parents.get(current);
  }
  return out;
}

/**
 * `true` when walking up from `id` revisits a boundary — that is, when `id` is
 * part of a membership cycle. A cycle can never be *shown* by {@link ancestorsOf},
 * because that walk stops to stay finite, so it is detected separately.
 */
export function inCycle(doc: Doc, id: string): boolean {
  const parents = parentMap(doc);
  const seen = new Set<string>([id]);
  let current = parents.get(id);
  while (current !== undefined) {
    if (seen.has(current)) return true;
    seen.add(current);
    current = parents.get(current);
  }
  return false;
}

/** Nesting depth of `id` (0 = not inside a boundary). */
export const depthOf = (doc: Doc, id: string): number => ancestorsOf(doc, id).length;

/** Every membership rule violation, reported once per offending edge. */
export function membershipIssues(doc: Doc): MembershipIssue[] {
  const issues: MembershipIssue[] = [];
  const objects = OBJECTS(doc);
  const claims = new Map<string, string[]>();
  for (const { boundary, member } of membershipPairs(doc)) {
    const issue = (kind: MembershipIssueKind, message: string): void => {
      issues.push({ kind, boundary, member, code: ISSUE_CODES[kind], message });
    };
    if (!isBoundaryKind(boundary.kind)) {
      issue('kind', `${boundary.kind} "${boundary.id}" cannot contain members (only a group, container or component can)`);
      continue;
    }
    if (member === boundary.id) {
      issue('self', `${boundary.kind} "${boundary.id}" contains itself`);
      continue;
    }
    const seen = claims.get(member) ?? [];
    if ((boundary.contains ?? []).filter((m) => m === member).length > 1) {
      issue('duplicate', `${boundary.kind} "${boundary.id}" lists member "${member}" twice`);
      continue;
    }
    seen.push(boundary.id);
    claims.set(member, seen);
    if (seen.length > 1) {
      issue('multi-parent', `"${member}" is a direct member of more than one boundary (${seen.join(', ')})`);
      continue;
    }
    if (!objects.has(member)) continue; // unknown ids are P105, checked with the objects
    const depth = depthOf(doc, member);
    if (depth > MAX_BOUNDARY_DEPTH) {
      issue('depth', `"${member}" is nested ${depth} levels deep (limit ${MAX_BOUNDARY_DEPTH})`);
    }
  }
  // Cycles are reported once, on the boundary that closes the loop.
  for (const { boundary } of membershipPairs(doc)) {
    if (inCycle(doc, boundary.id)) {
      issues.push({
        kind: 'cycle',
        boundary,
        member: boundary.id,
        code: ISSUE_CODES.cycle,
        message: `${boundary.kind} membership is cyclic through "${boundary.id}"`,
      });
    }
  }
  return dedupe(issues);
}

const dedupe = (issues: MembershipIssue[]): MembershipIssue[] => {
  const seen = new Set<string>();
  const out: MembershipIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.code}\u0000${issue.boundary.id}\u0000${issue.member}\u0000${issue.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(issue);
  }
  return out;
};
