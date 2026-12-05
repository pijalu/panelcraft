// SPDX-License-Identifier: GPL-3.0-only
// The drawing preference is editor-only state: a stored value is untrusted (it may
// come from an older build or a hand-edited settings blob), so anything that is not
// the draw mode falls back to the historic drop-at-a-click behaviour.
import { describe, expect, it } from 'vitest';
import { normalisePlacement, placementLabel, PLACEMENT_MODES } from './placementMode';

describe('placement mode', () => {
  it('reads a draw preference from storage', () => {
    expect(normalisePlacement('draw')).toBe('draw');
  });

  it('falls back to dropping for anything unrecognised', () => {
    for (const stored of ['drop', '', 'DRAW', 'rectangle', 0, 1, null, undefined, {}, []]) {
      expect(normalisePlacement(stored)).toBe('drop');
    }
  });

  it('offers both modes with a label that says what the press will do', () => {
    expect(PLACEMENT_MODES).toEqual(['drop', 'draw']);
    expect(placementLabel('drop')).toBe('Place shapes: drop at a click');
    expect(placementLabel('draw')).toBe('Place shapes: draw the rectangle');
  });
});
