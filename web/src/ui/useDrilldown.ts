// SPDX-License-Identifier: GPL-3.0-only
// Drill-down and decomposition authoring for the shell (IR v12, FILE-FORMAT §3.2).
// The trail is re-derived from the live document after every edit, so undo,
// canvas writes and nested embedded edits cannot leave stale breadcrumbs.
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { CanvasController } from './CanvasController';
import type { WorkspaceManager } from '../workspace/workspace';
import type { Diagnostic } from '../engine/format/diagnostics';
import type { Doc, Obj, SourceBlock } from '../engine/model/types';
import { parsePDL } from '../engine/format/parser';
import { resolveDrilldown, blankSubdiagram, freeSubdiagramPath } from '../engine/model/hierarchy';
import { auditHierarchy } from './hierarchyAudit';
import {
  crumbs as crumbsOf, emptyTrail, noSubdiagram, parentOfTrail, popTo, pushEntry,
  type Crumb, type Trail, type TrailEntry, type TrailProblem,
} from './drillTrail';
import { embeddedTree, rootRef, type DocumentNode, type DocumentRef } from '../workspace/documents';
import { childAt, ownerAt } from './documentAddress';
import type { CommitDoc, DocumentSource } from './useDocumentSource';

export type DrillTarget =
  | { path: string; raw: string; label: string }
  | TrailProblem;

export interface DrilldownHandle {
  trail: Trail;
  crumbs: Crumb[];
  parent: TrailEntry['from'] | undefined;
  issues: Diagnostic[];
  notice: string | null;
  dismissNotice(): void;
  primary: Obj | null;
  targetOf(objectId: string | null): DrillTarget | null;
  /** Remove the sub-diagram this object owns (one undo restores it). */
  clear(objectId: string): void;
  /**
   * Give this object a blank sub-diagram inside the same file and open it:
   * one undoable document change, then the reader lands in the child.
   */
  create(objectId: string): void;
  drill(objectId: string): void;
  /**
   * Open the document a logical path names — the same address a `drilldown` line
   * writes and a `goto` step can name. The root file returns to itself; a child
   * is opened from the element that owns it, so the breadcrumb reads like the one
   * a press on that element produces.
   */
  openByPath(address: string): void;
  goTo(index: number): void;
  setSource(objectId: string, source: SourceBlock | null): void;
}

export interface DrilldownDeps {
  activePath: string | null;
  manager: WorkspaceManager;
  version: number;
  revision: unknown;
  ctrlRef: { current: CanvasController | null };
  commitDoc: CommitDoc;
  openFile: (path: string) => void;
  /** Current document; an embedded child still writes through its root. */
  source?: DocumentSource;
  setRef?: (ref: DocumentRef | null) => void;
}

const parseText = (text: string | null): Doc | null => (text === null ? null : parsePDL(text).doc);

/** The document the shell is editing: the parsed source, else the file on disk. */
const currentDocOf = (deps: DrilldownDeps): Doc | null => deps.source?.doc
  ?? (deps.activePath === null ? null : parseText(deps.manager.text(deps.activePath)));

const labelOf = (obj: Obj): string => obj.name ?? obj.id;

const omit = (obj: Obj, key: 'drilldown' | 'source'): Obj => {
  const next = { ...obj };
  delete next[key];
  return next;
};

const problem = (code: TrailProblem['code'], message: string): TrailProblem => ({ code, message });

interface TargetInfo {
  raw: string;
  path: string;
}

/** Resolve a decomposition from the live doc without assuming a VFS read. */
function targetOfObject(doc: Doc | null, declaring: string, objectId: string): TargetInfo | TrailProblem | null {
  const obj = doc?.objects.find((o) => o.id === objectId);
  if (obj === undefined) return null;
  const target = obj.drilldown;
  if (target === undefined) return noSubdiagram(labelOf(obj));
  const resolved = resolveDrilldown(declaring, target.path);
  if (!resolved.ok) {
    return problem(resolved.problem,
      resolved.problem === 'not-pcd'
        ? `drilldown target is not a .pcd path: "${target.path}"`
        : `drilldown target escapes the workspace: "${target.path}"`);
  }
  return { raw: target.path, path: resolved.path };
}

function flattenNodes(nodes: readonly DocumentNode[], out: DocumentNode[] = []): DocumentNode[] {
  for (const node of nodes) {
    out.push(node);
    flattenNodes(node.children, out);
  }
  return out;
}

function embeddedNodeFor(
  root: string | null,
  manager: WorkspaceManager,
  path: string,
): DocumentNode | undefined {
  if (root === null) return undefined;
  const rootDoc = parseText(manager.text(root));
  if (rootDoc === null) return undefined;
  return flattenNodes(embeddedTree(root, rootDoc)).find((node) => node.path === path);
}

interface NavigateDeps {
  root: string | null;
  manager: WorkspaceManager;
  declaring: string;
  info: TargetInfo;
  trail: Trail;
  obj: Obj | undefined;
  setNotice(message: string): void;
  setTrail(trail: Trail): void;
  setRef?: (ref: DocumentRef | null) => void;
}

/** Reveal the document that carries the child: an owner holds its own sub-diagram. */
function navigate(d: NavigateDeps): void {
  const from = { path: d.declaring, objectId: '', label: '' };
  const next = pushEntry(d.trail, d.info.path, {
    ...from,
    objectId: d.obj?.id ?? '',
    label: d.obj === undefined ? d.info.path : labelOf(d.obj),
  });
  if (next.problem !== undefined) {
    d.setNotice(next.problem.message);
    return;
  }
  // The child only exists inside its owner, so opening it means revealing the
  // document that carries it — never switching to a file of its own.
  const node = embeddedNodeFor(d.root, d.manager, d.info.path);
  if (node === undefined) {
    d.setNotice(`"${d.info.path}" is no longer embedded in "${d.root}"`);
    return;
  }
  d.setRef?.(node.ref);
  d.setTrail(next.trail);
}

/**
 * A flow step (or any other address) asking for a document by path. The address
 * is resolved against the root file's ownership tree, which is what makes a child
 * reachable without pretending it is a workspace file. An address already open in
 * the trail is walked back to instead of appended, so the breadcrumb never lists
 * one document twice.
 */
function openAddress(d: OpenAddressDeps, address: string): void {
  const open = d.trail.findIndex((entry) => entry.path === address);
  if (open >= 0) {
    d.goTo(open);
    return;
  }
  if (address === d.root) {
    d.setNotice(null);
    d.setRef?.(d.root === null ? null : rootRef(d.root));
    if (d.root !== null) d.setTrail([{ path: d.root }]);
    return;
  }
  if (d.root === null) return;
  const rootDoc = parseText(d.manager.text(d.root));
  const node = childAt(d.root, rootDoc, address);
  const owner = ownerAt(d.root, rootDoc, address);
  if (node === null || owner === null) {
    d.setNotice(`"${address}" is not a document in "${d.root}"`);
    return;
  }
  d.setNotice(null);
  const next = pushEntry(d.trail, address, {
    path: owner.declaring, objectId: owner.objectId, label: owner.label,
  });
  if (next.problem !== undefined) {
    d.setNotice(next.problem.message);
    return;
  }
  d.setRef?.(node.ref);
  d.setTrail(next.trail);
}

interface OpenAddressDeps {
  root: string | null;
  manager: WorkspaceManager;
  trail: Trail;
  setRef?: (ref: DocumentRef | null) => void;
  setTrail(trail: Trail): void;
  setNotice(message: string | null): void;
  goTo(index: number): void;
}

export interface DrillLayer {
  drill: DrilldownHandle;
  sourceId: string | null;
  openSource(objectId: string): void;
  closeSource(): void;
  doc: Doc | null;
}

interface CreateDeps {
  ctrl: CanvasController;
  current: Doc;
  /** The file that holds the owner — undo and redo must write there, not into the child. */
  ref: DocumentRef;
  declaring: string;
  root: string;
  trail: Trail;
  objectId: string;
  commitDoc: CommitDoc;
  manager: WorkspaceManager;
  setNotice(message: string | null): void;
  setTrail(trail: Trail): void;
  setRef?: (ref: DocumentRef | null) => void;
}

/**
 * A child that no longer resolves — its owner was reverted by an undo, or the
 * `drilldown` line was deleted — cannot be read. Walk back to the file that does
 * exist instead of leaving a blank canvas behind a breadcrumb pointing nowhere.
 */
function useMissingChildFallback(
  deps: DrilldownDeps,
  root: string | null,
  declaring: string,
  setTrail: (trail: Trail) => void,
  setNotice: (message: string | null) => void,
): void {
  const source = deps.source;
  const missing = source !== undefined && source.ref.segments.length > 0 && source.doc === null;
  const setRef = deps.setRef;
  useEffect(() => {
    if (!missing || root === null) return;
    setNotice(`"${declaring}" is no longer in "${root}" — back to the file that holds it`);
    setRef?.(rootRef(root));
    setTrail([{ path: root }]);
  }, [missing, root, declaring, setNotice, setRef, setTrail]);
}

/**
 * "New sub-diagram": one undoable document change that gives the element a blank
 * child inside the same file, then the same navigation a drill-down takes. The
 * write and the navigation read one freshly built document, because the fact this
 * gesture created is the one the reader is about to look at — the previous
 * render's document still says the element owns nothing.
 */
function createSubdiagram(d: CreateDeps): void {
  const owner = d.current.objects.find((o) => o.id === d.objectId);
  // One child per element: a second run would replace the drawing the author
  // already made in the first one.
  if (owner === undefined || owner.drilldown !== undefined) return;
  const raw = freeSubdiagramPath(d.current, d.declaring, d.objectId);
  const resolved = resolveDrilldown(d.declaring, raw);
  if (!resolved.ok) return;
  const updated: Doc = {
    ...d.current,
    objects: d.current.objects.map((o) => (o.id === d.objectId
      ? { ...o, drilldown: { path: raw, doc: blankSubdiagram(o) } }
      : o)),
  };
  const write = (doc: Doc): void => d.commitDoc(doc, d.ref);
  d.ctrl.pushDocCommand('New sub-diagram', write, d.current, updated);
  write(updated);
  d.setNotice(null);
  navigate({
    root: d.root,
    manager: d.manager,
    declaring: d.declaring,
    info: { raw, path: resolved.path },
    trail: d.trail,
    obj: updated.objects.find((o) => o.id === d.objectId),
    setNotice: d.setNotice,
    setTrail: d.setTrail,
    setRef: d.setRef,
  });
}

export function useDrillLayer(deps: DrilldownDeps): DrillLayer {
  const drill = useDrilldown(deps);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const doc = useMemo<Doc | null>(
    () => deps.source?.doc ?? (deps.activePath === null
      ? null
      : parseText(deps.manager.text(deps.activePath))),
    [deps.activePath, deps.manager, deps.version, deps.revision, deps.source],
  );
  return {
    drill,
    sourceId,
    doc,
    openSource: (objectId) => setSourceId(objectId),
    closeSource: () => setSourceId(null),
  };
}

function useDocumentFacts(deps: DrilldownDeps) {
  const { activePath, manager, version, revision, source } = deps;
  const root = source?.root ?? activePath;
  const declaring = source?.label ?? activePath ?? '';
  const doc = useMemo<Doc | null>(() => source?.doc
    ?? (activePath === null ? null : parseText(manager.text(activePath))),
  [activePath, manager, version, revision, source]);
  const issues = useMemo<Diagnostic[]>(() => {
    void version;
    void revision;
    // The findings cover the whole tree of the open file: a child lives inside it.
    return root === null ? [] : auditHierarchy(manager.text(root), root);
  }, [root, manager, version, revision]);
  const primary = useMemo<Obj | null>(
    () => doc?.objects.find((o) => o.drilldown !== undefined) ?? null,
    [doc],
  );
  return { root, declaring, doc, issues, primary };
}

export function useDrilldown(deps: DrilldownDeps): DrilldownHandle {
  const { ctrlRef, commitDoc, setRef } = deps;
  const [trail, setTrail] = useState<Trail>(emptyTrail);
  const [notice, setNotice] = useState<string | null>(null);
  const { root, declaring, doc, issues, primary } = useDocumentFacts(deps);
  const { manager } = deps;
  useMissingChildFallback(deps, root, declaring, setTrail, setNotice);
  useEffect(() => {
    if (root === null) {
      setTrail(emptyTrail);
      return;
    }
    setTrail((current) => {
      if (current[current.length - 1]?.path === root) return current;
      if (current.some((entry) => entry.path === root)) return current;
      return [{ path: root }];
    });
  }, [root]);


  const targetOf = (objectId: string | null): DrillTarget | null => {
    if (objectId === null || root === null) return null;
    const obj = doc?.objects.find((o) => o.id === objectId);
    if (obj === undefined) return null;
    // An element that never had a relation is an empty state, not a fault: the
    // panel offers the picker under "No subordinate diagram yet" instead of a
    // warning about a line the author has not written.
    if (obj.drilldown === undefined) return null;
    const info = targetOfObject(doc, declaring, objectId);
    if (info === null) return null;
    if ('code' in info) return info;
    return { ...info, label: labelOf(obj) };
  };

  const drill = (objectId: string): void => {
    if (root === null) return;
    const info = targetOfObject(doc, declaring, objectId);
    if (info === null) return;
    if ('code' in info) {
      setNotice(info.message);
      return;
    }
    setNotice(null);
    navigate({
      root,
      manager,
      declaring,
      info,
      trail,
      obj: doc?.objects.find((o) => o.id === objectId),
      setNotice,
      setTrail,
      setRef,
    });
  };
  const openByPath = (address: string): void =>
    openAddress({ root, manager, trail, setRef, setTrail, setNotice, goTo }, address);
  const goTo = (index: number): void => {
    const entry = trail[index];
    if (entry === undefined) return;
    setNotice(null);
    setTrail(popTo(trail, index));
    if (entry.path === root) {
      setRef?.(root === null ? null : rootRef(root));
      return;
    }
    const node = embeddedNodeFor(root, manager, entry.path);
    if (node === undefined) {
      setNotice(`"${entry.path}" is no longer embedded in "${root}"`);
      return;
    }
    setRef?.(node.ref);
  };
  const commit = (next: (current: Doc) => Doc, label: string): void => {
    const ctrl = ctrlRef.current;
    const currentDoc = currentDocOf(deps);
    if (ctrl === null || currentDoc === null) return;
    // Route every hierarchical edit through the code-sync writer: it updates
    // the buffer and, when the ref is nested, writes back through the root.
    const write = commitDoc;
    const updated = next(currentDoc);
    ctrl.pushDocCommand(label, write, currentDoc, updated);
    write(updated);
  };
  const clear = (objectId: string): void => {
    commit((current) => ({
      ...current,
      objects: current.objects.map((o) => (o.id === objectId ? omit(o, 'drilldown') : o)),
    }), 'Remove sub-diagram');
  };
  /**
   * "New sub-diagram": the owner gains a blank child that travels inside it, and
   * the command then opens that child.
   */
  const create = (objectId: string): void => {
    const ctrl = ctrlRef.current;
    const current = currentDocOf(deps);
    if (ctrl === null || current === null || root === null) return;
    createSubdiagram({
      ctrl, current, declaring, root, trail, objectId, commitDoc, manager,
      ref: deps.source?.ref ?? rootRef(root),
      setNotice, setTrail, setRef,
    });
  };
  const setSource = (objectId: string, value: SourceBlock | null): void => {
    commit((current) => ({
      ...current,
      objects: current.objects.map((o) => {
        if (o.id !== objectId) return o;
        return value === null ? omit(o, 'source') : { ...o, source: value };
      }),
    }), value === null ? 'Remove source' : 'Edit source');
  };
  return {
    trail,
    crumbs: crumbsOf(trail),
    parent: parentOfTrail(trail),
    issues,
    notice,
    dismissNotice: () => setNotice(null),
    primary,
    targetOf,
    drill,
    openByPath,
    goTo,
    setSource,
    clear,
    create,
  };
}
