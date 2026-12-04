// SPDX-License-Identifier: GPL-3.0-only
// Icon field + picker + project-icon management (IR v9, FILE-FORMAT §3.1).
//
// Three pieces, one concern each:
//   * IconField    — the properties-panel control: the handle stays editable as
//                    text (fast path, and it is what the file stores) with a
//                    searchable picker next to it.
//   * IconPicker   — the listbox itself: built-ins by label/category/keyword
//                    plus the document's own icons with a live preview.
//   * IconManager  — add/import/rename/remove project icons. Rename and remove
//                    go through the pure ops in engine/model/iconOps.ts and are
//                    committed as ONE document change, so a rename that touches
//                    many objects is a single undo step.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { IconDecl, Doc } from '../engine/model/types';
import { builtinIcon, searchBuiltinIcons, type BuiltinIcon } from '../engine/model/icons';
import {
  addIcon, declarationProblem, handleProblem, iconHandleBase, iconInventory, removeIcon,
  renameIcon, replaceIcon, uniqueIconHandle,
} from '../engine/model/iconOps';
import { ICONS } from '../engine/render/icons';
import { resolveDeclaration, decodeFailure } from '../engine/render/resourceResolver';
import {
  declarationOf, ingestImage, type ImageIngestOutcome, type ImageInput, type ImagePayload,
} from '../workspace/imageIngest';
import { browserRasterDecoder } from './rasterDecoder';
import {
  imageInputFor, labelFromName, pasteMaterial, readClipboardImage, type ClipboardPayload,
} from './imagePaste';
import { s } from './strings';

const iconLabel = (decl: IconDecl): string => decl.label ?? decl.id;

/** What the file pickers offer: the three formats ingest actually accepts. */
const IMAGE_FILE_ACCEPT = '.svg,.png,.jpg,.jpeg,image/svg+xml,image/png,image/jpeg';

/** Inline thumbnail of a built-in glyph (paths from the drawn module). */
function BuiltinThumb(props: { name: string }) {
  return (
    <svg class="icon-thumb" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {(ICONS[props.name] ?? []).map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

/**
 * Thumbnail of a document resource: SVG text, legacy Base64 SVG, PNG with alpha or
 * JPEG all come from the same resolution the canvas uses, so the picker cannot
 * advertise an icon the canvas would refuse (or hide one it would draw). A
 * payload that resolves to nothing shows *why* instead of a picture — and so does
 * a payload the browser turns out not to be able to decode, which is the same
 * thing said one step later.
 */
function ProjectThumb(props: { decl: IconDecl }) {
  const res = useMemo(() => resolveDeclaration(props.decl), [props.decl]);
  // Keyed by identity rather than a boolean: repaired bytes are a different
  // identity, so the thumbnail retries instead of staying broken forever.
  const [failed, setFailed] = useState<string | null>(null);
  if (res.kind === 'broken') return <BrokenThumb message={res.message} />;
  if (failed === res.identity) return <BrokenThumb message={decodeFailure(res).message} />;
  return (
    <img
      class="icon-thumb"
      src={res.dataUri}
      alt=""
      onError={() => setFailed(res.identity)}
    />
  );
}

/** The thumbnail slot of an icon that has no picture, with the reason in words. */
function BrokenThumb(props: { message: string }) {
  return (
    <span class="icon-thumb icon-thumb-broken" title={props.message} role="img" aria-label={props.message}>
      !
    </span>
  );
}

export interface IconPickerProps {
  /** Current handle, if any. */
  value?: string;
  /** Document icons for this file. */
  project: IconDecl[];
  onPick(name: string | undefined): void;
  onManage(): void;
  onClose(): void;
  /** Popover side, chosen by the trigger so it stays inside the viewport. */
  placement?: 'below' | 'above';
}

/** Whether a handle resolves to a built-in or a project icon. */
export function isKnownIcon(value: string | undefined, project: IconDecl[]): boolean {
  return value !== undefined &&
    (builtinIcon(value) !== undefined || project.some((d) => d.id === value));
}

/** Move DOM focus between enabled option buttons inside a picker listbox. */
function moveOptionFocus(from: HTMLElement | null, step: number): void {
  const list = from?.closest('.icon-picker')?.querySelector('.icon-picker-list');
  const options = Array.from(list?.querySelectorAll<HTMLButtonElement>('.icon-option:not([disabled])') ?? []);
  if (options.length === 0) return;
  const index = from instanceof HTMLButtonElement ? options.indexOf(from) : -1;
  const next = index < 0
    ? (step > 0 ? options[0] : options[options.length - 1])
    : options[index + step];
  const fallback = step > 0 ? 0 : options.length - 1;
  (next ?? options[fallback]!).focus();
}

/** Arrow keys move focus between enabled options inside the same popover. */
function arrowMove(e: { key: string; preventDefault(): void; currentTarget: HTMLElement }): void {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    moveOptionFocus(e.currentTarget, e.key === 'ArrowDown' ? 1 : -1);
  }
}

interface IconOptionsProps {
  value?: string;
  project: IconDecl[];
  builtins: BuiltinIcon[];
  query: string;
  onPick(name: string | undefined): void;
}

/** The listbox choices: unresolved handle, none, project icons, then built-ins. */
function IconOptions(props: IconOptionsProps) {
  const unknown = props.value !== undefined && !isKnownIcon(props.value, props.project);
  const q = props.query.trim().toLowerCase();
  const project = props.project.filter(
    (d) => q === '' || d.id.includes(q) || iconLabel(d).toLowerCase().includes(q),
  );
  return (
    <ul class="icon-picker-list" role="listbox" aria-label={s('Icons')}>
      {unknown && (
        <li>
          <button
            type="button"
            class="icon-option icon-option-unresolved"
            data-testid={`icon-option-unresolved-${props.value}`}
            aria-selected="true"
            disabled
          >
            <span class="icon-thumb icon-thumb-none" aria-hidden="true">?</span>
            <span class="icon-option-label">{s('{name} (unknown)', { name: props.value ?? '' })}</span>
          </button>
        </li>
      )}
      <li>
        <button
          type="button"
          class="icon-option"
          data-testid="icon-option-none"
          aria-selected={props.value === undefined}
          onClick={() => props.onPick(undefined)}
          onKeyDown={arrowMove}
        >
          <span class="icon-thumb icon-thumb-none" aria-hidden="true">∅</span>
          <span class="icon-option-label">{s('no icon')}</span>
        </button>
      </li>
      {project.length > 0 && <li class="icon-group" role="presentation">{s('This file')}</li>}
      {project.map((decl) => (
        <li key={`p-${decl.id}`}>
          <button
            type="button"
            class="icon-option"
            data-testid={`icon-option-${decl.id}`}
            aria-selected={props.value === decl.id}
            onClick={() => props.onPick(decl.id)}
          >
            <ProjectThumb decl={decl} />
            <span class="icon-option-label">{iconLabel(decl)}</span>
            <span class="icon-option-meta">{decl.id}</span>
          </button>
        </li>
      ))}
      {props.builtins.length > 0 && <li class="icon-group" role="presentation">{s('Built-in')}</li>}
      {props.builtins.map((icon) => (
        <li key={icon.name}>
          <button
            type="button"
            class="icon-option"
            data-testid={`icon-option-${icon.name}`}
            aria-selected={props.value === icon.name}
            onClick={() => props.onPick(icon.name)}
          >
            <BuiltinThumb name={icon.name} />
            <span class="icon-option-label">{icon.label}</span>
            <span class="icon-option-meta">{icon.category}</span>
          </button>
        </li>
      ))}
      {props.builtins.length === 0 && project.length === 0 && (
        <li class="icon-empty">{s('no icons match “{query}”', { query: props.query })}</li>
      )}
    </ul>
  );
}

/** Searchable built-in + project icon listbox. */
export function IconPicker(props: IconPickerProps) {
  const [query, setQuery] = useState('');
  const boxRef = useRef<HTMLDivElement | null>(null);
  const builtins: BuiltinIcon[] = useMemo(() => searchBuiltinIcons(query), [query]);

  useEffect(() => {
    // Only outside *pointer* dismissal is global. Escape is handled on the
    // popover root so it never reaches the canvas's own Escape gesture, which
    // would drop the selection while the picker is closing.
    const onDown = (e: MouseEvent): void => {
      if (boxRef.current !== null && !boxRef.current.contains(e.target as Node)) props.onClose();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [props]);

  const pick = (name: string | undefined): void => {
    props.onPick(name);
    props.onClose();
  };

  return (
    <div
      class="icon-picker"
      data-testid="icon-picker"
      data-placement={props.placement ?? 'below'}
      role="dialog"
      aria-label={s('Choose an icon')}
      ref={boxRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          props.onClose();
        }
      }}
    >
      <input
        class="icon-picker-search"
        data-testid="icon-search"
        aria-label={s('Search icons')}
        placeholder={s('search icons…')}
        value={query}
        autoFocus
        onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
        onKeyDown={arrowMove}
      />
      <IconOptions
        value={props.value}
        project={props.project}
        builtins={builtins}
        query={query}
        onPick={pick}
      />
      <div class="icon-picker-actions">
        <button type="button" data-testid="icon-manage" onClick={props.onManage}>
          {s('Manage project icons…')}{' '}</button>
      </div>
    </div>
  );
}

/** Preview glyph of a stored handle (built-in, project, or unresolved/none). */
function IconPreview(props: { value?: string; project: IconDecl[] }) {
  const { value } = props;
  if (value !== undefined && builtinIcon(value) !== undefined) return <BuiltinThumb name={value} />;
  const decl = value === undefined ? undefined : props.project.find((d) => d.id === value);
  if (decl !== undefined) return <ProjectThumb decl={decl} />;
  return <span class="icon-thumb icon-thumb-none" aria-hidden="true">∅</span>;
}

/**
 * Properties-panel icon control: one select-like trigger with one accessible
 * name ("Icon") and one value. The handle is no longer a second, free-text
 * editor — every icon is chosen from the searchable picker. An unknown stored
 * handle stays visible as an unresolved choice, so loading a legacy file never
 * silently erases it.
 */
export function IconField(props: {
  value?: string;
  project: IconDecl[];
  onChange(name: string | undefined): void;
  onManage(): void;
}) {
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const label = props.value === undefined
    ? s('(none)')
    : isKnownIcon(props.value, props.project)
      ? props.value
      : s('{name} (unknown)', { name: props.value });
  const close = (): void => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const toggle = (): void => {
    if (open) {
      close();
      return;
    }
    // Flip above when the panel sits low in the viewport so the popover stays
    // on-screen; no measurement is needed when there is room below.
    const box = triggerRef.current?.getBoundingClientRect();
    setAbove(box !== undefined && window.innerHeight - box.bottom < 360 && box.top > 360);
    setOpen(true);
  };
  return (
    <div class="icon-field">
      <button
        type="button"
        ref={triggerRef}
        class="icon-picker-trigger icon-field-trigger"
        data-testid="prop-style-icon"
        role="combobox"
        aria-label={s('Icon')}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={label}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (!open) toggle();
          }
        }}
      >
        <IconPreview value={props.value} project={props.project} />
        <span class="icon-field-value">{label}</span>
      </button>
      {open && (
        <IconPicker
          value={props.value}
          project={props.project}
          placement={above ? 'above' : 'below'}
          onPick={props.onChange}
          onManage={() => {
            setOpen(false);
            props.onManage();
          }}
          onClose={close}
        />
      )}
    </div>
  );
}

export interface IconManagerProps {
  /** Live document (icons + the objects/styles that reference them). */
  doc: Doc;
  /** Commit one atomic, undoable document change. */
  onCommit(next: Doc, label: string): void;
  onClose(): void;
}

/** Add / import / rename / remove project icons, with usage checks. */
/** Handlers of the manager, kept out of the render so each stays readable. */
function useIconActions(props: IconManagerProps) {
  const [error, setError] = useState<string | null>(null);

  /** Declaration for a validated payload, in the stored shape for its media type. */
  const asDeclaration = (
    id: string,
    label: string | undefined,
    payload: ImagePayload,
    pos: IconDecl['pos'],
    comments?: string[],
  ): IconDecl => declarationOf(payload, {
    id,
    ...(label === undefined ? {} : { label }),
    pos,
    ...(comments === undefined ? {} : { comments }),
  });

  /** Ingest, name, and commit — the one path every add/replace surface shares. */
  const ingested = async (input: ImageInput): Promise<ImageIngestOutcome> => {
    const outcome = await ingestImage(input, browserRasterDecoder);
    if (!outcome.ok) setError(outcome.error);
    return outcome;
  };

  const add = async (input: ImageInput, labelled: string): Promise<boolean> => {
    const outcome = await ingested(input);
    if (!outcome.ok) return false;
    const label = labelled.trim() === '' ? undefined : labelled.trim();
    // A handle is required before the payload can be stored: derive one from the
    // label (or the file name), then avoid built-ins and existing declarations.
    const handle = uniqueIconHandle(props.doc, iconHandleBase(label ?? 'icon'));
    const decl = asDeclaration(handle, label, outcome.payload, { line: 0, col: 0 });
    const payload = declarationProblem(decl);
    if (payload !== null) {
      setError(payload);
      return false;
    }
    props.onCommit(addIcon(props.doc, decl), `icon add: ${handle}`);
    setError(null);
    return true;
  };

  /** The same add, with the image the clipboard already holds. */
  const addFromClipboard = async (labelled = ''): Promise<boolean> => {
    const read = await readClipboardImage();
    if (!read.ok) {
      setError(read.error);
      return false;
    }
    const name = labelled !== '' ? labelled : read.name ?? '';
    return add(read.input, name);
  };

  const rename = (from: string, to: string): boolean => {
    const problem = handleProblem(props.doc, to, from);
    if (problem !== null) {
      setError(problem);
      return false;
    }
    const { doc } = renameIcon(props.doc, from, to);
    props.onCommit(doc, `icon rename: ${from} → ${to}`);
    setError(null);
    return true;
  };

  const remove = (id: string, refs: number): void => {
    const first = removeIcon(props.doc, id);
    // Never a silent broken reference: ask, then clear the references too.
    const asked = first.ok ||
      window.confirm(s('Icon “{name}” is used {count} time(s). Remove it and clear those references?', { name: id, count: String(refs) }));
    if (!asked) return;
    const done = removeIcon(props.doc, id, true);
    if (!done.ok) return;
    props.onCommit(done.doc, `icon remove: ${id}`);
    setError(null);
  };

  /** Replace the payload of an existing handle, whatever media type it becomes. */
  const replace = async (id: string, input: ImageInput): Promise<void> => {
    const current = props.doc.icons.find((d) => d.id === id);
    if (current === undefined) return;
    const outcome = await ingested(input);
    if (!outcome.ok) return;
    const decl = asDeclaration(
      current.id, current.label, outcome.payload, current.pos, current.comments,
    );
    props.onCommit(replaceIcon(props.doc, decl), `icon replace: ${id}`);
    setError(null);
  };

  return { error, setError, add, addFromClipboard, rename, remove, replace };
}

/** Read a chosen file's bytes: the format is decided by them, not by the name. */
async function fileInput(file: File): Promise<ImageInput | null> {
  try {
    return { kind: 'bytes', bytes: new Uint8Array(await file.arrayBuffer()) };
  } catch {
    return null;
  }
}

/** One declaration row: preview, handle, usage count and its actions. */
function IconRow(props: {
  decl: IconDecl;
  refs: number;
  renaming: { from: string; to: string } | null;
  onRenaming(next: { from: string; to: string } | null): void;
  onRename(from: string, to: string): void;
  onReplace(id: string, input: ImageInput): void;
  onRemove(id: string, refs: number): void;
  onError(): void;
}) {
  const { decl, refs } = props;
  const renaming = props.renaming !== null && props.renaming.from === decl.id ? props.renaming : null;
  return (
    <li class="icon-manager-row">
      <ProjectThumb decl={decl} />
      <span class="icon-manager-name">
        {renaming !== null ? (
          <input
            data-testid={`icon-rename-${decl.id}`}
            value={renaming.to}
            autoFocus
            onInput={(e) => props.onRenaming({ from: decl.id, to: (e.target as HTMLInputElement).value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') props.onRename(decl.id, renaming.to.trim());
              if (e.key === 'Escape') props.onRenaming(null);
            }}
          />
        ) : (
          <>
            <strong>{iconLabel(decl)}</strong>
            {/* the handle is only interesting when it differs from the label */}
            {iconLabel(decl) !== decl.id && <span class="muted">{decl.id}</span>}
          </>
        )}
      </span>
      <span class="icon-manager-refs muted">
        {refs === 0 ? s('unused') : s('used {count}×', { count: String(refs) })}
      </span>
      <span class="icon-manager-actions">
        <button
          type="button"
          data-testid={`icon-rename-start-${decl.id}`}
          onClick={() => props.onRenaming({ from: decl.id, to: decl.id })}
        >
          {s('rename')}{' '}
        </button>
        <label class="icon-file">
          {s('replace')}
          <input
            type="file"
            accept={IMAGE_FILE_ACCEPT}
            data-testid={`icon-replace-${decl.id}`}
            onChange={(e) => {
              const file = (e.target as HTMLInputElement).files?.[0];
              if (file === undefined) return;
              void fileInput(file).then((input) => {
                if (input === null) props.onError();
                else props.onReplace(decl.id, input);
              });
            }}
          />
        </label>
        <button type="button" data-testid={`icon-remove-${decl.id}`} onClick={() => props.onRemove(decl.id, refs)}>
          {s('remove')}{' '}
        </button>
      </span>
    </li>
  );
}

/**
 * Add form: a name, and the image itself — pasted as markup, pasted as a
 * clipboard image, or picked from a file. All three end in the same ingest, so
 * they accept the same formats and refuse the same ones with the same sentence.
 */
function IconAddForm(props: {
  onAdd(input: ImageInput, label: string): Promise<boolean>;
  onAddClipboard(label: string): Promise<boolean>;
  onError(): void;
}) {
  const [label, setLabel] = useState('');
  const [draft, setDraft] = useState('');
  const reset = (): void => {
    setDraft('');
    setLabel('');
  };
  const submit = (input: ImageInput, name = label): void => {
    void props.onAdd(input, name).then((ok) => {
      if (ok) reset();
    });
  };
  return (
    <div class="icon-manager-add">
      <label class="field">
        <span class="field-label">{s('Name')}</span>
        <input
          data-testid="icon-add-label"
          placeholder={s('Company logo')}
          value={label}
          onInput={(e) => setLabel((e.target as HTMLInputElement).value)}
        />
      </label>
      <label class="field">
        <span class="field-label">{s('SVG markup, data: URI or Base64')}</span>
        <textarea
          data-testid="icon-add-data"
          rows={3}
          placeholder={s('paste an SVG icon…')}
          value={draft}
          onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)}
          onPaste={(e) => {
            // An image on the clipboard is an image, not text: take the bytes
            // instead of letting the browser paste a placeholder string.
            const material = pasteMaterial(e.clipboardData as unknown as ClipboardPayload);
            if (material === null || material.kind !== 'image') return;
            e.preventDefault();
            const item = (e.clipboardData as DataTransfer | null)?.items[material.index] ?? null;
            void imageInputFor(item).then((read) => {
              if (read === null) props.onError();
              else submit(read.input, label !== '' ? label : read.name ?? '');
            });
          }}
        />
      </label>
      <div class="icon-manager-add-actions">
        <label class="icon-file icon-import">
          {s('import image…')}
          <input
            type="file"
            accept={IMAGE_FILE_ACCEPT}
            data-testid="icon-import-file"
            onChange={(e) => {
              const file = (e.target as HTMLInputElement).files?.[0];
              if (file === undefined) return;
              void fileInput(file).then((input) => {
                if (input === null) props.onError();
                else submit(input, label !== '' ? label : labelFromName(file.name) ?? '');
              });
            }}
          />
        </label>
        <button
          type="button"
          data-testid="icon-paste-clipboard"
          onClick={() => {
            void props.onAddClipboard(label);
          }}
        >
          {s('paste image')}{' '}
        </button>
        <button
          type="button"
          data-testid="icon-add"
          disabled={draft.trim() === ''}
          onClick={() => {
            submit({ kind: 'text', text: draft });
          }}
        >
          {s('Add icon')}{' '}
        </button>
      </div>
    </div>
  );
}

/** Add / import / rename / remove project icons, with usage checks. */
export function IconManagerDialog(props: IconManagerProps) {
  const actions = useIconActions(props);
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const inventory = iconInventory(props.doc);
  return (
    <div class="dialog-overlay" data-testid="icon-manager-overlay">
      <div class="dialog icon-manager" role="dialog" aria-label={s('Project icons')}>
        <h2>{s('Project icons')}</h2>
        <p class="muted">
          {s('Icons declared in this file travel with it — no network, no external files. Built-in icons are always available.')}
        </p>
        <ul class="icon-manager-list" data-testid="icon-manager-list">
          {inventory.length === 0 && <li class="deps-empty">{s('no project icons yet')}</li>}
          {inventory.map(({ decl, refs }) => (
            <IconRow
              key={decl.id}
              decl={decl}
              refs={refs}
              renaming={renaming}
              onRenaming={setRenaming}
              onRename={(from, to) => {
                if (actions.rename(from, to)) setRenaming(null);
              }}
              onReplace={actions.replace}
              onRemove={actions.remove}
              onError={() => actions.setError(s('that file could not be read'))}
            />
          ))}
        </ul>
        <IconAddForm
          onAdd={(input, label) => actions.add(input, label)}
          onAddClipboard={(label) => actions.addFromClipboard(label)}
          onError={() => actions.setError(s('that file could not be read'))}
        />
        {actions.error !== null && (
          <p class="icon-manager-error" role="alert" data-testid="icon-manager-error">{actions.error}</p>
        )}
        <div class="dialog-actions">
          <button type="button" data-testid="icon-manager-close" onClick={props.onClose}>
            {s('close')}{' '}
          </button>
        </div>
      </div>
    </div>
  );
}
