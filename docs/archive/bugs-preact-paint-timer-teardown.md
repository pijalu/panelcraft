<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: a stubbed animation frame left Preact a timer that outlived the test

Source: `bugs.md`, item "A stubbed animation frame leaves Preact a timer that
outlives the test". Branch `main`.

## What was actually broken

`npm test` in CI run `48113210142` passed all 209 files and 2418 tests, then
failed the run:

```
Uncaught Exception
ReferenceError: cancelAnimationFrame is not defined
 ❯ Timeout.r node_modules/preact/hooks/dist/hooks.mjs:1:2958
 ❯ listOnTimeout node:internal/timers:685:17
This error originated in "web/src/ui/PresentDock.layout.test.tsx" test file.
```

Preact's paint deferral decides once, when `preact/hooks` loads, whether frames
exist, then cancels by name from a timer of its own:

```js
var k = typeof requestAnimationFrame == "function";
function z(n) {
  var t,
    r = function () { clearTimeout(u), k && cancelAnimationFrame(t), setTimeout(n) },
    u = setTimeout(r, 35);
  k && (t = requestAnimationFrame(r));
}
```

`PresentDock.layout.test.tsx` stubs `requestAnimationFrame` with a function that
records the callback and never calls it (it drives frames by hand). Preact's
`r` is therefore only reachable through the 35 ms timeout. The file finished in
about 36 ms, teardown followed, and on the CI runner the timeout fired after the
jsdom environment was gone — where `cancelAnimationFrame` does not resolve at
all, because after teardown the callback runs in the plain Node realm. Nothing
was wrong with the component or its test assertions; the run was failed by a
timer nobody was waiting for.

Locally the same timeout lands before teardown, and repeating the file does not
reproduce it — the reason this read as a "flaky CI" for a while.

## Fix: never leave half a frame pair, and give the timer a realm to land in

`web/src/test/setup.dom.ts`

- `installFrames()` installed the pair only when `requestAnimationFrame` was
  missing, so an environment that had the request but not the canceller was left
  exactly in the state that makes Preact throw. It now installs whichever half is
  missing, independently, and its timer bookkeeping lives at module scope so a
  pair restored by a later call still cancels frames issued by an earlier one.
  The function is exported for the test.
- The doc comment keeps its account of why the pair is provided at all.

`web/src/ui/PresentDock.layout.test.tsx`

- `afterEach` waits 50 ms before restoring the globals it stubbed, with a comment
  naming Preact's 35 ms timeout: the timer lands while the stubs are in place
  instead of after the environment is torn down. The assertions are untouched.

## Tests

`web/src/test/frameGlobals.test.ts` (jsdom):

- installs the canceller when only the frame request exists — the reported
  defect, and the case that fails against the previous installer;
- installs the frame request when only the canceller exists;
- leaves both halves callable after a test stubs and restores them.

Run against the previous `setup.dom.ts`, all three cases fail.

## Validation run

```bash
npx vitest run web/src/test/frameGlobals.test.ts web/src/ui/PresentDock.layout.test.tsx
npm run check
npx vitest run
```

`npx vitest run` — 213 files, 2431 tests, no unhandled errors.

## Note on the remaining exposure

Any future test that stubs `requestAnimationFrame` around a Preact render
inherits the same obligation: either run the callback Preact was given, or let
the paint timeout land before restoring the globals. The installer can no longer
be the cause of a half pair, which is what made this one hard to see.
