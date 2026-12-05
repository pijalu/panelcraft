// SPDX-License-Identifier: GPL-3.0-only
// The template chooser behind "New diagram".
//
// A new drawing used to mean a blank file and a second trip to the template
// gallery inside it. Choosing the starting point is part of creating the file, so
// the gallery comes first and the file is written with the chosen text already in
// it: one decision, one file, no empty intermediate state.
import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { s } from '../strings';
import { BLANK_TEXT, TEMPLATES, type Template } from '../EmptyState';

export interface NewDiagramDialogProps {
  /** Create the file from this text and open it. */
  onCreate(text: string): void;
  onCancel(): void;
}

export function NewDiagramDialog(props: NewDiagramDialogProps): ComponentChildren {
  const firstRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    firstRef.current?.focus();
  }, []);
  const blank: Template = {
    id: 'blank',
    title: s('Blank diagram'),
    hint: s('An empty canvas you fill yourself'),
    text: BLANK_TEXT,
  };
  return (
    <div
      class="dialog-overlay"
      data-testid="new-diagram-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={s('New diagram')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') props.onCancel();
      }}
    >
      <div class="dialog new-diagram-dialog">
        <h2 class="dialog-title">{s('Start from a template')}</h2>
        <p class="dialog-text">{s('Pick a starting point. The file is created with it.')}</p>
        <ul class="new-diagram-list">
          {[blank, ...TEMPLATES].map((template, index) => (
            <li key={template.id}>
              <button
                type="button"
                class="empty-card"
                data-testid={`new-template-${template.id}`}
                ref={index === 0 ? firstRef : undefined}
                onClick={() => props.onCreate(template.text)}
              >
                <strong>{template.title}</strong>
                <span class="muted">{template.hint}</span>
              </button>
            </li>
          ))}
        </ul>
        <div class="dialog-actions">
          <button type="button" data-testid="new-diagram-cancel" onClick={props.onCancel}>
            {s('Cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
