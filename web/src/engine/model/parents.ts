// SPDX-License-Identifier: GPL-3.0-only
// Container parent projection (FILE-FORMAT §3.4, IR v16): the single place that
// turns group-owned `contains` lists into the question "who is your direct
// parent?".
//
// One author: only a `group` names members, and a member never names its group.
// One projection: validation, automatic layout, the properties panel and the
// canvas all ask this module instead of re-deriving parents with their own rule,
// which is how a document could previously mean two different things in two
// places (last-writer-wins map overwrite order).
//
// Pure over the document: no DOM, no Preact, no storage.

import type { Doc, Obj } from './types';

/** Maximum nesting depth of group boundaries (§3.4). */
export const MAX_GROUP_DEPTH = 8;

/** Direct parent of every member id, chosen deterministically. */
export type ParentMap = ReadonlyMap<string, string>;

/** Why one membership edge is invalid, in the order the format documents it. */
export type MembershipIssueKind = 'self' | 'duplicate' | 'multi-parent' | 'cycle' | 'depth';

/** One invalid membership edge: the group, the member and the reason. */
export interface MembershipIssue {
  kind: MembershipIssueKind;
  /** The group whose `contains` list is at fault. */
  group: Obj;
  /** The member id named in that list. */
  member: string;
  /** Diagnostic code the format assigns to this kind (`P223`–`P226`). */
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
};

const OBJECTS = (doc: Doc): Map<string, Obj> => new Map(doc.objects.map((o) => [o.id, o]));

/**
 * Every `contains` entry in document order, as (group, member) pairs. Repeated
 * entries and self-references are kept: the caller reports them instead of the
 * projection hiding them.
 */
export function membershipPairs(doc: Doc): { group: Obj; member: string }[] {
  const pairs: { group: Obj; member: string }[] = [];
  for (const o of doc.objects) {
    if (o.kind !== 'group') continue;
    for (const member of o.contains ?? []) pairs.push({ group: o, member });
  }
  return pairs;
}

/**
 * First-parent-wins projection: for each member, the group that lists it. A
 * document where two groups claim one object is invalid (`P224`) and is reported
 * by {@link membershipIssues}; this map still answers so a broken file stays
 * renderable, using document order as the tie-break.
 */
export function parentMap(doc: Doc): ParentMap {
  const parent = new Map<string, string>();
  for (const { group, member } of membershipPairs(doc)) {
    if (member === group.id) continue;
    if (!parent.has(member)) parent.set(member, group.id);
  }
  return parent;
}

/** Direct members of each group, in `contains` order. */
export function childrenMap(doc: Doc): ReadonlyMap<string, string[]> {
  const children = new Map<string, string[]>();
  for (const o of doc.objects) {
    if (o.kind !== 'group') continue;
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
 * `true` when walking up from `id` revisits a group — that is, when `id` is part
 * of a membership cycle. A cycle can never be *shown* by {@link ancestorsOf},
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
  for (const { group, member } of membershipPairs(doc)) {
    const issue = (kind: MembershipIssueKind, message: string): void => {
      issues.push({ kind, group, member, code: ISSUE_CODES[kind], message });
    };
    if (member === group.id) {
      issue('self', `group "${group.id}" contains itself`);
      continue;
    }
    const seen = claims.get(member) ?? [];
    if ((group.contains ?? []).filter((m) => m === member).length > 1) {
      issue('duplicate', `group "${group.id}" lists member "${member}" twice`);
      continue;
    }
    seen.push(group.id);
    claims.set(member, seen);
    if (seen.length > 1) {
      issue('multi-parent', `"${member}" is a direct member of more than one group (${seen.join(', ')})`);
      continue;
    }
    if (!objects.has(member)) continue; // unknown ids are P105, checked with the objects
    const depth = depthOf(doc, member);
    if (depth > MAX_GROUP_DEPTH) {
      issue('depth', `"${member}" is nested ${depth} levels deep (limit ${MAX_GROUP_DEPTH})`);
    }
  }
  // Cycles are reported once, on the group that closes the loop.
  for (const { group } of membershipPairs(doc)) {
    if (inCycle(doc, group.id)) {
      issues.push({
        kind: 'cycle',
        group,
        member: group.id,
        code: ISSUE_CODES.cycle,
        message: `group membership is cyclic through "${group.id}"`,
      });
    }
  }
  return dedupe(issues);
}

const dedupe = (issues: MembershipIssue[]): MembershipIssue[] => {
  const seen = new Set<string>();
  const out: MembershipIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.code}\u0000${issue.group.id}\u0000${issue.member}\u0000${issue.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(issue);
  }
  return out;
};
