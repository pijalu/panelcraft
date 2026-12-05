// SPDX-License-Identifier: GPL-3.0-only
// The Diagrams library: everything the home view needs from the workspace, and
// the two decisions that connect home and editor (open a drawing, go back).
//
// The editor is never unmounted by navigation — the home is a layer over it, so
// selection, viewport, tabs, the code caret, the CodeMirror history and the
// canvas undo stack are simply still there when the reader comes back. What this
// hook owns is the *view* and the focus intent, not the session: preserving the
// session is the absence of a teardown, and a snapshot-and-restore would be the
// partial implementation that silently drops undo.
import { useEffect, useRef, useState } from 'preact/hooks';
import { createDocumentPreviewRenderer } from '../../engine/preview/documentPreview';
import type { PreviewTheme } from '../../engine/preview/documentPreview';
import type { WorkspaceManager } from '../../workspace/workspace';
import type { DocumentSource } from '../useDocumentSource';
import { readFileAsBytes, readFileAsText } from '../download';
import { buildCatalog, type CatalogSources, type DiagramEntry } from './catalog';
import { DiagramPreviewStore } from './previewStore';
import { initialView, type AppView } from './viewRoute';

/** First free `diagram.pcd`, `diagram-2.pcd`, … in the workspace root. */
export function freeDiagramPath(manager: WorkspaceManager): string {
  if (!manager.hasFile('diagram.pcd')) return 'diagram.pcd';
  for (let n = 2; ; n += 1) {
    const path = `diagram-${n}.pcd`;
    if (!manager.hasFile(path)) return path;
  }
}

/** Read-only catalog view of the live workspace manager. */
function catalogSources(manager: WorkspaceManager): CatalogSources {
  return {
    list: () => manager.files().map((file) => file.path),
    read: (path) => (manager.hasFile(path) ? manager.text(path) : null),
  };
}

/**
 * The theme a card must be drawn in, read from the applied document theme so a
 * card and the canvas can never disagree, whatever the preference resolves to.
 */
function currentTheme(): PreviewTheme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export interface DiagramLibrary {
  view: AppView;
  entries: DiagramEntry[];
  previews: DiagramPreviewStore;
  theme: PreviewTheme;
  /** Card to focus when the home appears; the drawing the editor holds. */
  focusPath: string | null;
  open(path: string): void;
  back(): void;
  /**
   * Reveal the editor without changing the open file. Used when the reader picks
   * something in a home view that only makes sense in the drawing — an embedded
   * child of the active file, say — so the click lands where the answer is.
   */
  showEditor(): void;
  /** Create a file from `text` (a template, or the blank document) and open it. */
  create(text: string): void;
  /** Import files (or a workspace ZIP) and stay on the home. */
  importFiles(files: FileList | null): void;
  /** Open one drawing file and go straight to the editor. */
  openFile(files: FileList | null): void;
}

export interface DiagramLibraryArgs {
  manager: WorkspaceManager;
  ready: boolean;
  version: number;
  activePath: string | null;
  source: DocumentSource;
  /** Focus target of the editor (the canvas), focused after opening a card. */
  canvasRef: { current: SVGSVGElement | null };
  onFlash(message: string): void;
  /** Theme preference; cards re-render when it changes. */
  themeDependency: unknown;
}

export function useDiagramLibrary(args: DiagramLibraryArgs): DiagramLibrary {
  const [view, setView] = useState<AppView>(() => initialView(window.location.hash));
  const [theme, setTheme] = useState<PreviewTheme>(currentTheme);
  const storeRef = useRef<DiagramPreviewStore | null>(null);
  if (storeRef.current === null) {
    storeRef.current = new DiagramPreviewStore(createDocumentPreviewRenderer(), catalogSources(args.manager));
  }
  const previews = storeRef.current;
  useEffect(() => () => previews.dispose(), [previews]);
  useEffect(() => setTheme(currentTheme()), [args.themeDependency]);

  // The catalog is rebuilt when the workspace changes; a preview is only
  // requested when a card is actually shown, so this stays cheap.
  const entries = args.ready ? buildCatalog(catalogSources(args.manager)) : [];

  const open = (path: string): void => {
    args.manager.openFile(path);
    setView('editor');
  };

  // Opening a drawing focuses the canvas, so the canvas keys (1–9, arrows,
  // Space-drag, F) work without an extra click. This runs after the commit that
  // makes the editor visible again — focusing during the click handler would be
  // undone by the browser's own focus handling of the pressed card.
  useEffect(() => {
    if (view !== 'editor') return;
    args.canvasRef.current?.focus();
  }, [view]);

  const back = (): void => setView('diagrams');
  const showEditor = (): void => setView('editor');

  const create = (text: string): void => {
    const path = freeDiagramPath(args.manager);
    args.manager.createFileAt(path, text);
    open(path);
  };

  const fail = (error: unknown): void =>
    args.onFlash(error instanceof Error ? error.message : String(error));

  const importFiles = (files: FileList | null): void => {
    if (files === null || files.length === 0) return;
    void importInto(args.manager, files).then(
      () => undefined, // staying on the home is the point: the new cards appear
      fail,
    );
  };

  const openFile = (files: FileList | null): void => {
    if (files === null || files.length === 0) return;
    void importInto(args.manager, files).then((paths) => {
      const first = paths[0];
      if (first !== undefined) open(first);
    }, fail);
  };

  return {
    view,
    entries,
    previews,
    theme,
    focusPath: args.activePath,
    open,
    back,
    showEditor,
    create,
    importFiles,
    openFile,
  };
}

/**
 * Import by suffix: a `.zip` replaces the workspace (an archive is a workspace),
 * everything else is added as drawings. Returns the paths that became drawings
 * so the caller can open one; a ZIP returns nothing to open.
 */
async function importInto(manager: WorkspaceManager, files: FileList): Promise<string[]> {
  const list = [...files];
  const zip = list.find((file) => /\.zip$/i.test(file.name));
  if (zip !== undefined) {
    await manager.importZip(await readFileAsBytes(zip));
    return [];
  }
  const texts = await Promise.all(list.map(async (file) => ({ name: file.name, text: await readFileAsText(file) })));
  return manager.importFiles(texts);
}
