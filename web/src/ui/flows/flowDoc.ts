// SPDX-License-Identifier: GPL-3.0-only
// Pure flow-document editing (M5-WP4). The flow editor is "just another text
// producer": it parses the file text, mutates the doc's flows, and prints —
// the resulting text goes through the M4 sync machine (machine.textChanged)
// so persistence, canvas projection, and the sync chip stay honest (D-M4-6).
//
// Step addressing: a path is a list of child indices walking containers —
// [i] top-level step i; alt at i: [i, branch, step, ...]; par at i:
// [i, lane, step, ...]. Mutators operate in place on a caller-owned Flow —
// retext() owns the parse/print lifecycle.
import { parsePDL } from '../../engine/format/parser';
import { printDoc } from '../../engine/format/printer';
import type { Branch, CameraSpec, Doc, Flow, FlowStep, Link, Obj } from '../../engine/model/types';
import { isBoundaryKind } from '../../engine/model/types';
import { resolveMsg } from '../../engine/flows/plan';
import type { LinkRename } from '../../engine/model/linkOps';
import { s } from '../strings';

type StepList = FlowStep[];

/** The list that holds the step addressed by `path` (walks alt branches /
 * par lanes pairwise: [container, branch|lane, step, …]). */
function listAt(flow: Flow, path: number[]): StepList | null {
  let list: StepList = flow.steps;
  let d = 0;
  while (d < path.length) {
    const i = path[d];
    const step = i === undefined ? undefined : list[i];
    if (step === undefined) return null;
    if (d + 1 >= path.length) return list; // path's last index lives in `list`
    const k = path[d + 1];
    if (k === undefined) return null;
    if (step.type === 'alt') {
      const b = step.branches[k];
      if (b === undefined) return null;
      list = b.steps;
    } else if (step.type === 'par') {
      const l = step.lanes[k];
      if (l === undefined) return null;
      list = l;
    } else {
      return null;
    }
    d += 2;
  }
  return list;
}

/** Fetch the step at `path` (child indices through alt branches / par lanes). */
export function getAt(flow: Flow, path: number[]): FlowStep | null {
  const list = listAt(flow, path);
  if (list === null) return null;
  const i = path[path.length - 1];
  const step = i === undefined ? undefined : list[i];
  return step ?? null;
}

/** The list holding the step at `path`, plus its index (for mutators). */
function holder(flow: Flow, path: number[]): { list: StepList; index: number } | null {
  const list = listAt(flow, path);
  const index = path[path.length - 1];
  if (list === null || index === undefined) return null;
  return { list, index };
}

/** Pre-order listing for the editor UI (row rendering + drag context). */
export interface FlatStep {
  path: number[];
  step: FlowStep;
  depth: number;
  branch?: string;
  lane?: number;
}

export function flatSteps(flow: Flow): FlatStep[] {
  const out: FlatStep[] = [];
  const walk = (
    steps: StepList,
    prefix: number[],
    depth: number,
    tag: FlatStep | null,
  ): void => {
    steps.forEach((step, i) => {
      const here = [...prefix, i];
      const meta: FlatStep = {
        path: here,
        step,
        depth,
        ...(tag?.branch === undefined ? {} : { branch: tag.branch }),
        ...(tag?.lane === undefined ? {} : { lane: tag.lane }),
      };
      out.push(meta);
      if (step.type === 'alt') {
        step.branches.forEach((b: Branch, bi: number) => walk(b.steps, [...here, bi], depth + 1, { path: here, step, depth, branch: b.label }));
      } else if (step.type === 'par') {
        step.lanes.forEach((lane: StepList, li: number) => walk(lane, [...here, li], depth + 1, { path: here, step, depth, lane: li }));
      }
    });
  };
  walk(flow.steps, [], 0, null);
  return out;
}

// --- templates ---------------------------------------------------------------

/** Blank step of `kind` (editor "add step"); pos 0:0 (synthetic). */
export function newStep(kind: FlowStep['type']): FlowStep {
  const pos = { line: 0, col: 0 };
  switch (kind) {
    case 'intro':
      return { type: 'intro', text: s('New intro'), pos };
    case 'msg':
      return { type: 'msg', linkRef: '', pos };
    case 'process':
      return { type: 'process', target: '', pos };
    case 'alt':
      return {
        type: 'alt',
        label: s('Alternative'),
        pos,
        branches: [
          { label: s('option 1'), steps: [], pos },
          { label: s('option 2'), steps: [], pos },
        ],
      };
    case 'par':
      return { type: 'par', label: s('In parallel'), pos, lanes: [[], []] };
    case 'goto':
      return { type: 'goto', flow: '', pos };
    case 'info':
      return { type: 'info', text: s('Note'), pos };
    case 'conclusion':
      return { type: 'conclusion', text: s('Summary'), pos };
  }
}

// --- mutators (in place on caller-owned Flow) --------------------------------

/** The two steps that frame a walkthrough. */
export type FramingKind = 'intro' | 'conclusion';

/**
 * Index of the flow's framing step of `kind`, or null.
 *
 * The properties panel always offers an introduction and a conclusion, and an
 * empty one is not part of the document at all — so "absent" is the normal
 * state of a fresh flow rather than an error. A framing step is only recognised
 * at the top level: the same kind nested in an alternative is that branch's own
 * prose, not the flow's frame.
 */
export function framingPath(flow: Flow, kind: FramingKind): number[] | null {
  for (let i = 0; i < flow.steps.length; i += 1) {
    if (flow.steps[i]?.type === kind) return [i];
  }
  return null;
}

/** Authored framing text, or '' when the flow has none. */
export function framingText(flow: Flow, kind: FramingKind): string {
  const path = framingPath(flow, kind);
  const step = path === null ? null : getAt(flow, path);
  if (step === null || !('text' in step) || step.text === undefined) return '';
  return step.text;
}

/**
 * Set (or clear) the flow's introduction or conclusion.
 *
 * Non-empty text creates the step the first time — an introduction at the front,
 * a conclusion at the end — and patches it afterwards. Empty text removes the
 * step, because an empty frame must not print a line or take a row in the step
 * list.
 */
export function setFraming(flow: Flow, kind: FramingKind, text: string): void {
  const value = text.trim() === '' ? '' : text;
  const path = framingPath(flow, kind);
  if (path === null) {
    if (value === '') return;
    const step = { type: kind, text: value, pos: { line: 0, col: 0 } } as FlowStep;
    if (kind === 'intro') flow.steps.unshift(step);
    else flow.steps.push(step);
    return;
  }
  if (value === '') {
    removeAt(flow, path);
    return;
  }
  patchStep(flow, path, { text: value } as Partial<FlowStep>);
}

export function appendStep(flow: Flow, step: FlowStep): void {
  flow.steps.push(step);
}

export function patchStep(flow: Flow, path: number[], patch: Partial<FlowStep>): void {
  const loc = holder(flow, path);
  if (loc === null) return;
  const cur = loc.list[loc.index];
  if (cur === undefined) return;
  loc.list[loc.index] = { ...cur, ...patch } as FlowStep;
}

/** UX08-WP13: set or clear a step's camera override (`null` = Automatic). */
export function setStepCamera(flow: Flow, path: number[], camera: CameraSpec | null): void {
  patchStep(flow, path, camera === null ? { camera: undefined } : { camera });
}

export function removeAt(flow: Flow, path: number[]): void {
  const loc = holder(flow, path);
  if (loc === null) return;
  loc.list.splice(loc.index, 1);
}

/** Move a step to `toIndex` within ITS OWN list (drag reorder, FR-F1). */
export function moveStep(flow: Flow, path: number[], toIndex: number): void {
  const loc = holder(flow, path);
  if (loc === null) return;
  const clamped = Math.max(0, Math.min(loc.list.length - 1, toIndex));
  const [moved] = loc.list.splice(loc.index, 1);
  if (moved === undefined) return;
  loc.list.splice(clamped, 0, moved);
}

/**
 * F-18: clone the step at `path` and insert the copy right after it (deep
 * clone — branches/lanes travel with it). Returns false for an unknown path.
 */
export function duplicateStep(flow: Flow, path: number[]): boolean {
  const at = holder(flow, path);
  if (at === null) return false;
  const step = at.list[at.index];
  if (step === undefined) return false;
  at.list.splice(at.index + 1, 0, structuredClone(step));
  return true;
}

export function addBranch(flow: Flow, altPath: number[], label: string): void {
  const step = getAt(flow, altPath);
  if (step?.type !== 'alt') return;
  step.branches.push({ label, steps: [], pos: { line: 0, col: 0 } });
}

export function addLane(flow: Flow, parPath: number[]): void {
  const step = getAt(flow, parPath);
  if (step?.type !== 'par') return;
  step.lanes.push([]);
}

// --- doc-level ---------------------------------------------------------------

export interface IndexedLink {
  link: Link;
  index: number;
}


/** Explicit references keep parallel links distinct when steps are restored. */
export function ensureLinkIds(doc: Doc): void {
  const used = new Set(doc.links.flatMap((link) => link.id === undefined ? [] : [link.id]));
  let seq = 1;
  doc.links.forEach((link) => {
    if (link.id !== undefined) return;
    while (used.has(`L${seq}`)) seq += 1;
    link.id = `L${seq}`;
    used.add(link.id);
    seq += 1;
  });
}

function connectionStep(linkRef: string): FlowStep {
  return { type: 'msg', linkRef, pos: { line: 0, col: 0 } };
}

/**
 * True for a shape that only frames other shapes: a boundary kind that lists
 * members. It answers "what is this made of?" rather than acting in the story, so
 * deriving a step for it would narrate a frame. A boundary that its own connector
 * names is a participant and stays in the flow — the connector decided that.
 */
function isFramingOnlyObject(obj: Obj): boolean {
  return isBoundaryKind(obj.kind) && (obj.contains?.length ?? 0) > 0;
}

/** A current, reference-only walkthrough in strict connector creation order. */
export function diagramSteps(doc: Doc): FlowStep[] {
  const ids = new Set(doc.objects.map((obj) => obj.id));
  const represented = new Set<string>();
  const steps: FlowStep[] = [];
  doc.links.forEach((link, index) => {
    if (!ids.has(link.from) || !ids.has(link.to)) return;
    // Every anonymous link gets an ephemeral ref in this unpersisted flow.
    // Materialisation replaces it with durable document data.
    steps.push(connectionStep(link.id ?? `#${index}`));
    represented.add(link.from);
    represented.add(link.to);
  });
  doc.objects.forEach((obj) => {
    if (represented.has(obj.id) || isFramingOnlyObject(obj)) return;
    steps.push({ type: 'process', target: obj.id, pos: { line: 0, col: 0 } });
  });
  return steps;
}

/** Diagram connections absent from this flow's message projection. */
export function hiddenLinks(doc: Doc, flow: Flow): IndexedLink[] {
  const visible = new Set(
    flatSteps(flow)
      .filter(({ step }) => step.type === 'msg')
      .map(({ step }) => step.type === 'msg' ? resolveMsg(doc, step)?.index : undefined)
      .filter((index) => index !== undefined),
  );
  return doc.links.flatMap((link, index) => visible.has(index) ? [] : [{ link, index }]);
}

/** Restore a hidden connection at the end of the manually ordered flow. */
export function showFlowLink(doc: Doc, flowId: string, linkIndex: number): void {
  const flow = doc.flows.find((candidate) => (candidate.id ?? candidate.title) === flowId);
  if (flow === undefined) return;
  ensureLinkIds(doc);
  const link = doc.links[linkIndex];
  if (link !== undefined) appendStep(flow, connectionStep(link.id!));
}

export function addFlow(doc: Doc, title: string, seq: number): void {
  ensureLinkIds(doc);
  doc.flows.push({ title, id: `flow${seq}`, steps: diagramSteps(doc), pos: { line: 0, col: 0 } });
}

export interface FlowPatch {
  title?: string;
  description?: string;
  notes?: string;
  presentation?: boolean;
}

/**
 * UX08-WP12: flow-level metadata edits. An empty title is ignored (the grammar
 * needs one). The two description forms are atomic: editing one removes the
 * other, so a flow never carries two competing sources of prose.
 */
export function patchFlow(flow: Flow, patch: FlowPatch): void {
  if (patch.title !== undefined && patch.title !== '') flow.title = patch.title;
  if (patch.description !== undefined) {
    if (patch.description === '') delete flow.description;
    else flow.description = patch.description;
  }
  if (patch.notes !== undefined) {
    const value = patch.notes.replace(/\r\n?/g, '\n');
    if (value === '') delete flow.description;
    else flow.description = value;
  }
  if (patch.presentation !== undefined) {
    if (patch.presentation) flow.presentation = true;
    else delete flow.presentation;
  }
}

/** A flow-only source write and the identity changes its canvas must adopt. */
export interface RetextResult {
  text: string;
  linkRenames: LinkRename[];
}

/** Parse → mutate → print, retaining explicit identity operations for the canvas. */
export function retextResult(text: string, mutate: (doc: Doc) => void): RetextResult | null {
  const { doc } = parsePDL(text.trim() === '' ? 'pcd 1.0\n' : text);
  if (doc === null) return null;
  const before = diagramMembership(doc);
  const previousIds = doc.links.map((link) => link.id);
  mutate(doc);
  // Flow commands may annotate links, but they never own diagram membership.
  if (JSON.stringify(before) !== JSON.stringify(diagramMembership(doc))) return null;
  const linkRenames = doc.links.flatMap((link, index) => {
    const from = previousIds[index] ?? `#${index}`;
    return link.id !== undefined && link.id !== from ? [{ from, to: link.id }] : [];
  });
  return { text: printDoc(doc), linkRenames };
}

/** Parse → mutate → print. null when the text does not parse (editor blocked).
 *  A blank file has no header yet, so it is seeded with one before the first
 *  edit — otherwise the first authored flow would print into an invalid file. */
export function retext(text: string, mutate: (doc: Doc) => void): string | null {
  return retextResult(text, mutate)?.text ?? null;
}

/** Identity of the drawing protected by every flow-only whole-document write. */
function diagramMembership(doc: Doc): { objects: string[]; links: string[] } {
  return {
    objects: doc.objects.map((obj) => obj.id),
    links: doc.links.map((link) => `${link.from}\u0000${link.to}\u0000${link.bidir === true}`),
  };
}
