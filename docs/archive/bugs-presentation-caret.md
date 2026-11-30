<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed: blinking text cursor in presentation view

Source: `bugs.md`, "Blinking text cursor in presentation view".
Regression: `e2e/bugs-presentation-caret.spec.ts`.

## Reported behavior

The supplied capture showed a blinking text caret immediately before **Step
explanation**, although presentation is read-only. The required outcome was no
visible editing caret on entry, after canvas clicks, or during navigation, while
preserving presentation keyboard controls and normal editing after exit.

## Reproduction and localization — failed before the fix (RED)

- Ran `npm run build` against the unfixed source, then exercised the built app in
  Chromium with native caret browsing enabled. The regression uses a temporary
  persistent browser profile with
  `settings.a11y.caretbrowsing.enabled = true`; an isolated browser context cannot
  reproduce that browser preference. A diagnostic visit to
  `chrome://settings/accessibility` confirmed that **Navigate pages with a text
  cursor** was enabled.
- At presentation entry, `document.activeElement` was `BODY`, not CodeMirror, an
  input, or a textarea. The previous CodeMirror selection still existed, but its
  element had no client rects because the code pane was hidden. It was not a
  visible editing caret.
- The native read-only selection was then placed at offset 0 of the **Step
  explanation** `H2`, matching the supplied capture. Focus remained on `BODY`; the
  selection was collapsed on the visible `H2`. The explanation's computed caret
  color was `rgb(26, 29, 33)`, so native caret browsing could paint there. This
  distinguishes the defect from a focused editable element.
- The new browser regression was run before the CSS change:
  `npx playwright test e2e/bugs-presentation-caret.spec.ts --project=chromium`
  → **1 failed**. The caret assertion expected `rgba(0, 0, 0, 0)` and received
  `rgb(26, 29, 33)`.

## Fix

`web/src/ui/app.css` sets `caret-color: transparent` only on
`.app-shell.presenting`. The inherited property suppresses a native caret wherever
caret browsing places it in the read-only presentation, including after later
pointer input. It does not clear selections, blur controls, disable keyboard
handlers, or change any editing element globally. Leaving presentation removes the
selector and restores the editor's normal caret styling.

## Verification — passed after the fix (GREEN)

- Fresh production build: `npm run build` → exit 0; the served CSS bundle was
  `web/dist/assets/index-DKJwl09Q.css`.
- Focused built-browser run:
  `npx playwright test e2e/bugs-presentation-caret.spec.ts e2e/p2-present.spec.ts e2e/bugs-step-explanation.spec.ts e2e/bugs-presentation-chrome.spec.ts e2e/presentation-dock-layout.spec.ts --project=chromium`
  → **13 passed**.
- The caret regression logged transparent caret colors for the presentation shell
  and visible native selection on entry, at the explanation heading, after a
  canvas click, after arrow navigation, and after transport keyboard navigation.
  No visible input, textarea, or contenteditable element retained focus.
- The same journey verified **P** pauses, canvas click advances, **ArrowLeft** and
  **ArrowRight** navigate, **Space** activates a focused Previous button rather
  than advancing, and **Escape** exits. After exit it focused CodeMirror, verified
  its caret color was no longer transparent, inserted a new valid `system`
  declaration, and reached a clean sync state.
- Full browser suite: `npm run e2e -- --workers=6` → **301 passed**. An earlier
  two-worker invocation exceeded the 300-second command window without reporting
  a test failure; the completed six-worker run is the recorded result.
- Unit and coverage gates: `npm test` → **169 files, 1851 tests passed**, with
  coverage thresholds green.
- Static gates: `npm run check` → exit 0 (both TypeScript configurations and
  ESLint). `go vet ./...`, `staticcheck ./...`, and
  `gocyclo -over 15 cmd internal web` each exited 0 with no findings.
- Go race/unit run: `go test -count=1 -race -cover ./...` → all packages passed.
- Documentation gate: `bash scripts/check-docs.sh` →
  `check-docs: OK — 9 docs, all links resolve, .pcd blocks valid`.

### Screenshots and vision review

The passing run wrote these captures under `test-results/screenshots/`:

- `presentation-caret-light-0.png` and `presentation-caret-light-600.png`
- `presentation-caret-dark-0.png` and `presentation-caret-dark-600.png`

Both blink phases within each theme have identical SHA-256 hashes. Review against
`docs/STYLE-GUIDE.md` with the Laws of UX skill found no visible caret in any of
the four frames, no focus or animation artifacts, and no change to control
alignment, spacing, typography, or diagram geometry. Text and controls remain
legible in both themes, the dark frame uses the matching theme surfaces, and no
external asset appears. The existing explanation-column layout is unchanged; its
separate popup redesign remains tracked in `bugs.md`.

Outcome: **pass**, no open caret defect. Browser validation targets Chromium, the
repository's configured Playwright browser.
