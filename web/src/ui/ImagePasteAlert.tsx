// SPDX-License-Identifier: GPL-3.0-only
// The visible half of a refused image paste (IR v16, §3.1).
//
// A refused paste writes nothing — that is the whole point — so the *only* trace
// it leaves is this sentence. It is therefore rendered as a status rather than a
// modal: the diagram, the selection and the caret all stay usable, and the notice
// goes away by itself when the next paste works or the reader dismisses it.

import type { ImagePasteHandle } from './useImagePaste';
import { s } from './strings';

export function ImagePasteAlert(props: { paste: ImagePasteHandle }): preact.JSX.Element | null {
  const { error, busy } = props.paste;
  if (error === null && !busy) return null;
  return (
    <div class="image-paste-note" data-testid="image-paste-note">
      {error === null ? (
        <p class="image-paste-reading" role="status">{s('reading the image…')}</p>
      ) : (
        <>
          <p class="image-paste-error" role="alert" data-testid="image-paste-error">{error}</p>
          <button
            type="button"
            class="image-paste-dismiss"
            data-testid="image-paste-dismiss"
            aria-label={s('dismiss')}
            onClick={props.paste.dismiss}
          >
            ×
          </button>
        </>
      )}
    </div>
  );
}
