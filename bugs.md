# Bug and feature tracking

## Guideline
1. Create a detailed fix plan for each bug - the plan must contain test approach and validation steps - execute the plan and validate the fix when all elements are in place.
2. Any issues found must be fixed and the fix plan must be updated accordingly.
3. Issues found during testing must be fixed and the fix plan must be updated accordingly.
4. Each bug should be moved to docs/archive when tested and closed as the associated plan.
5. Use interactive shell/filmstrip to validate the output of the tool - you must verify the actual terminal output.
6. Check code quality with each tool run separately (do not chain them with `;` or `&&`):
- `go vet ./...`
- `staticcheck ./...`
- `gocyclo -over 15 cmd internal web` (CI fails >15; target is ≤10. Scoped paths
  are required: `node_modules` ships Go code that would fail a bare `.` scan)
- `go test -count=1 -race -cover ./...`
- Fix any issues.
 ! For cognitive and cyclomatic complexity, Pre-existing warnings are acceptable only if they are unrelated to the change and explicitly noted !

 At the end of the session - the bug list should be empty, change committed and this file should only contain the guidelines for bug reporting.
 If new items are added, restart the process.

 Use goals to execute the fix plan - focus on micro tasks goals with new contextto lower context usage - use todos for micro tasks that should share context

 Commit at the end of each fix with a clear and descriptive commit message

## Report format
Describe the bug or feature request under `# To fix` below. Keep one section
per item with a short title, the observed behavior, and the expected behavior.
Copy this template for each new item:

### Short title of the item

Observed:

- What actually happens, with the exact command, screen or file that shows it.

Expected:

- What should happen instead, stated so a test could check it.

Fix plan and test approach:

1. Reproduce it and record the failing command or capture.
2. Add the failing test or regression that proves the defect.
3. Make the smallest change that fixes it, on both language sides when the file
   format is involved.
4. State the validation: the commands to run and the captures to review.

# To fix

_Nothing open._ Closed items live in [docs/archive/](docs/archive/) — one
write-up per item, with the fix plan, the root cause, and the commands that were
run.

### A stubbed animation frame leaves Preact a timer that outlives the test

Observed:

- CI run `48113210142`, `test-web (vitest + coverage thresholds 80/60)`: all 209
  files and 2418 tests pass, then the run fails:

  ```
  Uncaught Exception
  ReferenceError: cancelAnimationFrame is not defined
   ❯ Timeout.r node_modules/preact/hooks/dist/hooks.mjs:1:2958
   ❯ listOnTimeout node:internal/timers:685:17
  This error originated in "web/src/ui/PresentDock.layout.test.tsx" test file.
  ```

  Locally the same suite is green, including that file, and repeating it does not
  reproduce.

Expected:

- A test that controls animation frames cannot leave anything armed once it
  finishes. Preact decides once — at module load — whether
  `requestAnimationFrame` exists, then calls `cancelAnimationFrame` by name from
  its own 35 ms paint timeout. A suite must be green for the same code on any
  machine, so the hook that stubs frames has to give that timer somewhere to land
  while its stubs are still in place, and the installer must never leave half a
  pair behind.

Fix plan and test approach:

1. Reproduce from the CI log and the Preact source: `z()` in
   `preact/hooks/dist/hooks.mjs` arms `setTimeout(r, 35)` and `r` calls
   `cancelAnimationFrame`, decided by `k = typeof requestAnimationFrame ==
   'function'` at module load.
2. Regression test: a unit test that deletes `cancelAnimationFrame`, leaves
   `requestAnimationFrame` in place, and asserts the setup installs the missing
   half — the old installer returned early on the presence of rAF alone.
3. Smallest fix: install each half of the pair independently, and let the
   dock-measurement test drain Preact's paint timeout before it restores the
   globals it stubbed.
4. Validate: the new unit test fails against the old installer, the affected
   files are green, and the full `npx vitest run` plus CI are green.
