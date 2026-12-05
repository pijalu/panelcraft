// SPDX-License-Identifier: GPL-3.0-only
// F-10 shell layout model: defaults, toggles, width clamps, storage
// normalisation and the CSS bridge. Pure functions — no DOM.

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HEIGHTS, DEFAULT_WIDTHS, NARROW_VIEWPORT, PANELS, RAIL_WIDTH, WIDTH_LIMITS,
  chromeWidth, clampWidth, defaultLayout, drawerPanel, layoutStyle, normaliseLayout, openPanel, setWidth,
  togglePanel, toggleSection, type UiLayout,
} from './uiLayout';

describe('defaultLayout (F-10)', () => {
  it('opens editable Code beside the canvas and keeps secondary panels as rails', () => {
    const l = defaultLayout(1600);
    expect(Object.values(l.panels)).toEqual(['collapsed', 'collapsed', 'open', 'collapsed']);
    expect(l.widths).toEqual(DEFAULT_WIDTHS);
  });

  it('uses the visible-Code default at every viewport before responsive recovery', () => {
    expect(defaultLayout(NARROW_VIEWPORT - 1).panels.code).toBe('open');
    expect(defaultLayout(NARROW_VIEWPORT).panels.code).toBe('open');
  });
});

describe('togglePanel', () => {
  it('flips only the target panel', () => {
    const start = openPanel(openPanel(defaultLayout(1600), 'flows'), 'palette');
    const l = togglePanel(start, 'flows');
    expect(l.panels.flows).toBe('collapsed');
    expect(l.panels.palette).toBe('open');
    expect(l.panels.code).toBe('open');
    expect(l.panels.props).toBe('collapsed');
  });

  it('is its own inverse', () => {
    const once = togglePanel(openPanel(defaultLayout(1600), 'props'), 'props');
    expect(togglePanel(once, 'props').panels.props).toBe('open');
  });
});

describe('setWidth / clampWidth', () => {
  it('clamps to the panel limits', () => {
    expect(clampWidth('flows', 10)).toBe(200);
    expect(clampWidth('flows', 9999)).toBe(420);
    expect(clampWidth('code', 500)).toBe(500);
  });

  it('falls back to the default for a non-finite width', () => {
    expect(clampWidth('code', Number.NaN)).toBe(DEFAULT_WIDTHS.code);
  });

  it('writes the clamped width and leaves others alone', () => {
    const l = setWidth(defaultLayout(1600), 'props', 1000);
    expect(l.widths.props).toBe(420);
    expect(l.widths.flows).toBe(DEFAULT_WIDTHS.flows);
  });
});

describe('toggleSection (F-11 state)', () => {
  it('flips a section and defaults unknown ones to open', () => {
    const l = defaultLayout(1600);
    expect(l.sections.advanced).toBe(false);
    expect(toggleSection(l, 'identity').sections.identity).toBe(false);
    expect(toggleSection(l, 'brand-new').sections['brand-new']).toBe(false);
  });
});

describe('chromeWidth', () => {
  it('sums open widths plus rails for collapsed panels', () => {
    const open = PANELS.reduce((layout, panel) => openPanel(layout, panel), defaultLayout(1600));
    const total = DEFAULT_WIDTHS.flows + DEFAULT_WIDTHS.palette + DEFAULT_WIDTHS.code + DEFAULT_WIDTHS.props;
    expect(chromeWidth(open)).toBe(total);
    const collapsed = togglePanel(open, 'props');
    expect(chromeWidth(collapsed)).toBe(total - DEFAULT_WIDTHS.props + RAIL_WIDTH);
  });
});

describe('normaliseLayout', () => {
  it('returns defaults for junk', () => {
    expect(normaliseLayout(null, 1600)).toEqual(defaultLayout(1600));
    expect(normaliseLayout('nope', 1600)).toEqual(defaultLayout(1600));
    expect(normaliseLayout({}, 1600)).toEqual(defaultLayout(1600));
    expect(normaliseLayout({}, 1600).panels.code).toBe('open');
  });

  it('preserves explicit single-pane choices instead of applying the new default', () => {
    for (const mode of ['collapsed', 'closed'] as const) {
      expect(normaliseLayout({ panels: { code: mode } }, 1600).panels.code).toBe(mode);
    }
  });

  it('keeps valid values, drops invalid ones and clamps widths', () => {
    const l = normaliseLayout(
      {
        panels: { flows: 'open', palette: 'sideways', code: 'open' },
        widths: { flows: 5, code: 480, props: 'wide' },
        sections: { identity: false, metadata: 'yes' },
      },
      1600,
    );
    expect(l.panels.flows).toBe('open');
    expect(l.panels.palette).toBe('collapsed'); // invalid mode → default
    expect(l.widths.flows).toBe(200); // clamped
    expect(l.widths.code).toBe(480);
    expect(l.widths.props).toBe(DEFAULT_WIDTHS.props);
    expect(l.sections.identity).toBe(false);
    expect(l.sections.metadata).toBe(true); // non-boolean dropped
  });

  it('survives a round-trip through JSON', () => {
    const l: UiLayout = togglePanel(setWidth(defaultLayout(1600), 'flows', 300), 'code');
    expect(normaliseLayout(JSON.parse(JSON.stringify(l)), 1600)).toEqual(l);
  });
});

describe('drawerPanel (UX08-WP02)', () => {
  // Code is open by default; these cases are about which of several open
  // panels wins, so start from the default with Code collapsed again.
  const noCode = togglePanel(defaultLayout(1600), 'code');

  it('picks the first expanded side-docked panel', () => {
    expect(drawerPanel(defaultLayout(1600))).toBe('code');
    const palette = openPanel(noCode, 'palette');
    expect(drawerPanel(palette)).toBe('palette');
    const onlyProps = openPanel(togglePanel(palette, 'palette'), 'props');
    expect(drawerPanel(onlyProps)).toBe('props');
  });

  it('ignores collapsed, closed, floating and bottom panels', () => {
    const collapsed = togglePanel(openPanel(noCode, 'palette'), 'palette');
    expect(collapsed.panels.palette).toBe('collapsed');
    expect(drawerPanel(collapsed)).toBeNull();
    expect(drawerPanel({ ...collapsed, docks: { ...collapsed.docks, palette: 'bottom' } })).toBeNull();
    expect(drawerPanel({ ...collapsed, docks: { ...collapsed.docks, palette: 'float' } })).toBeNull();
  });
});

describe('layoutStyle', () => {
  it('maps widths to the shell CSS variables', () => {
    const style = layoutStyle(setWidth(defaultLayout(1600), 'code', 400));
    expect(style['--pc-code-w']).toBe('400px');
    // The Files column is gone from the drawing, so it has no width variable.
    expect(style['--pc-sidebar-w']).toBeUndefined();
  });
});

describe('panel tables', () => {
  it('covers exactly the panels the shell has', () => {
    const l = defaultLayout(1600);
    const sorted = [...PANELS].sort();
    // A table that misses a panel silently drops it from a dock, from the
    // shortcut list or from the CSS bridge, so the tables must agree.
    for (const table of [l.panels, l.docks, l.order, l.widths, l.heights, WIDTH_LIMITS]) {
      expect(Object.keys(table).sort()).toEqual(sorted);
    }
    expect(Object.keys(DEFAULT_HEIGHTS).sort()).toEqual(sorted);
    expect(Object.keys(DEFAULT_WIDTHS).sort()).toEqual(sorted);
  });

  it('no longer knows a Files panel', () => {
    expect(PANELS).not.toContain('sidebar');
  });
});

describe('normaliseLayout after the Files panel was removed', () => {
  it('ignores a sidebar entry written by an older build', () => {
    const stored = {
      version: 2,
      panels: { sidebar: 'open', palette: 'open', code: 'open' },
      docks: { sidebar: 'left' },
      order: { sidebar: 9 },
      widths: { sidebar: 300 },
      heights: { sidebar: 320 },
      floating: { sidebar: { x: 10, y: 10, width: 300, height: 320 } },
    };
    const l = normaliseLayout(stored, 1600);
    // The stored layout still opens, and the panel that no longer exists leaves
    // no trace: no width variable, no dock, no floating box.
    expect(l.panels.palette).toBe('open');
    expect(layoutStyle(l)['--pc-sidebar-w']).toBeUndefined();
    expect(Object.keys(l.floating)).toEqual([]);
    expect(Object.keys(l.docks).sort()).toEqual([...PANELS].sort());
    expect(Object.keys(l.widths).sort()).toEqual([...PANELS].sort());
  });
});
