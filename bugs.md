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

### Hosted evidence calls a correct deployment a failure on a developer machine

Observed:

- `node scripts/hosted-evidence.mjs --url https://pijalu.github.io/panelcraft/ --dist web/dist --expect-sha 1bee011125cc7e85e514518383c1f4864c724016` on this machine, right after the
  Pages run for that same commit reported `Assets verified byte-identical: 5/5`
  and `Verdict: PASS`:

  ```
  - Served source SHA: 1bee011125cc7e85e514518383c1f4864c724016 (1bee011, main)
  - Assets verified byte-identical: 4/5
  | assets/index-CCv7XwW9.js | efa864c55d4cb6db… | -… | no |
  **Verdict: FAIL**
  Failures:
  - served asset manifest differs from the built one
  - assets/index-CCv7XwW9.js: served but not part of the built bundle
  ```

  The served site is fine: the CI job rebuilds the same commit on its own runner
  and compares there. The local build is simply not the same bytes — a different
  Node major (local v26, CI 24) on a different platform (macOS vs ubuntu) emits a
  differently minified chunk, so the content-hashed name differs too.

Expected:

- The check separates what it can prove from what it cannot. Which revision is
  served, and whether the served files are the ones that deployment published,
  is decidable from any machine and must stay a hard gate. Byte-for-byte
  equality against a second build is only decidable when both builds came from
  the same toolchain, and the report says so in words instead of reporting the
  deployment as broken. A deployment that serves a file its own manifest does not
  describe, a stale or partial upload, or an unexpected revision must still fail
  from any machine, and CI must keep the strict comparison.

Fix plan and test approach:

1. Reproduce: run the command above against the deployed site and record the
   FAIL output; show the mismatching file is only the JS chunk, while the served
   `build-info.json`, the `index.html` identity and the CSS/icons all match.
2. Record the toolchain in `build-info.json` (`node`, `platform`, `arch`) so
   comparability is decidable from the files themselves, not guessed.
3. Regression test: a script self-test that serves fixture deployments locally
   and proves (a) a differing toolchain reports a toolchain note and passes,
   (b) a tampered or stale served asset still fails, (c) a served file missing
   from its own manifest still fails, (d) an unexpected revision still fails,
   (e) `--require-comparable` turns a differing toolchain back into a failure.
   Wire it into CI next to the existing deploy-gate self-test.
4. State the validation: the self-test, `npm run check`, `npx vitest run`, and a
   real run against the deployed site from this machine.
