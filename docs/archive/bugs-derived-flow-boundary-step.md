<!-- SPDX-License-Identifier: GPL-3.0-only -->
# Closed bug: the derived flow narrated a container as if it were a participant

Source: `bugs.md`, item "Default flow invents a step for a boundary container".
Branch `fix/presentation-step-list`.

## What was actually broken

The reported document had three connectors plus `container o15 "Test" { contains
o1 o2 }`, and presenting its derived **Default** flow showed four steps: the three
messages and a final step named **Test**.

`diagramSteps` (the "no flow authored here, so walk the connectors" derivation in
`web/src/ui/flows/flowDoc.ts`) skipped objects that a connector already named and
turned every remaining object into a `process` step. A boundary container is such
an object, but a boundary that lists members is *structure*: it answers "what is
this made of?", and it frames two of the endpoints rather than acting in the
story. Narrating it invented a participant.

## Fix: a framing-only boundary is not a step

`web/src/ui/flows/flowDoc.ts`

- `isFramingOnlyObject(obj)` — a boundary kind (`group`, `container`, `component`)
  with a non-empty `contains`. `diagramSteps` skips those, next to the objects a
  connector already represents.
- A boundary that a connector names is untouched: the connector decided that it
  participates, so it stays in the flow (its message step, not a process step).

## Tests

- `web/src/ui/flows/derivedFlow.test.ts` — the reported document derives three
  steps and no `process o15`. Without the guard the derived steps gain
  `process o15`, which is how the case was confirmed red first.
- `e2e/bugs-presentation-steps.spec.ts` — "the default flow walks its connectors,
  not the container around them": three dots, no fourth, and the narration is
  `The Guy → The Container` rather than the container's name.

## Validation run

```bash
npx vitest run web/src/ui/flows/derivedFlow.test.ts
npx playwright test e2e/bugs-presentation-steps.spec.ts -g "walks its connectors"
```
