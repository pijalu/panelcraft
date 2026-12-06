// SPDX-License-Identifier: GPL-3.0-only
// Document addresses (bugs.md "a flow cannot live inside a sub-diagram"): a
// sub-diagram is addressed by its logical path — the one the breadcrumb shows and
// the one a `drilldown` line names — and that address has to work everywhere a
// file path already works. A `goto` step that names a child, the flow launcher
// and the player's own text lookup all speak the same language, so the resolution
// lives here once instead of in each port.
//
// Nothing here invents a VFS path: a child address never becomes a workspace file,
// it resolves inside the root document that carries it.
import { parsePDL } from '../engine/format/parser';
import { printDoc } from '../engine/format/printer';
import { resolveDrilldown } from '../engine/model/hierarchy';
import type { Doc } from '../engine/model/types';
import { embeddedTree, type DocumentNode } from '../workspace/documents';

/** Flatten an ownership tree into the documents it carries, parents first. */
export function flattenTree(nodes: readonly DocumentNode[], out: DocumentNode[] = []): DocumentNode[] {
  for (const node of nodes) {
    out.push(node);
    flattenTree(node.children, out);
  }
  return out;
}

/** The document a root carries at `address`, or null when no child lives there. */
export function childAt(rootPath: string, root: Doc | null, address: string): DocumentNode | null {
  if (root === null) return null;
  return flattenTree(embeddedTree(rootPath, root)).find((node) => node.path === address) ?? null;
}

/** Text of the document at `address`, as the writer would print it. */
export function addressText(rootPath: string, root: Doc | null, address: string): string | null {
  const node = childAt(rootPath, root, address);
  return node === null ? null : printDoc(node.doc);
}

export interface OwnerRef {
  /** The document that declares the child. */
  declaring: string;
  /** Element that owns the child, and the name a breadcrumb shows for it. */
  objectId: string;
  label: string;
}

const labelOf = (name: string | undefined, id: string): string =>
  name === undefined || name === '' ? id : name;

/**
 * The element that owns `address`, found by walking the same relations the
 * breadcrumb walks — so a `goto` that names a child arrives with the owner's name
 * rather than a raw path, and a nested child is found at any depth.
 */
export function ownerAt(rootPath: string, root: Doc | null, address: string): OwnerRef | null {
  if (root === null) return null;
  const walk = (doc: Doc, declaring: string): OwnerRef | null => {
    for (const obj of doc.objects) {
      const raw = obj.drilldown?.path;
      if (raw === undefined) continue;
      const resolved = resolveDrilldown(declaring, raw);
      if (!resolved.ok) continue;
      if (resolved.path === address) {
        return { declaring, objectId: obj.id, label: labelOf(obj.name, obj.id) };
      }
      const child = obj.drilldown?.doc;
      if (child === undefined) continue;
      const deeper = walk(child, resolved.path);
      if (deeper !== null) return deeper;
    }
    return null;
  };
  return walk(root, rootPath);
}

/** Parse a root file's text once, for callers that resolve several addresses. */
export function rootDocOf(text: string | null): Doc | null {
  if (text === null) return null;
  try {
    return parsePDL(text).doc;
  } catch {
    return null;
  }
}
