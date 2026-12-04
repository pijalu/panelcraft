// SPDX-License-Identifier: GPL-3.0-only
// Diagrams home catalog: the list of drawings a workspace can show as cards,
// plus the two derived facts a card needs before it renders anything — the
// display name and a content key.
//
// The key answers "would the picture change?". A card is a picture of one file,
// but a file may `import` another, so the picture also depends on the imported
// text. Hashing the source together with every reachable import keeps a card's
// cached preview honest when a *dependency* is edited, without re-rendering the
// whole grid. Theme and card size are added by the preview cache, not here.
import { parsePDL } from '../../engine/format/parser';
import { resolvePath } from '../../engine/model/imports';
import { BLANK_TEXT } from '../EmptyState';
import { stem } from '../paths';

/** One drawings file as the home needs it. */
export interface DiagramEntry {
  /** Workspace-relative path — the identity a card opens and focuses by. */
  path: string;
  /** File name without its extension; the card's headline. */
  title: string;
  /** Folder the file lives in, `''` at the workspace root. */
  folder: string;
  /** The file's text. Kept so a preview never re-reads the store. */
  source: string;
  /**
   * Identity of the picture: source + every imported file's text. Two entries
   * with the same key must produce the same picture at the same size and theme.
   */
  key: string;
  /** Why the file cannot be drawn, or `null` when it parses. */
  invalid: string | null;
  /** Objects in the file; `0` with `invalid === null` means an empty drawing. */
  objectCount: number;
}

/** Read-only access the catalog needs; the workspace manager is the live one. */
export interface CatalogSources {
  /** Every `.pcd` path in the workspace, in the store's own order. */
  list(): string[];
  read(path: string): string | null;
}

/** Diagram files are the `.pcd` documents; other files are imports or assets. */
export function isDiagramPath(path: string): boolean {
  return /\.pcd$/i.test(path);
}

/** FNV-1a, 32-bit — small, dependency-free, and stable across runs. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Everything the picture of `path` depends on, in a fixed order. Import cycles
 * are cut by the visited set: the preview reports a cycle diagnostic, and the
 * key only has to change when the reachable text changes.
 */
function contentKey(sources: CatalogSources, path: string, source: string): string {
  const parts = [`${path}\u0000${source}`];
  const seen = new Set([path]);
  const queue = [{ path, source }];
  while (queue.length > 0) {
    const item = queue.shift();
    if (item === undefined) break;
    for (const imp of importsOf(item.source)) {
      const target = resolvePath(item.path, imp);
      if (target === null || seen.has(target)) continue;
      seen.add(target);
      const text = sources.read(target);
      parts.push(`${target}\u0000${text ?? '\u0000missing'}`);
      if (text !== null) queue.push({ path: target, source: text });
    }
  }
  return hash(parts.join('\u0001'));
}

/** Import paths of `source`, ignoring a document that does not parse yet. */
function importsOf(source: string): string[] {
  const parsed = parsePDL(source);
  return parsed.doc === null ? [] : parsed.doc.imports.map((i) => i.path);
}

/** What parsing says about a file: why it cannot be drawn, and what is in it. */
function parseFacts(source: string): { invalid: string | null; objectCount: number } {
  const parsed = parsePDL(source);
  const failure = parsed.diagnostics.find((d) => d.severity === 'error');
  if (failure === undefined) return { invalid: null, objectCount: parsed.doc?.objects.length ?? 0 };
  return {
    invalid: `${failure.code} at ${failure.line}:${failure.col}: ${failure.message}`,
    objectCount: 0,
  };
}

function entryFor(sources: CatalogSources, path: string, raw: string): DiagramEntry {
  // An untouched file has no bytes at all, and a byte-less file has no header to
  // parse. The editor already reads that as a blank document (it opens on the
  // header line), so the card must read it the same way — otherwise every new
  // drawing would be announced as broken.
  const source = raw.trim() === '' ? BLANK_TEXT : raw;
  const slash = path.lastIndexOf('/');
  const facts = parseFacts(source);
  return {
    path,
    title: stem(path),
    folder: slash === -1 ? '' : path.slice(0, slash),
    source,
    key: contentKey(sources, path, source),
    ...facts,
  };
}

/**
 * Every drawing in the workspace, ordered by title then path so the grid is
 * stable across saves (a workspace listing is depth-order, not alphabetical).
 */
export function buildCatalog(sources: CatalogSources): DiagramEntry[] {
  const entries: DiagramEntry[] = [];
  for (const path of sources.list()) {
    if (!isDiagramPath(path)) continue;
    const source = sources.read(path);
    if (source === null) continue;
    entries.push(entryFor(sources, path, source));
  }
  return entries.sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path));
}

/**
 * Search over names and folders. Words are matched independently and in any
 * order, so "check api" finds `flows/checkout-api.pcd` — the query is a filter,
 * not a path.
 */
export function filterCatalog(entries: DiagramEntry[], query: string): DiagramEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) return entries;
  return entries.filter((entry) => {
    const haystack = `${entry.title} ${entry.folder} ${entry.path}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
