// SPDX-License-Identifier: GPL-3.0-only
// Header row (extracted to keep App under the function-length gate): title,
// toolbar, workspace banners. Error dismissal is local to this row.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { Banners } from './Banners';
import { StatusPill } from './StatusPill';
import { AppMenu } from './AppMenu';
import { ChevronLeftIcon, PlayIcon } from './icons';
import { useWorkspace } from './useWorkspace';
import type { WorkspaceManager } from '../workspace/workspace';
import type { UiLayoutHandle } from './useUiLayout';
import { s } from './strings';
import type { AppThemeHandle } from './useAppTheme';
import type { PwaHandle } from './usePwa';
import type { CanvasGridHandle } from './useCanvasGrid';
import type { PlacementHandle } from './usePlacement';
import type { CommandSelection, RouteResetTarget } from './commandPolicy';

function errorToShow(manager: WorkspaceManager, dismissed: string | null, ready: boolean): string | null {
  if (!ready || manager.openError === null || manager.openError === dismissed) return null;
  return manager.openError;
}

/**
 * The way home. It lives in the header (and in the application menu) rather than
 * on a shortcut: there is no global key for it, so Tab reaches it and no existing
 * shortcut is taken.
 */
function BackToDiagrams(props: { onBack: () => void }): ComponentChildren {
  return (
    <button type="button" class="app-back" data-testid="back-to-diagrams" onClick={props.onBack}>
      <ChevronLeftIcon /> {s('Back to diagrams')}
    </button>
  );
}

export function AppHeader(props: {
  ws: ReturnType<typeof useWorkspace>;
  svgRef: RefObject<SVGSVGElement | null>;
  onFlash(msg: string): void;
  onClearRequest(): void;
  onOpenDirectory?: () => void;
  onSnapshotsRequest(): void;
  onVersionsRequest(): void;
  /** F-24: open the unified history affordance. */
  onHistoryRequest(): void;
  /** F-16: enter presentation mode from the application menu. */
  onPresentRequest(): void;
  ui: UiLayoutHandle;
  theme: AppThemeHandle;
  /** F-25: system-status pill. */
  dirty: boolean;
  savedAt: number | null;
  problems: number;
  /** UX08-WP04: install + update lifecycle owned by the shell. */
  pwa: PwaHandle;
  /** UX08-WP05: canvas grid preference. */
  grid: CanvasGridHandle;
  /** How a newly chosen shape gets its geometry (draw or drop). */
  placement: PlacementHandle;
  selection: CommandSelection;
  onResetRoutes: (target: RouteResetTarget) => void;
  onResetDiagramLayout: () => void;
  /** Present while a drawing is open: return to the Diagrams home. */
  onBack?: () => void;
}) {
  const { ws } = props;
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  const [dismissedStorageError, setDismissedStorageError] = useState<string | null>(null);
  return (
    <>
      <header class="app-header">
        <div class="app-brand">
          <img
            class="app-brand-icon"
            data-testid="app-brand-icon"
            src="./icons/icon-192.png"
            width="32"
            height="32"
            alt={s('PanelCraft')}
          />
          <span class="app-title" aria-hidden="true">
            <span>{s('Panel')}</span>
            <span class="app-title-accent">{s('Craft')}</span>
          </span>
        </div>
        <StatusPill dirty={props.dirty} savedAt={props.savedAt} problems={props.problems} />
        {props.onBack === undefined ? null : <BackToDiagrams onBack={props.onBack} />}
        {/* Keep presentation discoverable from the shell, not only in a menu. */}
        <button
          type="button"
          class="app-present"
          data-testid="present-open"
          aria-label={s('Present a flow')}
          title={s('Present a flow')}
          onClick={props.onPresentRequest}
        >
          <PlayIcon />
        </button>
        <AppMenu
          manager={ws.manager}
          ready={ws.ready}
          activePath={ws.ready ? ws.manager.activePath : null}
          svgRef={props.svgRef}
          ui={props.ui}
          theme={props.theme}
          privateMode={ws.manager.ephemeral}
          onFlash={props.onFlash}
          onHistoryRequest={props.onHistoryRequest}
          onPresent={props.onPresentRequest}
          onSnapshotsRequest={props.onSnapshotsRequest}
          onVersionsRequest={props.onVersionsRequest}
          onClearRequest={props.onClearRequest}
          onOpenDirectory={props.onOpenDirectory}
          onToggleEphemeral={(on) => {
            ws.clearReminder();
            void ws.manager.setEphemeral(on);
          }}
          install={{
            availability: props.pwa.install,
            promptInstall: () => void props.pwa.installPrompt(),
            guide: () => void props.pwa.installPrompt(),
          }}
          update={{
            state: props.pwa.update,
            unapplied: props.pwa.unapplied,
            restart: () => void props.pwa.restart(),
          }}
          placement={{ mode: props.placement.mode, setMode: props.placement.setMode }}
          grid={{
            // The menu only needs the value + setters, not the hook handle.
            type: props.grid.grid.type,
            snap: props.grid.grid.snap,
            setType: props.grid.setType,
            setSnap: props.grid.setSnap,
          }}
          selection={props.selection}
          onResetRoutes={props.onResetRoutes}
          onResetDiagramLayout={props.onResetDiagramLayout}
          onBack={props.onBack}
        />
      </header>
      <Banners
        openError={errorToShow(ws.manager, dismissedError, ws.ready)}
        storageError={!ws.ready || ws.manager.storageError === dismissedStorageError ? null : ws.manager.storageError}
        onDismissStorageError={() => setDismissedStorageError(ws.manager.storageError)}
        quotaDegraded={ws.ready && ws.manager.quotaDegraded}
        ephemeral={ws.ready && ws.manager.ephemeral}
        reminder={ws.reminder}
        onDismissError={() => setDismissedError(ws.manager.openError)}
        onDismissReminder={ws.clearReminder}
        update={
          props.pwa.updateVisible
            ? {
                unapplied: props.pwa.unapplied,
                // Restart is explicit consent: with unapplied code the banner asks
                // first, so this confirmed click forces the swap.
                onRestart: () => void props.pwa.restart({ force: props.pwa.unapplied !== null }),
                onLater: () => props.pwa.later(),
              }
            : null
        }
      />
    </>
  );
}
