// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { hasPresentAnchor, initialView } from './viewRoute';

describe('initialView', () => {
  it('opens the Diagrams home on a plain load', () => {
    expect(initialView('')).toBe('diagrams');
    expect(initialView('#')).toBe('diagrams');
    expect(initialView('#anything-else')).toBe('diagrams');
  });

  it('honours a presentation link, which means "show me this flow"', () => {
    expect(initialView('#present')).toBe('editor');
    expect(initialView('#present=checkout')).toBe('editor');
  });
});

describe('hasPresentAnchor', () => {
  it('recognises only the presentation fragment', () => {
    expect(hasPresentAnchor('#present=main')).toBe(true);
    expect(hasPresentAnchor('#presents')).toBe(false);
    expect(hasPresentAnchor('')).toBe(false);
  });
});
