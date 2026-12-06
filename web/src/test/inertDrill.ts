// SPDX-License-Identifier: GPL-3.0-only
// A drill handle that owns nothing, for presentation scenarios that are about the
// transport, the narration or the framing rather than the hierarchy. The
// presentation shell requires one because the hierarchy is part of it; the
// scenarios that do exercise drilling build a real layer from a parsed document.
import { vi } from 'vitest';
import type { DrilldownHandle } from '../ui/useDrilldown';
import { emptyTrail } from '../ui/drillTrail';

export const inertDrill: DrilldownHandle = {
  trail: emptyTrail,
  crumbs: [],
  parent: undefined,
  issues: [],
  notice: null,
  dismissNotice: vi.fn(),
  primary: null,
  targetOf: () => null,
  clear: vi.fn(),
  create: vi.fn(),
  drill: vi.fn(),
  openByPath: vi.fn(),
  goTo: vi.fn(),
  setSource: vi.fn(),
};
