// SPDX-License-Identifier: GPL-3.0-only
// Properties panel: Identity / Style / Metadata / Decomposition /
// Advanced sections, each collapsible and persisted with the workspace layout.
// Controls cover what the format can express — name/kind/icon (identity),
// description/technology/tags/custom key-value properties (metadata), style
// overrides (fill/stroke/text), size (via `Fit`) and the link model
// (type/label/head/tail/line/width/bidir). Icon writes the object's identity
// field through one shared command. Every change is an undoable ValueChange in
// the controller; this file is presentational.
import type { ComponentChildren, Ref } from 'preact';
import { useRef, useState } from 'preact/hooks';
import type { CanvasController } from './CanvasController';
import type { DiagramLink, DiagramObject } from './CanvasController';
import { LINE_OPTIONS, MARKER_OPTIONS, ROUTE_OPTIONS, WIDTH_OPTIONS } from './connectorOptions';
import { VisualPicker } from './VisualPicker';
import { CloseIcon, DisclosureClosedIcon, DisclosureOpenIcon } from './icons';
import { IconField } from './IconPicker';
import { writeObjectIcon } from './iconCommands';
import { HierarchyFields } from './HierarchyFields';
import type { DrillTarget } from './useDrilldown';
import { isBoundaryKind } from '../engine/model/types';
import type { Doc, IconDecl } from '../engine/model/types';
import { drawingStyleSpecs, type DrawingStyleRegistry } from '../engine/render/drawingStyle';
import { anchorToChoice, choiceToAnchor, ANCHOR_SIDES, type AnchorSide } from '../engine/render/anchorControls';
import {
  SPARK_COUNT_BOUNDS,
  SPARK_SPEED_BOUNDS,
  validSparkCount,
  validSparkSpeed,
} from '../engine/flows/linkStyle';
import { s } from './strings';

type ObjectChange = CanvasController['updateObject'];
type LinkChange = CanvasController['updateLink'];
type AnchorChange = CanvasController['setLinkAnchor'];

/**
 * IR v10 hierarchy controls of the selected element (FILE-FORMAT.md §3.2, §3.3): the
 * resolved sub-diagram, its two operations and the source action.
 */
export interface HierarchyProps {
  target: DrillTarget | null;
  onOpen: () => void;
  onRemove: () => void;
  /** Start a sub-diagram this element owns; the shell opens it at once. */
  onCreate: () => void;
  hasSource: boolean;
  language?: string;
  onOpenSource: () => void;
}

export interface GeneralProps {
  doc: Doc | null;
  registry: DrawingStyleRegistry;
  onChange: (id: string | undefined) => void;
  onUpload: (file: File) => Promise<boolean>;
  uploadMessage?: { kind: 'success' | 'error'; text: string } | null;
}

/**
 * Container facts of one object (FILE-FORMAT §3.4): the group that owns it, the
 * groups it may join, its own direct members when it is a boundary, and the four
 * ordering commands. Plain data, so the panel stays presentational.
 */
export interface ContainerProps {
  /** Direct parent boundary id, or null when the object is not a member. */
  parent: string | null;
  /** Every boundary as a `Contained by` choice; ineligible ones carry the reason. */
  candidates: { id: string; name: string; eligible: boolean; reason?: 'self' | 'cycle' | 'depth' }[];
  /** Direct members of the selected boundary, in authored order. */
  members: { id: string; name: string }[];
  onSetParent: (objectId: string, boundaryId: string | null) => void;
  onRemoveMember: (memberId: string) => void;
  onOrder: (command: 'front' | 'forward' | 'backward' | 'back') => void;
  canOrder: (command: 'front' | 'forward' | 'backward' | 'back') => boolean;
}

export interface PropertiesPanelProps {
  obj: DiagramObject | null;
  link: DiagramLink | null;
  nameFieldRef?: Ref<HTMLInputElement>;
  /** UX08-WP08: the link Label field, focused when a link is inspected. */
  linkLabelRef?: Ref<HTMLInputElement>;
  onChangeObject: ObjectChange;
  onChangeLink: LinkChange;
  /** UX08-WP09: Start/End perimeter anchors (`Auto` = undefined). */
  onChangeAnchor?: AnchorChange;
  /** UX08-WP09: back to an automatic route / to no bends. */
  onResetRoute?: (id: string) => void;
  onResetBends?: (id: string) => void;
  /** F-13 `Fit` command: size the selection to its labels. */
  onFit?: () => void;
  /** F-10: collapse this panel into its rail. */
  /** IR v9: icons declared in this file (picker source). */
  projectIcons?: IconDecl[];
  /** IR v9: open the project-icon manager. */
  onManageIcons?: () => void;
  /** F-11: expanded state per section (persisted with the layout). */
  sections?: Record<string, boolean>;
  onToggleSection?: (section: string) => void;
  /** IR v10: decomposition + embedded source of the selected element. */
  hierarchy?: HierarchyProps;
  /** Diagram-wide controls shown when no object/link inspector owns the panel. */
  general?: GeneralProps;
  /** Containers, membership and ordering of the selected object (IR v16). */
  container?: ContainerProps;
}

/**
 * F-25 (Miller's law): four verbs cover most diagrams; the rest live behind
 * "More types" instead of making the picker a nine-item wall.
 */
const PRIMARY_LINK_TYPES = ['uses', 'requests', 'reads', 'writes'];
const MORE_LINK_TYPES = ['includes', 'returns', 'publishes', 'subscribes', 'data'];
const LINK_TYPES = [...PRIMARY_LINK_TYPES, ...MORE_LINK_TYPES];

function Field(props: { label: string; children: ComponentChildren }) {
  return (
    <label class="field">
      <span class="field-label">{props.label}</span>
      {props.children}
    </label>
  );
}

/** Collapsible section with a persisted expanded state (F-11). */
function Section(props: {
  id: string;
  title: string;
  open: boolean;
  onToggle?: (section: string) => void;
  children: ComponentChildren;
}) {
  return (
    <section class="prop-section" data-testid={`section-${props.id}`}>
      <button
        type="button"
        class="prop-section-head"
        data-testid={`section-toggle-${props.id}`}
        aria-expanded={props.open}
        aria-controls={`prop-section-body-${props.id}`}
        onClick={() => props.onToggle?.(props.id)}
      >
        <span aria-hidden="true">{props.open ? <DisclosureOpenIcon /> : <DisclosureClosedIcon />}</span>
        <span>{props.title}</span>
      </button>
      {props.open && (
        <div class="prop-section-body" id={`prop-section-body-${props.id}`}>
          {props.children}
        </div>
      )}
    </section>
  );
}

/** Custom key-value properties (F-11): add, edit, remove — inline rows. */
function PropertiesEditor(props: { obj: DiagramObject; onChange: ObjectChange }) {
  const rows = props.obj.properties ?? [];
  const update = (next: Array<{ key: string; value: string }>): void => {
    props.onChange(props.obj.id, { properties: next });
  };
  return (
    <div class="prop-list" data-testid="prop-properties">
      {rows.map((row, i) => (
        <div class="prop-row" key={`${row.key}-${i}`}>
          <input
            aria-label={s('Property {n} key', { n: i + 1 })}
            data-testid={`prop-prop-key-${i}`}
            value={row.key}
            onInput={(e) => {
              const next = rows.map((r, j) =>
                j === i ? { ...r, key: (e.target as HTMLInputElement).value } : r,
              );
              update(next);
            }}
          />
          <input
            aria-label={s('Property {n} value', { n: i + 1 })}
            data-testid={`prop-prop-value-${i}`}
            value={row.value}
            onInput={(e) => {
              const next = rows.map((r, j) =>
                j === i ? { ...r, value: (e.target as HTMLInputElement).value } : r,
              );
              update(next);
            }}
          />
          <button
            type="button"
            class="prop-row-del"
            data-testid={`prop-prop-del-${i}`}
            aria-label={s('Remove property {n}', { n: i + 1 })}
            onClick={() => update(rows.filter((_, j) => j !== i))}
          >
            <CloseIcon />
          </button>
        </div>
      ))}
      <button
        type="button"
        class="prop-action"
        data-testid="prop-prop-add"
        onClick={() => update([...rows, { key: `key${rows.length + 1}`, value: '' }])}
      >
        {s("+ property")}{' '}</button>
    </div>
  );
}

/** Style override controls: fill/stroke/text colours. */
function StyleControls(props: {
  obj: DiagramObject;
  onChange: ObjectChange;
}) {
  const style = props.obj.style ?? {};
  const set = (patch: Partial<NonNullable<DiagramObject['style']>>): void => {
    props.onChange(props.obj.id, { style: { ...style, ...patch } });
  };
  return (
    <>
      <label class="field field-checkbox">
        <input
          type="checkbox"
          data-testid="prop-dashed"
          checked={props.obj.dashed === true}
          onChange={(e) => props.onChange(props.obj.id, { dashed: (e.target as HTMLInputElement).checked })}
        />
        <span class="field-label">{s("Dashed border")}</span>
      </label>
      {(['fill', 'stroke', 'text'] as const).map((key) => (
        <Field key={key} label={s(key)}>
          <input
            type="color"
            data-testid={`prop-style-${key}`}
            value={style[key] ?? '#4b5563'}
            onInput={(e) =>
              set({ [key]: (e.target as HTMLInputElement).value } as Partial<typeof style>)
            }
          />
        </Field>
      ))}
    </>
  );
}

/**
 * Icon lives in Identity because it writes the object's identity-level `icon`
 * field. The drawn value (style override or own icon) is shown, and the one
 * write command clears any stale override in the same patch.
 */
function IconIdentityField(props: {
  obj: DiagramObject;
  onChange: ObjectChange;
  projectIcons?: IconDecl[];
  onManageIcons?: () => void;
}) {
  return (
    <Field label={s("Icon")}>
      <IconField
        value={props.obj.style?.icon ?? props.obj.icon}
        project={props.projectIcons ?? []}
        onChange={(icon) => props.onChange(props.obj.id, writeObjectIcon(props.obj, icon))}
        onManage={() => props.onManageIcons?.()}
      />
    </Field>
  );
}

/** Why a `Contained by` choice is unavailable, in the user's words. */
const BLOCK_REASON: Record<'self' | 'cycle' | 'depth', string> = {
  self: 'the object is the group',
  cycle: 'the grouping would be circular',
  depth: 'this would nest deeper than 8 levels',
};

/**
 * Containers and ordering for one object (FILE-FORMAT §3, §3.4). `Contained by`
 * is an ordinary form control: Tab reaches it, arrows change it, a change is
 * committed immediately and is one undo step. A boundary also lists its direct
 * members, and the four ordering commands live here as well as in the canvas
 * context menu — same controller calls, same behavior.
 */
function ContainerFields(props: { obj: DiagramObject; container: ContainerProps }) {
  const { obj, container } = props;
  const current = container.parent ?? '';
  return (
    <Section id="container" title={s('Membership')} open>
      <Field label={s('Contained by')}>
        <select
          data-testid="prop-contained-by"
          value={current}
          onChange={(e) => {
            const value = (e.target as HTMLSelectElement).value;
            container.onSetParent(obj.id, value === '' ? null : value);
          }}
        >
          <option value="">{s('None')}</option>
          {container.candidates.map((c) => (
            <option
              key={c.id}
              value={c.id}
              disabled={!c.eligible}
              title={c.eligible ? undefined : s('Cannot contain: {reason}', { reason: BLOCK_REASON[c.reason ?? 'cycle'] })}
            >
              {c.eligible ? c.name : s('{name} — {reason}', { name: c.name, reason: BLOCK_REASON[c.reason ?? 'cycle'] })}
            </option>
          ))}
        </select>
      </Field>
      {isBoundaryKind(obj.kind) && (
        <div class="prop-row-list" data-testid="prop-members">
          <span class="field-label">{s('Direct members')}</span>
          {container.members.length === 0 && (
            <p class="muted" data-testid="prop-members-empty">{s('No direct members')}</p>
          )}
          {container.members.map((member) => (
            <div class="prop-row" key={member.id} data-testid={`prop-member-${member.id}`}>
              <span class="prop-row-name">{member.name}</span>
              <button
                type="button"
                class="prop-row-del"
                data-testid={`prop-member-remove-${member.id}`}
                aria-label={s('Remove {name} from this container', { name: member.name })}
                onClick={() => container.onRemoveMember(member.id)}
              >
                {s('Remove')}
              </button>
            </div>
          ))}
        </div>
      )}
      <div class="prop-order" data-testid="prop-order">
        <span class="field-label">{s('Arrange')}</span>
        {([
          ['front', 'Bring to front'],
          ['forward', 'Bring forward'],
          ['backward', 'Send backward'],
          ['back', 'Send to back'],
        ] as const).map(([command, label]) => (
          <button
            key={command}
            type="button"
            class="prop-action"
            data-testid={`prop-order-${command}`}
            disabled={!container.canOrder(command)}
            onClick={() => container.onOrder(command)}
          >
            {s(label)}{' '}
          </button>
        ))}
      </div>
    </Section>
  );
}

/** Object fields grouped into the four sections. */
function ObjectFields(props: {
  obj: DiagramObject;
  nameFieldRef?: Ref<HTMLInputElement>;
  onChange: ObjectChange;
  onFit?: () => void;
  sections: Record<string, boolean>;
  onToggleSection?: (s: string) => void;
  projectIcons?: IconDecl[];
  onManageIcons?: () => void;
  hierarchy?: HierarchyProps;
  container?: ContainerProps;
}) {
  const { obj, onChange, sections, onToggleSection, hierarchy, container } = props;
  const open = (id: string): boolean => sections[id] !== false;
  return (
    <aside class="properties" data-testid="properties" aria-label={s("Properties")}>
      <Section id="identity" title={s("Identity")} open={open('identity')} onToggle={onToggleSection}>
        <Field label={s("Name")}>
          <input
            ref={props.nameFieldRef}
            data-testid="prop-name"
            value={obj.name ?? ''}
            onInput={(e) => onChange(obj.id, { name: (e.target as HTMLInputElement).value })}
          />
        </Field>
        <Field label={s("Kind")}>
          <input data-testid="prop-kind" value={obj.kind} disabled />
        </Field>
        <IconIdentityField
          obj={obj}
          onChange={onChange}
          projectIcons={props.projectIcons}
          onManageIcons={props.onManageIcons}
        />
      </Section>
      <Section id="style" title={s("Style")} open={open('style')} onToggle={onToggleSection}>
        <StyleControls obj={obj} onChange={onChange} />
      </Section>
      <Section id="metadata" title={s("Metadata")} open={open('metadata')} onToggle={onToggleSection}>
        <Field label={s("Description")}>
          <textarea
            data-testid="prop-description"
            rows={2}
            value={obj.description ?? ''}
            onInput={(e) => onChange(obj.id, { description: (e.target as HTMLTextAreaElement).value })}
          />
        </Field>
        <Field label={s("Technology")}>
          <input
            data-testid="prop-technology"
            value={obj.technology ?? ''}
            onInput={(e) => onChange(obj.id, { technology: (e.target as HTMLInputElement).value })}
          />
        </Field>
        <Field label={s("Tags (comma-separated)")}>
          <input
            data-testid="prop-tags"
            value={(obj.tags ?? []).join(', ')}
            onInput={(e) =>
              onChange(obj.id, {
                tags: (e.target as HTMLInputElement).value
                  .split(',')
                  .map((t) => t.trim())
                  .filter((t) => t.length > 0),
              })
            }
          />
        </Field>
        <PropertiesEditor obj={obj} onChange={onChange} />
      </Section>
      {hierarchy !== undefined && (
        <Section id="hierarchy" title={s("Decomposition")} open={open('hierarchy')} onToggle={onToggleSection}>
          <HierarchyFields
            target={hierarchy.target}
            onOpen={hierarchy.onOpen}
            onRemove={hierarchy.onRemove}
            onCreate={hierarchy.onCreate}
            hasSource={hierarchy.hasSource}
            language={hierarchy.language}
            onOpenSource={hierarchy.onOpenSource}
          />
        </Section>
      )}
      {container !== undefined && <ContainerFields obj={obj} container={container} />}
      <Section id="advanced" title={s("Advanced")} open={open('advanced')} onToggle={onToggleSection}>
        <Field label={s("Stacking order")}>
          <input
            type="number"
            step={1}
            data-testid="prop-z"
            placeholder={s("Auto")}
            value={obj.z === undefined ? '' : String(obj.z)}
            onInput={(e) => {
              const raw = (e.target as HTMLInputElement).value.trim();
              if (raw === '') {
                onChange(obj.id, { z: undefined });
                return;
              }
              const z = Number(raw);
              // Blank means Auto; anything but a safe integer is a transient
              // typo, never a value the caller should have to undo.
              if (Number.isSafeInteger(z)) onChange(obj.id, { z });
            }}
          />
        </Field>
        <p class="muted" data-testid="prop-id">
          {s("id:")}{' '}{obj.id}
        </p>
        <p class="muted" data-testid="prop-size">
          {s("size:")}{' '}{Math.round(obj.w)} {s("×")}{' '}{Math.round(obj.h)}
          {obj.size ? s(' (explicit)') : s(' (fit to name)')}
        </p>
        <button type="button" class="prop-action" data-testid="prop-fit" onClick={() => props.onFit?.()}>
          {s("Fit to name")}{' '}</button>
      </Section>
    </aside>
  );
}

function OverlapField({ link, onChange }: { link: DiagramLink; onChange: LinkChange }) {
  return (
    <label class="field field-checkbox">
      <input
        type="checkbox"
        data-testid="link-allow-overlap"
        checked={link.allowOverlap === true}
        onChange={(e) => onChange(link.id, { allowOverlap: (e.target as HTMLInputElement).checked })}
      />
      <span class="field-label">{s("Allow overlap")}</span>
    </label>
  );
}

/** CX-04: visual connector-style controls (markers, texture, route, weight). */
function ConnectorStyleControls(props: { link: DiagramLink; onChange: LinkChange }) {
  const { link, onChange } = props;
  return (
    <>
      <VisualPicker
        id="link-head"
        label={s('Head')}
        value={link.head ?? 'arrow'}
        options={MARKER_OPTIONS}
        onChange={(value) => onChange(link.id, { head: value })}
      />
      <VisualPicker
        id="link-tail"
        label={s('Tail')}
        value={link.tail ?? 'none'}
        options={MARKER_OPTIONS}
        onChange={(value) => onChange(link.id, { tail: value })}
      />
      <VisualPicker
        id="link-line"
        label={s('Line')}
        value={link.line ?? 'solid'}
        options={LINE_OPTIONS}
        onChange={(value) => onChange(link.id, { line: value })}
      />
      <VisualPicker
        id="link-route"
        label={s('Route')}
        value={link.route ?? 'orthogonal'}
        options={ROUTE_OPTIONS}
        onChange={(value) =>
          onChange(link.id, {
            route: value === 'orthogonal' ? undefined : (value as DiagramLink['route']),
          })
        }
      />
      <VisualPicker
        id="link-width-preset"
        label={s('Weight')}
        value={String(link.width ?? 1.5)}
        options={WIDTH_OPTIONS}
        onChange={(value) => onChange(link.id, { width: Number(value) })}
      />
      <Field label={s("Width")}>
        <input
          type="number"
          min={1}
          max={6}
          step={0.5}
          data-testid="link-width"
          value={link.width ?? 1.5}
          onInput={(e) => {
            const v = Number((e.target as HTMLInputElement).value);
            onChange(link.id, { width: Number.isFinite(v) ? v : undefined });
          }}
        />
      </Field>
      <Field label={s("Max sparks")}>
        <input
          type="number"
          min={SPARK_COUNT_BOUNDS.min}
          max={SPARK_COUNT_BOUNDS.max}
          step="1"
          data-testid="link-sparks"
          value={link.sparks ?? 1}
          onInput={(e) => {
            const v = Number((e.target as HTMLInputElement).value);
            if (!validSparkCount(v)) return;
            onChange(link.id, { sparks: v === 1 ? undefined : v });
          }}
        />
      </Field>
      <Field label={s("Spark speed")}>
        <input
          type="number"
          min={SPARK_SPEED_BOUNDS.min}
          max={SPARK_SPEED_BOUNDS.max}
          step={SPARK_SPEED_BOUNDS.step}
          data-testid="link-speed"
          value={link.speed ?? 1}
          onInput={(e) => {
            const v = Number((e.target as HTMLInputElement).value);
            if (!validSparkSpeed(v)) return;
            onChange(link.id, { speed: v === 1 ? undefined : v });
          }}
        />
      </Field>
    </>
  );
}

/** Link fields: semantics, arrow model (F-12, CX-04) and texture. */
const SIDE_LABELS: Record<AnchorSide, 'Top' | 'Right' | 'Bottom' | 'Left'> = {
  top: 'Top',
  right: 'Right',
  bottom: 'Bottom',
  left: 'Left',
};

/**
 * UX08-WP09: one endpoint anchor as a side picker plus a side-relative
 * percentage, so the user never has to think in normalized quarter units.
 */
function AnchorField(props: {
  link: DiagramLink;
  end: 'from' | 'to';
  onChangeAnchor?: AnchorChange;
}) {
  const label = props.end === 'from' ? s('Start') : s('End');
  const anchor = props.end === 'from' ? props.link.fromAnchor : props.link.toAnchor;
  const choice = anchor === undefined ? null : anchorToChoice(anchor);
  const set = (value: number | undefined): void => {
    props.onChangeAnchor?.(props.link.id, props.end, value);
  };
  return (
    <div class="prop-anchor" data-testid={`link-anchor-${props.end}`}>
      <span class="field-label">{label}</span>
      <select
        aria-label={s('{endpoint} side', { endpoint: label })}
        data-testid={`link-anchor-${props.end}-side`}
        value={choice?.side ?? 'auto'}
        onChange={(e) => {
          const side = (e.target as HTMLSelectElement).value;
          set(side === 'auto' ? undefined : choiceToAnchor(side as AnchorSide, choice?.percent ?? 50));
        }}
      >
        <option value="auto">{s('Auto')}</option>
        {ANCHOR_SIDES.map((side) => (
          <option key={side} value={side}>{s(SIDE_LABELS[side])}</option>
        ))}
      </select>
      <input
        type="number"
        min={0}
        max={100}
        step={1}
        aria-label={s('{endpoint} position percent', { endpoint: label })}
        placeholder={s('—')}
        data-testid={`link-anchor-${props.end}-percent`}
        disabled={choice === null}
        value={choice === null ? '' : choice.percent}
        onInput={(e) => {
          if (choice === null) return;
          const raw = Number((e.target as HTMLInputElement).value);
          if (!Number.isFinite(raw)) return;
          set(choiceToAnchor(choice.side, raw));
        }}
      />
    </div>
  );
}

/** UX08-WP09: endpoint anchors plus the two reset commands. */
function RouteFields(props: {
  link: DiagramLink;
  onChangeAnchor?: AnchorChange;
  onResetRoute?: (id: string) => void;
  onResetBends?: (id: string) => void;
}) {
  const bends = props.link.waypoints?.length ?? 0;
  const automatic = props.link.fromAnchor === undefined && props.link.toAnchor === undefined &&
    bends === 0;
  return (
    <div class="prop-route" data-testid="link-endpoints">
      <span class="field-label">{s('Endpoints')}</span>
      <AnchorField link={props.link} end="from" onChangeAnchor={props.onChangeAnchor} />
      <AnchorField link={props.link} end="to" onChangeAnchor={props.onChangeAnchor} />
      <div class="prop-actions">
        <button
          type="button"
          class="prop-action"
          data-testid="link-reset-route"
          disabled={automatic}
          onClick={() => props.onResetRoute?.(props.link.id)}
        >
          {s('Reset route')}
        </button>
        <button
          type="button"
          class="prop-action"
          data-testid="link-reset-bends"
          disabled={bends === 0}
          onClick={() => props.onResetBends?.(props.link.id)}
        >
          {s('Reset bends')}
        </button>
      </div>
    </div>
  );
}

function LinkFields(props: {
  link: DiagramLink;
  onChange: LinkChange;
  labelRef?: Ref<HTMLInputElement>;
  onChangeAnchor?: AnchorChange;
  onResetRoute?: (id: string) => void;
  onResetBends?: (id: string) => void;
}) {
  const { link, onChange } = props;
  const [more, setMore] = useState(false);
  const primary = more ? LINK_TYPES : PRIMARY_LINK_TYPES;
  return (
    <aside class="properties" data-testid="properties">
      <h2 class="panel-title">{s("Link")}</h2>
      <Field label={s("Type")}>
        <select
          data-testid="link-type"
          value={link.type ?? ''}
          onChange={(e) => onChange(link.id, { type: (e.target as HTMLSelectElement).value || undefined })}
        >
          <option value="">{s("(untyped)")}</option>
          {/* keep the current value selectable even when it hides behind "more" */}
          {link.type !== undefined && !primary.includes(link.type) && (
            <option value={link.type}>{link.type}</option>
          )}
          {primary.map((t) => (
            <option key={t} value={t} selected={t === link.type}>
              {t}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="prop-action"
          data-testid="link-more-types"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          {more ? s('Fewer types') : s('More types')}
        </button>
      </Field>
      <Field label={s("Label")}>
        <input
          data-testid="link-label"
          ref={props.labelRef}
          value={link.label ?? ''}
          onInput={(e) => onChange(link.id, { label: (e.target as HTMLInputElement).value })}
        />
      </Field>
      {/* UX08-WP09: routing geometry comes before appearance — the endpoints are
          what a reader follows, and they were previously out of sight below the
          whole connector-style block. */}
      <RouteFields
        link={link}
        onChangeAnchor={props.onChangeAnchor}
        onResetRoute={props.onResetRoute}
        onResetBends={props.onResetBends}
      />
      <ConnectorStyleControls link={link} onChange={onChange} />
      <OverlapField link={link} onChange={onChange} />
      <label class="field field-checkbox">
        <input
          type="checkbox"
          data-testid="link-bidir"
          checked={link.bidir === true}
          onChange={(e) => onChange(link.id, { bidir: (e.target as HTMLInputElement).checked })}
        />
        <span class="field-label">{s("Bidirectional")}</span>
      </label>
    </aside>
  );
}

function GeneralFields({ general, sections, onToggleSection }: {
  general: GeneralProps;
  sections: Record<string, boolean>;
  onToggleSection?: (section: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const requested = general.doc?.drawingStyle ?? '';
  const resolved = general.registry.resolve(requested);
  const available = general.registry.list();
  const preview = drawingStyleSpecs({
    tag: 'rect', attrs: { x: 3, y: 3, width: 116, height: 30, rx: 5, class: 'pc-shape' },
  }, 'general-preview', 'shape', resolved.definition);
  return (
    <aside class="properties" data-testid="properties" aria-label={s('Properties')}>
      <Section id="general" title={s('General')} open={sections.general !== false} onToggle={onToggleSection}>
        <Field label={s('Rendering')}>
          <select
            data-testid="general-rendering"
            aria-label={s('Rendering')}
            value={requested}
            disabled={general.doc === null}
            onChange={(event) => general.onChange((event.target as HTMLSelectElement).value || undefined)}
          >
            <option value="">{s('Automatic (Technical)')}</option>
            {available.map((style) => <option key={style.id} value={style.id}>{style.name}</option>)}
            {resolved.fallback && <option value={requested} disabled>{s('{id} — unavailable (Technical fallback)', { id: requested })}</option>}
          </select>
        </Field>
        <svg class="general-style-preview" data-testid="general-rendering-preview" data-drawing-style={resolved.definition.id} viewBox="0 0 122 36" role="img" aria-label={s('{name} preview', { name: resolved.definition.name })}>
          {preview.map((spec, index) => spec.tag === 'path'
            ? <path key={index} d={String(spec.attrs.d ?? '')} class={String(spec.attrs.class ?? 'pc-shape')} fill={spec.attrs.fill === 'none' ? 'none' : undefined} />
            : <rect key={index} x={3} y={3} width={116} height={30} rx={5} class="pc-shape" />)}
        </svg>
        <p class="muted general-style-description">{resolved.definition.description}</p>
        {resolved.fallback && (
          <p class="general-style-warning" role="alert" data-testid="general-style-warning">
            {s('Drawing style “{id}” is unavailable; using Technical without changing the document.', { id: requested })}
          </p>
        )}
        <button type="button" class="prop-action" data-testid="general-style-upload" onClick={() => fileRef.current?.click()}>
          {s('Upload style…')}
        </button>
        <input
          ref={fileRef}
          class="visually-hidden"
          data-testid="general-style-file"
          type="file"
          accept=".json,application/json"
          aria-label={s('Upload drawing style JSON')}
          onChange={(event) => {
            const input = event.target as HTMLInputElement;
            const file = input.files?.[0];
            if (file) void general.onUpload(file);
            input.value = '';
          }}
        />
        {general.uploadMessage && (
          <p
            class={`general-style-message ${general.uploadMessage.kind}`}
            data-testid="general-style-message"
            role={general.uploadMessage.kind === 'error' ? 'alert' : 'status'}
          >
            {general.uploadMessage.text}
          </p>
        )}
      </Section>
      <p class="muted panel-empty">{s('Select an object or link to edit its properties.')}</p>
    </aside>
  );
}

export function PropertiesPanel(props: PropertiesPanelProps) {
  const { obj, link, nameFieldRef, linkLabelRef, onChangeObject, onChangeLink, onFit } = props;
  const sections = props.sections ?? {};
  if (obj) {
    return (
      <ObjectFields
        obj={obj}
        nameFieldRef={nameFieldRef}
        onChange={onChangeObject}
        onFit={onFit}
        sections={sections}
        onToggleSection={props.onToggleSection}
        projectIcons={props.projectIcons}
        onManageIcons={props.onManageIcons}
        hierarchy={props.hierarchy}
        container={props.container}
      />
    );
  }
  if (link) {
    return (
      <LinkFields
        link={link}
        onChange={onChangeLink}
        labelRef={linkLabelRef}
        onChangeAnchor={props.onChangeAnchor}
        onResetRoute={props.onResetRoute}
        onResetBends={props.onResetBends}
      />
    );
  }
  if (props.general) {
    return <GeneralFields general={props.general} sections={sections} onToggleSection={props.onToggleSection} />;
  }
  return (
    <aside class="properties" data-testid="properties" aria-label={s("Properties")}>
      <p class="muted panel-empty">{s("Select an object or link to edit its properties.")}</p>
    </aside>
  );
}
