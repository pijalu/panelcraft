// SPDX-License-Identifier: GPL-3.0-only
// Stable paint/hit-test order. The projection and the ordering commands
// live in `engine/model/stackingOps` (pure, no DOM); this module keeps the
// renderer's historical import path so paint order, hit-testing, the mini-map and
// the CLI keep asking one implementation.
export { stackObjects } from '../model/stackingOps';
