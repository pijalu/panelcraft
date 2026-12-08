<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: the hosted evidence called a correct deployment a failure

Source: `bugs.md`, item "Hosted evidence calls a correct deployment a failure on
a developer machine". Branch `main`.

## What was actually broken

`scripts/hosted-evidence.mjs` proves which revision the hosted site serves. It
fetched the served `index.html` and every asset that page references, then
compared each against `build-info.json` from a local `web/dist` — byte for byte,
with the local build treated as the expected side.

Both sides are the same commit, so that comparison looks safe. It is not: the
bundler ships a native binary per platform and its output tracks the Node major
it runs under, so the same source produces different bytes on a developer's
machine than on the CI runner. The content-hashed file name changes with the
bytes, so the local manifest and the served manifest do not even list the same
file names.

The evidence from the report, on a machine whose local `npm run build` produced
`assets/index-B3HD-W3Z.js` while the site served `assets/index-CCv7XwW9.js`:

```
- Served source SHA: 1bee011125cc7e85e514518383c1f4864c724016 (1bee011, main)
- Assets verified byte-identical: 4/5
| assets/index-CCv7XwW9.js | efa864c55d4cb6db… | -… | no |
**Verdict: FAIL**
Failures:
- served asset manifest differs from the built one
- assets/index-CCv7XwW9.js: served but not part of the built bundle
```

The deployment was correct: the Pages run for that commit (`verify` job) rebuilt
the same SHA on its own runner and reported `Assets verified byte-identical: 5/5`,
`Verdict: PASS`, and the hosted smoke suite passed against the same site. So the
script did not have a bug in *what* it checked, it had a bug in *how much it
claimed*: it reported an unprovable comparison as a defect, and the documented
release command therefore could not be run by a person.

## Fix: record the toolchain, and let the report say what it compared

`vite.config.ts` — `build-info.json` gains a `toolchain` block
(`{ node, platform, arch }`) next to the revision and asset hashes, and the
record's schema goes to 2. It describes the build that wrote the file, so
comparability is decidable from the two records instead of guessed from outside.
The file is still written after the precache manifest is computed, so a record
that names a build is never precached from an older one.

`scripts/hosted-evidence.mjs`

- Two bundles are comparable when they share the Node major, platform and arch —
  the parts that decide which bundler binary ran. A patch release is not expected
  to change the output.
- When they are comparable, nothing changes: the served manifest must equal the
  built one and every served file must be byte-identical to the build. This is
  the CI path.
- When they are not — a different Node major, a different platform, or a
  deployment whose record predates the field — the report says so in words
  (`Served toolchain: … Local build toolchain: …` plus a note naming both), and
  checks the served files against the **deployment's own** `build-info.json`.
  The comparison line and table header are labelled with the manifest that was
  actually used, so the record never claims a byte comparison it did not make.
- `--require-comparable` turns that difference back into a failure. CI passes it,
  because CI rebuilds on the runner that also built the deployment.
- Unchanged and still failing from any machine: a served SHA other than
  `--expect-sha`, `index.html` disagreeing with `build-info.json`, a served file
  the manifest does not describe, and a served file whose bytes contradict it.

`.github/workflows/pages.yml` — the evidence step passes `--require-comparable`,
with a comment saying why the strict comparison holds there.

`.github/workflows/ci.yml` — a `deployment-evidence self-test` step beside the
existing deploy-gate self-test.

## Tests

`scripts/hosted-evidence.test.mjs` (node's test runner; the fixtures are served
from `127.0.0.1`, so nothing reaches the network):

- a local build from another toolchain does not turn a correct deployment into a
  failure — exit 0, both toolchains named, `against the served manifest: 3/3`,
  `Verdict: PASS`. This is the reported defect.
- the same toolchain still compares bytes and fails on a differently built
  bundle — exit 1, `served asset manifest differs from the built one`.
- the same toolchain and the same build passes — `byte-identical: 3/3`.
- a served file that contradicts the deployment's own manifest fails from any
  machine — `assets/app.js: served hash … ≠ served manifest …`.
- a file the deployment's manifest does not describe fails.
- an unexpected revision fails.
- `--require-comparable` keeps a toolchain difference a failure, as CI demands.
- a deployment record without a toolchain is not compared byte-for-byte.
- no `--dist` still checks the deployment against its own manifest.

Run against the pre-fix script, the first of those fails (the reported defect) and
the positive controls for unchanged behaviour still pass, which is what makes the
test a regression rather than a rewrite.

## Validation run

```bash
node --test scripts/hosted-evidence.test.mjs
npx eslint scripts/
npm run check
npx vitest run
bash scripts/check-docs.sh
bash scripts/check-jargon.sh origin/main
bash scripts/check-repo-clean.sh
node scripts/hosted-evidence.mjs --url https://pijalu.github.io/panelcraft/ \
  --dist web/dist --expect-sha 1bee011125cc7e85e514518383c1f4864c724016
```

The real-site run against the deployed revision `1bee011` now reports
`Assets verified against the served manifest: 5/5`, `Verdict: PASS`, and the note:

```
served bundle was built on an unrecorded toolchain, the local build on
node v26.14.0 on darwin/arm64: byte comparison skipped; served files were
checked against the deployment's own build-info.json
```

"Unrecorded" is correct there: that deployment was built before this change
shipped. Deployments built after it name their toolchain, and the strict
comparison resumes on any machine that shares it.
