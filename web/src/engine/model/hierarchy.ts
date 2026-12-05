// SPDX-License-Identifier: GPL-3.0-only
// Sub-diagram hierarchy and embedded source (docs/FILE-FORMAT.md §3.2, §3.3).
//
// The hierarchy is authored on the owner object only — `drilldown embedded "<path>"
// { … }` — so an edge has exactly one author and the two ends can never disagree.
// Every kind may own a sub-diagram: what a shape holds is an authoring choice, not a
// level in a fixed hierarchy. Everything here is pure, and because a child always
// travels inside its owner, no rule needs to read another file.
import { diag, type Diagnostic } from '../format/diagnostics';
import { printDoc } from '../format/printer';
import { FORMAT_VERSION, IR_VERSION, type Doc, type Obj } from './types';

/** `source` limits (§3.3): per object and per document, in bytes and lines. */
export const SOURCE_MAX_OBJECT_BYTES = 65536;
export const SOURCE_MAX_OBJECT_LINES = 4096;
export const SOURCE_MAX_DOC_BYTES = 262144;

/** Embedded decomposition limits (P218): depth, child count and root bytes. */
export const EMBED_MAX_DEPTH = 8;
export const EMBED_MAX_NODES = 64;
export const EMBED_MAX_BYTES = 262144;

/** Why a `drilldown` path cannot be used as a sub-diagram's identity. */
export type TargetProblem = 'escape' | 'not-pcd';

export type ResolvedTarget =
  | { ok: true; path: string }
  | { ok: false; problem: TargetProblem };

/** Absolute paths, backslash separators and empty strings are unusable. */
const isIllegalShape = (raw: string): boolean =>
  raw === '' || raw.startsWith('/') || raw.includes('\\');

/** True when `dir/raw` climbs above the workspace root at any step. */
const escapesRoot = (dir: string, raw: string): boolean => {
  let depth = 0;
  for (const seg of `${dir}/${raw}`.split('/')) {
    if (seg === '..') depth -= 1;
    else if (seg !== '' && seg !== '.') depth += 1;
    if (depth < 0) return true;
  }
  return false;
};

/** POSIX-normalise `dir/raw` ('' = root), keeping the format's separators. */
const joinPosix = (dir: string, raw: string): string => {
  const parts: string[] = [];
  for (const seg of `${dir}/${raw}`.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
};

/**
 * Resolve a `drilldown` path written in `fromPath` to a workspace path.
 * Rejects absolute paths, backslash separators, traversal above the workspace root
 * and non-`.pcd` suffixes — all of them `P213`.
 */
export function resolveDrilldown(fromPath: string, raw: string): ResolvedTarget {
  if (isIllegalShape(raw)) return { ok: false, problem: 'escape' };
  const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '';
  if (escapesRoot(dir, raw)) return { ok: false, problem: 'escape' };
  const path = joinPosix(dir, raw);
  if (!path.toLowerCase().endsWith('.pcd')) return { ok: false, problem: 'not-pcd' };
  return { ok: true, path };
}

/** The object that owns the sub-diagram of `doc`, if any. */
export function decomposingObject(doc: Doc): Obj | undefined {
  return doc.objects.find((o) => o.drilldown !== undefined);
}

/** All objects of `doc` that own a sub-diagram, in document order. */
export function decomposers(doc: Doc): Obj[] {
  return doc.objects.filter((o) => o.drilldown !== undefined);
}

// --- authoring ---------------------------------------------------------------

/**
 * The blank drawing a new sub-diagram starts from: no objects, no links, and the
 * owner's own name as its title, so the explorer tree and the breadcrumbs read a
 * name instead of a file name the author never chose. Everything else is what
 * every document carries, which is what makes the block valid the moment it is
 * written.
 */
export function blankSubdiagram(owner: Obj): Doc {
  return {
    irVersion: IR_VERSION,
    formatVersion: FORMAT_VERSION,
    title: owner.name ?? owner.id,
    imports: [],
    icons: [],
    objects: [],
    links: [],
    flows: [],
  };
}

/**
 * Every logical path this document tree already claims, keyed as resolved from
 * its own file. A repeated path stops the walk: the document already reports the
 * cycle, and a second visit would say nothing new.
 */
function claimedPaths(doc: Doc, declaring: string, out: Set<string>): void {
  for (const obj of decomposers(doc)) {
    const child = obj.drilldown;
    if (child === undefined) continue;
    const target = resolveDrilldown(declaring, child.path);
    if (!target.ok || out.has(target.path)) continue;
    out.add(target.path);
    claimedPaths(child.doc, target.path, out);
  }
}

/**
 * A logical path no sub-diagram of this tree claims yet, derived from the owner's
 * id (`api.pcd`). Two owners can never resolve to one child (P211) and two files
 * can never embed the same path (P219), so a derived path that is already taken
 * gains a counter instead of producing a document that reports itself.
 */
export function freeSubdiagramPath(doc: Doc, file: string | undefined, objectId: string): string {
  const claimed = new Set<string>();
  // The file's own path is already spoken for: a breadcrumb step is identified by
  // its path, so a child named exactly like the file that holds it could not be
  // told apart from the file itself.
  claimed.add(joinPosix('', file ?? ''));
  claimedPaths(doc, file ?? '', claimed);
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? `${objectId}.pcd` : `${objectId}-${n}.pcd`;
    const resolved = resolveDrilldown(file ?? '', candidate);
    if (resolved.ok && !claimed.has(resolved.path)) return candidate;
  }
}

// --- validation -------------------------------------------------------------

interface DrillCheckCtx {
  doc: Doc;
  file: string | undefined;
  out: Diagnostic[];
}

/** Children claimed by two objects of the same document (`P211`). */
function checkDuplicateTargets(ctx: DrillCheckCtx): void {
  const claimed = new Map<string, Obj>();
  for (const obj of decomposers(ctx.doc)) {
    const target = resolveDrilldown(ctx.file ?? '', obj.drilldown?.path ?? '');
    if (!target.ok) continue;
    const first = claimed.get(target.path);
    if (first === undefined) {
      claimed.set(target.path, obj);
      continue;
    }
    ctx.out.push(diag(
      'P211',
      `"${obj.id}" and "${first.id}" both claim the sub-diagram "${target.path}"`
        + ' (one child per owner: keep one drilldown line)',
      obj.pos.line,
      obj.pos.col,
    ));
  }
}

/** Embedded source limits (`P217`), per object and per document. */
function checkSource(doc: Doc, out: Diagnostic[]): void {
  const encoder = new TextEncoder();
  let total = 0;
  let first: Obj | undefined;
  for (const obj of doc.objects) {
    if (obj.source === undefined) continue;
    first ??= obj;
    const bytes = encoder.encode(obj.source.lines.join('\n')).length;
    total += bytes;
    if (bytes > SOURCE_MAX_OBJECT_BYTES || obj.source.lines.length > SOURCE_MAX_OBJECT_LINES) {
      out.push(diag(
        'P217',
        `source on "${obj.id}" is ${bytes} bytes in ${obj.source.lines.length} lines`
          + ` (limit ${SOURCE_MAX_OBJECT_BYTES} bytes / ${SOURCE_MAX_OBJECT_LINES} lines)`,
        obj.pos.line,
        obj.pos.col,
      ));
    }
  }
  if (first !== undefined && total > SOURCE_MAX_DOC_BYTES) {
    out.push(diag(
      'P217',
      `embedded source totals ${total} bytes (limit ${SOURCE_MAX_DOC_BYTES} per document)`,
      first.pos.line,
      first.pos.col,
    ));
  }
}

interface EmbedState {
  owners: Map<string, string>;
  nodes: number;
  bytes: number;
}

/** Validate the logical path of an embedded child (`P213`). */
function checkEmbeddedPath(ctx: DrillCheckCtx, obj: Obj): string | null {
  const raw = obj.drilldown?.path ?? '';
  const target = resolveDrilldown(ctx.file ?? '', raw);
  if (target.ok) return target.path;
  ctx.out.push(diag(
    'P213',
    target.problem === 'not-pcd'
      ? `embedded child path "${raw}" is not a .pcd path`
      : `embedded child path "${raw}" escapes the workspace or is not a relative POSIX path`,
    obj.pos.line,
    obj.pos.col,
  ));
  return null;
}

/** Cycles, duplicate ownership and size limits of the embedded graph. */
function checkEmbeddedGraph(
  ctx: DrillCheckCtx,
  obj: Obj,
  child: Doc,
  path: string,
  depth: number,
  ancestors: readonly string[],
  state: EmbedState,
): void {
  if (ancestors.includes(path)) {
    ctx.out.push(diag('P220',
      `embedded decomposition cycle: ${[...ancestors, path].join(' → ')}`,
      obj.pos.line, obj.pos.col));
    return;
  }
  const owner = ctx.file ?? '';
  const previous = state.owners.get(path);
  if (previous !== undefined && previous !== owner) {
    ctx.out.push(diag('P219',
      `child "${path}" is embedded by both "${previous}" and "${owner}"`,
      obj.pos.line, obj.pos.col));
    return;
  }
  state.owners.set(path, owner);
  state.nodes += 1;
  state.bytes += new TextEncoder().encode(printDoc(child)).length;
  if (depth > EMBED_MAX_DEPTH || state.nodes > EMBED_MAX_NODES || state.bytes > EMBED_MAX_BYTES) {
    ctx.out.push(diag('P218',
      `embedded decomposition exceeds limits (depth ${depth}/${EMBED_MAX_DEPTH},`
        + ` children ${state.nodes}/${EMBED_MAX_NODES}, bytes ${state.bytes}/${EMBED_MAX_BYTES})`,
      obj.pos.line, obj.pos.col));
  }
  if (depth > EMBED_MAX_DEPTH) return;
  checkTree({ ...ctx, doc: child, file: path }, depth + 1,
    [...ancestors, path], state);
}

/** One document of the tree; embedded children recurse with their logical path. */
function checkTree(ctx: DrillCheckCtx, depth: number, ancestors: readonly string[], state: EmbedState): void {
  checkDuplicateTargets(ctx);
  checkSource(ctx.doc, ctx.out);
  for (const obj of decomposers(ctx.doc)) {
    const child = obj.drilldown;
    if (child === undefined) continue;
    const path = checkEmbeddedPath(ctx, obj);
    if (path === null) continue;
    checkEmbeddedGraph(ctx, obj, child.doc, path, depth, ancestors, state);
  }
}

/**
 * Registers every hierarchy finding for `doc` (§3.2/§3.3, codes P211, P213,
 * P217–P220). Every rule reads the document tree itself, so validation needs no
 * file access and cannot disagree with what the document says.
 */
export function checkHierarchy(doc: Doc, file: string | undefined, out: Diagnostic[]): void {
  const ctx: DrillCheckCtx = { doc, file, out };
  checkTree(ctx, 1, file === undefined ? [] : [file], {
    owners: new Map(), nodes: 0, bytes: 0,
  });
}
