<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed: step explanation was a titled column instead of a popup

**Completed:** 2026-11-30

**Source:** `bugs.md`, “Step explanation creates a titled white column instead of a popup”.

**Regressions:** `web/src/ui/StepExplanation.test.tsx` and
`e2e/bugs-step-explanation.spec.ts`.

## Reported behavior and cause

The supplied presentation capture showed a redundant **Step explanation** heading
and separator above the authored **Why** and **How** Markdown. A blank white area
continued below the card, so the explanation looked like a side column rather than
a floating surface.

The heading was explicit in `StepExplanationAside`. The presentation shell also
added `has-step-explanation`, whose CSS reserved canvas width (or height at the
narrow breakpoint), and `PresentLayer` included explanation visibility in its
camera-refit signature. The column was therefore structural, not just a card
styling defect.

## Reproduction and regression-first record (RED)

- `npx vitest run web/src/ui/StepExplanation.test.tsx` against the unfixed
  presentation code → **3 failed**. The new tests could not find the named popup,
  its accessible close control, or the reopen/per-step behavior.
- The supplied capture and the source established the visible `H2`, separator,
  reserved margins and explanation-driven refit before editing.
- Visual review of the first popup implementation found another defect: long
  prose could still grow into a near-page-height surface. The new compactness
  assertion was run before that correction:
  `npx playwright test e2e/bugs-step-explanation.spec.ts --grep light` →
  **1 failed**, expecting at most 481 px but measuring **749 px**. The plan was
  extended with bounded wide/narrow heights and a fixed close control before
  closing the item.

## Fix

- `StepExplanationPopup` keeps `aria-label="Step explanation"` on a complementary
  region but emits no visible title or title separator. Authored Markdown is the
  content. A 32 px close button has the accessible name **Close step explanation**.
- `StepExplanationControl` owns dismissal by progress-step index. Moving to a new
  step therefore shows that step's explanation, while dismissal remains scoped
  to the step that was closed. There is no dialog role, modal backdrop, focus trap
  or focus call when a card opens.
- Closing moves focus to the dock toggle with `preventScroll`. The fixed-width
  toggle changes between **Hide step explanation** and **Show step explanation**
  without changing the dock's height; this avoids a dismissal-driven canvas
  resize. Keyboard reopen and transport focus are covered in the browser.
- The obsolete shell class, all step-explanation canvas margins and the
  explanation-only camera-refit dependency were removed. Flow-notes reservation
  and its independent refit behavior remain unchanged.
- The card uses `fit-content` width up to 360 px and the existing menu surface,
  border and elevation tokens. Its body scrolls independently, with a 480 px wide
  / 320 px narrow height cap further constrained by the measured transport inset.
  The close control stays fixed while the body scrolls. Existing flow-notes
  positioning is retained in both layouts.
- The native-caret regression now places its selection on the first authored
  Markdown heading (`H4`) rather than the removed redundant `H2`.

## Verification (GREEN)

- Focused component run:
  `npx vitest run web/src/ui/StepExplanation.test.tsx web/src/ui/FlowNotesPanel.test.tsx web/src/ui/FramingPopover.test.tsx web/src/ui/PresentDock.test.tsx web/src/ui/PresentDock.layout.test.tsx`
  → **5 files, 20 tests passed**.
- Full unit and coverage gate: `npm test` → **170 files, 1854 tests passed**;
  coverage thresholds passed. The repeated Node `localStorage` experimental
  warnings did not fail the run.
- Static web gate: `npm run check` → exit 0 for both TypeScript configurations
  and ESLint, including complexity and function-size limits.
- Fresh production build: `npm run build` → exit 0. The final focused browser
  runs used `web/dist/assets/index-BKMSD9zS.css` and
  `web/dist/assets/index-BglvfE7w.js` from that build.
- Focused built-browser regression:
  `npx playwright test e2e/bugs-step-explanation.spec.ts` → **2 passed**
  (light and dark). Axe WCAG 2 A/AA and 2.1 AA reported no violations in either
  theme.
- Related presentation run against a fresh build:
  `npx playwright test e2e/bugs-step-explanation.spec.ts e2e/presentation-dock-layout.spec.ts e2e/flow-notes-panel.spec.ts e2e/ux08-flow-presentation.spec.ts e2e/bugs-presentation-caret.spec.ts`
  → **15 passed**.
- Full built-browser suite: `npx playwright test --workers=6` → **301 passed**.
- `go vet ./...`, `staticcheck ./...` and
  `gocyclo -over 15 cmd internal web` each exited 0 with no findings.
  `go test -count=1 -race -cover ./...` passed for every package.
- `bash scripts/check-selfcontained.sh web/dist` → **OK**, no external-origin
  resource loads.
- `bash scripts/check-docs.sh` → **OK** for 9 documentation files, all links and
  PDL fences. `git diff --check` exited 0.

The browser regression compares the canvas rectangle, dock rectangle, world
transform and canvas margins before and after pointer/keyboard close and reopen.
The values remain exactly equal and a canvas event listener records **zero
`pc-camera` events** during those operations. It also verifies per-step reset,
focus return and transport focus, short and long Markdown, internal scrolling,
a stationary close button, viewport containment, transport clearance and clean
removal on presentation exit.

## Screenshot and Laws of UX review

The passing Chromium runs wrote and the review inspected these captures under
`test-results/screenshots/`:

- `step-explanation-popup-{light,dark}.png` — short card, 1440×900;
- `step-explanation-closed-{light,dark}.png` — reopen control and visible focus
  ring, 1440×900;
- `step-explanation-long-{light,dark}.png` — bounded scrolling card, 1440×900;
- `step-explanation-long-narrow-{light,dark}.png` — scrolled long card and clear
  transport, 360×740.

Compared with the supplied capture, the redundant heading/separator and blank
reserved column are gone. The card is a single purposeful common region; its
authored headings provide the visible hierarchy (Occam's Razor and Law of Common
Region). Close and reopen are reachable native buttons with persistent names and
visible keyboard focus.

Against `docs/STYLE-GUIDE.md`: card/control alignment and spacing remain on the
4 px grid; text and icons are legible in both themes, supported by the clean axe
runs; the focus ring is visible; reduced-motion captures have no transitional
artifacts; light/dark geometry matches; the canvas remains visible below the
bounded card; the transport is unobscured; and no external assets appear. The
749 px long-card defect found during the first review was fixed and retested,
not waived.

**Outcome:** pass; no open step-explanation popup defect. Browser evidence is
Chromium, the repository's configured Playwright browser.
