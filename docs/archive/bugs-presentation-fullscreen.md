<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: presentation had no fullscreen mode

Source: `bugs.md`, item "Presentation has no fullscreen mode". Branch
`fix/presentation-fullscreen-and-drilldown`.

A presentation ran inside the normal window chrome. The play bar's **Present**
button (`pb-present`) entered the chrome-free shell, but nothing ever called
`requestFullscreen`, so the drawing could never have the whole screen — on a
laptop the browser's own bars and the task bar stayed in the room while the
reader was being shown an architecture.

## Expected behaviour, written so a test can check it

- Presenting offers a control that asks the browser for the screen.
- The transport stays reachable while fullscreen: the buttons are part of what
  the reader is presenting, not chrome the editor owns.
- Leaving fullscreen happens cleanly on the control, and on Escape (Escape is
  also the presentation's own exit key, so both happen).
- A refused or unsupported request leaves the presentation fully usable and says
  so, in the dock, dismissibly.

## Fix

The fullscreen capability is treated as optional, in three small pieces:

- `web/src/ui/presentFullscreen.ts` — pure helpers: `canRequestFullscreen`,
  `isFullscreen`, `requestFullscreenOn`, `leaveFullscreen` (never throws), and a
  `FullscreenOutcome` of `granted | refused | unsupported`.
- `web/src/ui/usePresentFullscreen.ts` — a hook that owns the request, mirrors the
  browser's state from `fullscreenchange` (so a browser-initiated exit is not a
  lie in the UI), and only leaves fullscreen on unmount if this presentation was
  the one that asked (`owned`). The target is the `.app-shell` element, not the
  document: the transport lives inside the shell, so it travels onto the screen
  with the drawing.
- `web/src/ui/PresentDock.tsx` — the toggle in the transport row (`aria-pressed`),
  and a notice line that names the reason it could not work, with a **Dismiss**
  button so a refusal never becomes permanent chrome.

Copy is in the typed catalogue (`web/src/ui/strings.ts`), not in JSX.

## Tests

Component (`web/src/ui/presentFullscreen.test.tsx`, 12 tests) — the request and
its granted state, the second press leaving the screen, a refusal that leaves the
counter and the transport untouched and is dismissible, and a browser with no
fullscreen API at all. jsdom has no fullscreen API, so each test stubs
`requestFullscreen` / `exitFullscreen` and defines `document.fullscreenElement`,
which is also why the interface-button path is covered there rather than in the
browser.

Browser (`e2e/bugs-presentation-fullscreen.spec.ts`, 3 tests) — the transport
offers the screen and the shell really becomes the fullscreen element in headless
Chromium; leaving the presentation gives the screen back; Escape releases it *and*
ends the presentation. Headless fullscreen is not a desktop session, so the spec
asserts what it can observe (`document.fullscreenElement`, the shell's state, the
transport still working) and the refusal path is covered by the component test.

## Validation actually run

```
npx vitest run web/src/ui/presentFullscreen.test.tsx
  ✓ web/src/ui/presentFullscreen.test.tsx (12 tests)

npx playwright test e2e/bugs-presentation-fullscreen.spec.ts --reporter=list
  ✓ presentation fullscreen › the transport offers the screen and asks the browser for it
  ✓ presentation fullscreen › leaving the presentation gives the screen back
  ✓ presentation fullscreen › Escape releases the screen and ends the presentation
  3 passed

npm run check          # tsc + tsc -p tsconfig.sw.json + eslint: clean
npm test               # 207 files, 2383 tests passed, coverage thresholds met
npx playwright test    # 409 passed (full suite, run alone)
```

Captures reviewed against `docs/STYLE-GUIDE.md`: `presentation-fullscreen-granted.png`
(the shell owns the screen, transport and counter still in place),
`presentation-fullscreen-control.png`, `presentation-fullscreen-after-escape.png`.
No defects remained.
