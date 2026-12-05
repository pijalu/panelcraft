// SPDX-License-Identifier: GPL-3.0-only
// The two surfaces of the shell and the rule that separates them.
//
// The editor is *not* unmounted when the Diagrams home is shown. It stays in the
// document, laid out at its real size, hidden and inert. That is what keeps a
// round trip free: the canvas controller keeps its viewport, the selection and
// the undo stack, CodeMirror keeps its caret and its own history, and the tab
// strip keeps the tabs. Restoring that state from a snapshot would always be a
// partial restore — undo stacks do not serialize.
//
// Hiding rather than unmounting also removes the "fitted a zero-sized canvas"
// failure mode: a display:none canvas measures 0×0, and returning to it would
// re-fit the camera. Here the measured size never changes.
//
// Hidden and inert is not yet "takes no input": the browser's own editing
// commands bypass `inert`, so the layer refuses them itself (see the effect).
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { DiagramsHome } from './DiagramsHome';
import type { DiagramLibrary } from './useDiagramLibrary';

export interface DiagramsLayerProps {
  library: DiagramLibrary;
  workspaceName: string;
  /** False until the workspace record has been read from storage. */
  ready: boolean;
  /** The Files view: the workspace tree with its create/rename/delete actions. */
  files: ComponentChildren;
  /** The editor subtree: body, canvas overlays and source layer. */
  children: ComponentChildren;
}

export function DiagramsLayer(props: DiagramsLayerProps): ComponentChildren {
  const hidden = props.library.view === 'diagrams';
  const { library } = props;
  const editor = useRef<HTMLDivElement | null>(null);
  // `inert` covers focus and pointer events, not the browser's own editing
  // commands: Chromium still delivers Undo to the last editing host — the code
  // view in here — when a reader presses mod+Z on a home card, and the buffer
  // empties behind the home. While hidden, the surface refuses every native
  // input event before the editor can see it; shown again, input flows as before.
  useEffect(() => {
    const host = editor.current;
    if (host === null || !hidden) return;
    const refuse = (event: Event): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    host.addEventListener('beforeinput', refuse, { capture: true });
    return () => host.removeEventListener('beforeinput', refuse, { capture: true });
  }, [hidden]);
  return (
    <div class="app-surfaces" data-view={library.view}>
      <div
        ref={editor}
        class="app-editor"
        data-testid="editor-surface"
        data-hidden={hidden ? 'true' : 'false'}
        inert={hidden}
        aria-hidden={hidden ? 'true' : undefined}
      >
        {props.children}
      </div>
      {hidden ? (
        <DiagramsHome
          entries={library.entries}
          workspaceName={props.workspaceName}
          ready={props.ready}
          theme={library.theme}
          previews={library.previews}
          focusPath={library.focusPath}
          activePath={library.focusPath}
          onOpen={library.open}
          onNew={library.create}
          files={props.files}
          onImport={library.importFiles}
          onOpenFile={library.openFile}
        />
      ) : null}
    </div>
  );
}
