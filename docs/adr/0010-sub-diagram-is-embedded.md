<!-- SPDX-License-Identifier: GPL-3.0-only -->
# ADR 0010: a sub-diagram is embedded, and any element may own one

Status: accepted. Supersedes the "linked and embedded `drilldown` forms have
different storage and export semantics" bullet in
[ADR 0009](0009-single-owner-dsl.md).

## Context

The first cut of the decomposition relation offered two forms:

```
drilldown "containers/shop.pcd"                 ← the child is its own workspace file
drilldown embedded "containers/shop.pcd" { … }  ← the child travels in the owner
```

The linked form looked cheaper to author — the child stays an ordinary file in the
tree — but it made one fact live in two places. The owner holds a path; the file
holds the content. Between them sat a set of rules that existed only to keep the
pair consistent: resolve a workspace-relative path, report a missing target
(`P212`) as a warning so a half-built hierarchy still validated, detect a chain of
files that returns to one already seen (`P216`), refuse to export a document whose
descendants could not be read, and rewrite every referring path when a child was
renamed or moved. Every one of those rules was a way for the two copies to drift.

Two further restrictions came from the same "one fixed C4 ladder" assumption: a
child had to declare a `level` matching the parent kind (`P214`), and only
`system`, `system_ext` and `container` could decompose at all (`P215`).

## Decision

**A sub-diagram is embedded, and nothing else.** `drilldown embedded "<path>" { … }`
is the only spelling. A bare `drilldown "<path>"` is a syntax error (`E122`) whose
message shows the embedded form to write. The IR value is `{ path, doc }` — no
discriminant, because there is one form.

**Any element may own one.** `P214` and `P215` are retired; the allowed-transition
table and the kind gate are gone. A child that declares `level` still says what its
own drawing is about, and nothing rejects a combination.

## Consequences

* The owner is the only author of the edge, and the child cannot move, change or
  vanish independently. `P212`, `P214`, `P215`, `P216` and `P222` are retired with
  the classes of failure they described; `P211` (one owner per path in a document),
  `P213` (path shape), `P217` (source limits) and `P218`–`P220` (embedding limits,
  duplicate ownership, cycles) remain and all read one document tree.
* Validation needs no file access: `checkHierarchy(doc, file, out)` in TypeScript
  and its Go twin walk the embedded tree only. A validator can no longer report a
  different answer depending on which files happened to be open or readable.
* The export "keep linked / embed all" choice disappears, with the planner that
  implemented it: exporting the owner writes the whole document, because the child
  is already part of it.
* One file is one workspace entry. A root with a deep tree is bigger and is saved
  as a unit — an accepted cost, bounded by the existing limits (8 levels, 64
  children, 256 KiB per root).
* Renaming or moving a root no longer rewrites anything in other files.
* The canvas is unchanged: a sub-diagram draws no edge, so SVG/PNG and the CLI
  renderer never see it. Mermaid still declares `drilldown` dropped.

## Alternatives considered

* **Keep both forms and convert lazily.** Rejected: it preserves the drift class
  and keeps the whole validation and export machinery alive for a savings of a few
  edited lines.
* **Keep the C4 level table for guidance.** Rejected as a *rule*: a mismatch is not
  a broken file, only an unusual drawing. The `level` statement stays, its
  enforcement does not.
