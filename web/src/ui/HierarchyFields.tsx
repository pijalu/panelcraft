// SPDX-License-Identifier: GPL-3.0-only
// Hierarchy fields of the properties panel (IR v12, FILE-FORMAT §3.2/§3.3). A
// sub-diagram lives inside the document that owns it, so the panel shows the one
// relation that exists and offers the three operations that make sense on it:
// start one, open the child, or remove it.
import type { ComponentChildren } from 'preact';
import type { TrailProblem } from './drillTrail';
import type { DrillTarget } from './useDrilldown';
import { s } from './strings';

export interface HierarchyFieldsProps {
  target: DrillTarget | null;
  onOpen(): void;
  onRemove(): void;
  /** "New sub-diagram": a blank child owned by this element, opened at once. */
  onCreate(): void;
  hasSource: boolean;
  language?: string;
  onOpenSource(): void;
}

const isProblem = (target: DrillTarget): target is TrailProblem => 'code' in target;

/** Current relation, the reason it is unusable, or the empty state. */
function RelationStatus(props: {
  target: DrillTarget | null;
  onOpen: () => void;
  onRemove: () => void;
  onCreate: () => void;
}) {
  const { target } = props;
  if (target === null) {
    return (
      <>
        <p class="muted" data-testid="prop-drill-empty">{s('No subordinate diagram yet')}</p>
        <button type="button" class="prop-action" data-testid="prop-drill-create" onClick={props.onCreate}>
          {s('New sub-diagram')}
        </button>
      </>
    );
  }
  if (isProblem(target)) {
    return <p class="muted prop-problem" role="status" data-testid="prop-drill-problem">{target.message}</p>;
  }
  return (
    <div class="prop-row">
      <button type="button" class="prop-action" data-testid="prop-open-child" onClick={props.onOpen}>
        {s('Open {label} diagram', { label: target.label })}
      </button>
      <button type="button" class="prop-action" data-testid="prop-drill-clear" onClick={props.onRemove}>
        {s('Remove sub-diagram')}
      </button>
    </div>
  );
}

export function HierarchyFields(props: HierarchyFieldsProps) {
  return (
    <>
      <RelationStatus
        target={props.target}
        onOpen={props.onOpen}
        onRemove={props.onRemove}
        onCreate={props.onCreate}
      />
      <Field label={s('Embedded source')} language={props.language}>
        <button type="button" class="prop-action" data-testid="prop-open-source" onClick={props.onOpenSource}>
          {props.hasSource ? s('View source') : s('Add source')}
        </button>
      </Field>
    </>
  );
}

/** Small labelled row used only here (keeps the panel's own `Field` untouched). */
function Field(props: { label: string; language?: string; children: ComponentChildren }) {
  return (
    <div class="field">
      <span class="field-label">
        {props.label}
        {props.language === undefined ? '' : ` (${props.language})`}
      </span>
      {props.children}
    </div>
  );
}
