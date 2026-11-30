// SPDX-License-Identifier: GPL-3.0-only
// Connector identity is explicit in authored documents. Positional ids exist only
// in the canvas projection and the unpersisted Default flow.
import type { Doc, FlowStep, Link } from './types';

/** One explicit connector-id change carried by a structured canvas edit. */
export interface LinkRename {
  from: string;
  to: string;
}

/** Canvas-side id for one link; anonymous ids never become document data by rendering. */
export function canvasLinkId(link: Pick<Link, 'id'>, index: number): string {
  return link.id ?? `#${index}`;
}

function updateSteps(steps: FlowStep[], from: string, to: string | null): FlowStep[] {
  return steps.flatMap((step) => {
    if (step.type === 'alt') {
      for (const branch of step.branches) branch.steps = updateSteps(branch.steps, from, to);
    } else if (step.type === 'par') {
      step.lanes = step.lanes.map((lane) => updateSteps(lane, from, to));
    } else if (step.type === 'msg' && step.linkRef === from) {
      if (to === null) return [];
      step.linkRef = to;
    }
    return [step];
  });
}

/** Rename a link and every nested message reference in one document transition. */
export function renameLinkId(doc: Doc, from: string, to: string): boolean {
  if (from === to) return true;
  const link = doc.links.find((candidate) => candidate.id === from);
  if (link === undefined || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(to) ||
    doc.links.some((candidate) => candidate.id === to)) return false;
  link.id = to;
  for (const flow of doc.flows) flow.steps = updateSteps(flow.steps, from, to);
  return true;
}

/** Remove message steps for links deleted by a structured canvas operation. */
export function removeLinkReferences(doc: Doc, removed: ReadonlySet<string>): void {
  if (removed.size === 0) return;
  for (const id of removed) {
    for (const flow of doc.flows) flow.steps = updateSteps(flow.steps, id, null);
  }
}
