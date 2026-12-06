// SPDX-License-Identifier: GPL-3.0-only
// Presentation drill-down (bugs.md "a flow cannot live inside a sub-diagram"): a
// reader presenting an architecture must be able to open the drawing an element
// owns and come back, without leaving the presentation. The bar walks the same
// ownership chain the editor's breadcrumb walks — one trail, two renderers — so a
// child is never a second kind of place.
//
// It sits in the presentation's own chrome rather than on the canvas: the canvas
// is the advance surface while presenting, and a hit target there would fight the
// transport. Every control is a plain button, so the whole chain is reachable by
// keyboard and the transport stays where it was.
import type { ComponentChildren } from 'preact';
import type { DrilldownHandle } from './useDrilldown';
import type { Doc } from '../engine/model/types';
import { s } from './strings';

export interface PresentHierarchyProps {
  drill: DrilldownHandle;
  /** The document on screen: what a reader can go deeper from. */
  doc: Doc | null;
  /** Called before any move, so playback never narrates a drawing it left. */
  onMove(): void;
}

/** The elements of the drawing on screen that own a sub-diagram, in order. */
function owners(doc: Doc | null): Array<{ id: string; label: string }> {
  return (doc?.objects ?? [])
    .filter((obj) => obj.drilldown !== undefined)
    .map((obj) => ({ id: obj.id, label: obj.name === undefined || obj.name === '' ? obj.id : obj.name }));
}

/** Every level above the current one, so a nested child can walk all the way up. */
function CrumbTrail(props: { drill: DrilldownHandle; onMove(): void }): ComponentChildren {
  const { crumbs } = props.drill;
  if (crumbs.length < 2) return null;
  return (
    <ol class="present-hierarchy-crumbs">
      {crumbs.filter((crumb) => !crumb.current).map((crumb) => (
        <li key={`${crumb.index}:${crumb.path}`}>
          <button
            type="button"
            data-testid={`present-back-${crumb.index}`}
            title={crumb.path}
            onClick={() => {
              props.onMove();
              props.drill.goTo(crumb.index);
            }}
          >
            {s('Back to {label}', { label: crumb.label })}
          </button>
        </li>
      ))}
    </ol>
  );
}

export function PresentHierarchy(props: PresentHierarchyProps): ComponentChildren {
  const deeper = owners(props.doc);
  const notice = props.drill.notice;
  if (deeper.length === 0 && props.drill.crumbs.length < 2 && notice === null) return null;
  return (
    <nav class="present-hierarchy" data-testid="present-hierarchy" aria-label={s('Diagram hierarchy')}>
      <CrumbTrail drill={props.drill} onMove={props.onMove} />
      {deeper.map((owner) => (
        <button
          key={owner.id}
          type="button"
          class="present-hierarchy-into"
          data-testid={`present-into-${owner.id}`}
          onClick={() => {
            props.onMove();
            props.drill.drill(owner.id);
          }}
        >
          {s('Open sub-diagram {label}', { label: owner.label })}
        </button>
      ))}
      {notice !== null && <p class="present-hierarchy-notice" role="status">{notice}</p>}
    </nav>
  );
}
