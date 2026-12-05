# PanelCraft Diagram Language (PDL) — File Format Specification

**Extension:** `.pcd` · **Encoding:** UTF-8 (no BOM) · **Format version:** `pcd/1`
**Status:** Draft v1 · **IR schema:** 15 ([ADR 0009](adr/0009-single-owner-dsl.md)) · **License:** GPL-3.0-only

PDL is PanelCraft's native text format. It is **line-oriented and mermaid-inspired**
(arrow-based links, `id` + `Label` node syntax) but is an **independent grammar**:
mermaid validity is *not* a goal (SPEC D7). Mermaid enters/leaves only via converters
(§8, §9). PDL is the single source of truth; the canvas is a projection of it.

Design goals, in order:

1. **Human-writable in code view** — a diagram readable top-to-bottom like source code.
2. **Lossless round-trip** — `PDL → IR → PDL` is byte-stable after canonical formatting.
3. **Forward compatible** — unknown-but-parseable constructs survive round-trips as data.
4. **Deterministic printing** — canonical printer output is stable (golden-tested, diffable).

---

## 1. Lexical rules

* Lines are the primary unit; blocks group lines with `{ … }`.
* Comments: `#` to end of line. Inside quoted strings `#` has no special meaning.
* Strings: double-quoted `"…"`; escapes `\"` and `\\`; unquoted *words* allowed where a
  single token suffices (`technology Go`), but the canonical printer always emits quotes.
* Identifiers (ids, aliases, tag names): `[a-zA-Z][a-zA-Z0-9_-]*`, case-sensitive, max 64 chars.
* Whitespace: leading indentation is **stylistic only** (blocks are brace-scoped) — the
  parser never infers structure from indentation.
* Line endings: `\n` (canonical); parser accepts `\r\n`.
* Max line length: none enforced; printer wraps labels > 100 chars only in views? **No —
  printer never wraps content** (stability over prettiness).

## 2. File structure

A file is an **ordered sequence of top-level statements**. Canonical order (printer
output; parser accepts any order, diagnostics for duplicates):

```
pcd 1.0                      ← REQUIRED, first non-comment line ("magic")
title "Checkout"             ← optional meta (0..n meta directives)
level container              ← context | container | component | deployment
theme dark                   ← light | dark (render hint only)
drawingStyle hand-drawn      ← optional drawing-style id (IR v15)

import billing as "../billing/system.pcd"    ← 0..n, see §5

<objects>                    ← 0..n, see §3
<links>                      ← 0..n, see §4
<flows>                      ← 0..n, see §6
<layout>                     ← 0..1, see §7 (top-level layout state)
<resources>                  ← 0..n, see §3.1 (document icons, payload last)
```

Every statement group is optional; the order above is what the printer emits.
Document icons deliberately come **last**: their payloads (SVG source text, PNG
or JPEG Base64) are the only part of a file that is not the drawing, so they sit
behind an obvious boundary at the end instead of pushing the objects off the
first screen. The code view folds them by default (§3.1).

`pcd 1.0` — if absent or major version > implementation's, the file is rejected with a
version diagnostic (never silently mis-parsed).

`drawingStyle <id>` optionally selects a Technical, Hand drawn, Cyber or separately installed
custom drawing treatment. It is independent of `theme`, remains absent unless the
author chooses it, and preserves an unavailable custom id rather than substituting
another value in source. The JSON package schema, registry limits, fallback and CLI
rules are normative in [Drawing styles](DRAWING-STYLES.md).

## 3. Objects

```
ObjectStmt  := Kind Id [QuotedName] [Block]
Kind        := person | system | system_ext | container | component
             | datastore | queue | group | note
Block       := "{" Line* "}"
```

* `QuotedName` defaults to the id if omitted (printer always emits it).
* Block body — attribute statements, each at most once (duplicates = error):

```
description "…"
technology "…"
tag t1 t2 …                 ← repeatable; merges
property key "value"        ← repeatable; custom key-value (key = identifier)
contains id1 id2 …          ← boundary only (group, container, component): membership
                              (membership is *only* set here, i.e. an object never
                              names its boundary)
attach id                   ← note only: anchored object id
icon name                   ← built-in icon id (M5)
size <w> <h>                ← explicit canvas geometry in document units (IR v2, F-13)
z <int>                     ← explicit stacking order; absent = auto (IR v6, CX-03)
drilldown "path.pcd"            ← linked C4 decomposition (§3.2)
drilldown embedded "path.pcd" { … } ← embedded recursive document (§3.2)
source { … }                ← embedded source text, IR v10 (§3.3)
```

* `size` is presentation geometry, not semantics: it is optional, positive, and
  absent means "the kind's default shape". The canvas writes it only for objects
  the user actually resized (or whose name was fitted); auto-layout never writes
  it. Values are plain numbers (`size 200 96`); the printer renders them with the
  same number formatting as `position`/`waypoint`.

* `group` renders as a boundary rectangle around `contains` members (C4
  boundary). A group may contain another group, so boundaries nest; the membership
  and nesting rules are in §3.4.
* **Boundary kinds.** `contains` is legal on `group`, `container` and `component`
  — the three kinds that answer "what is this made of?" on the drawing that holds
  them. A `group` is only ever a boundary; a `container` or a `component` keeps its
  own box, name and icon *and* holds members, which is what lets one drawing
  deep-dive without opening a second file. Any other kind carrying `contains` is
  reported (`P227`) and the list is never read as membership.
* **How a boundary is named.** A `group` writes its name in the top-left corner of
  its dashed rectangle. A `container` heads itself: its icon and its name are one
  line on the container's own top edge, the name starting after the icon, and a
  container without an icon puts the name in that same place. A `component` keeps
  a centred label, because it holds nothing a label could sit on. The header is
  painted above the members a container holds, so a member hugging the corner
  never covers the name of the boundary it sits in — and because the name and the
  icon share the row, wrapping and fit-to-name both take the icon's advance out of
  the width the name may use. This is presentation, not file content: no statement
  changes.
* `note` renders as sticky annotation; `attach` is optional (free-floating otherwise).

* **Stacking order (CX-03, IR v6)**: `z <int>` is an optional safe integer that
  overrides an object's paint and hit-test order. Absent means *auto*, which
  behaves as effective `z 0` **and** keeps document order: with every object on
  auto the document order is reproduced exactly, and equal `z` values keep
  document order (stable sort). Negative values sink below auto objects,
  positive values rise above them. Auto is the default and is never printed;
  an explicit `z 0` is printed because it is a real user choice. `z` applies to
  every object kind, including `group` boundaries. Links are unaffected and
  always paint below objects. The same projection drives the canvas, hit-testing,
  the mini-map, SVG/PNG export and CLI rendering. Mermaid export declares
  `object stacking order` as dropped.

  **Ordering commands (user rule).** Four commands — *Bring to front*,
  *Bring forward*, *Send backward*, *Send to back* — are offered in the
  properties panel and in the canvas context menu's Arrange group; the
  application menu does not gain them. Each operates on the **visual order**
  above, not on raw numbers:

  - *Bring to front* / *Send to back* move the selection above/below every other
    object in the drawing.
  - *Bring forward* / *Send backward* swap the selection with exactly one visual
    neighbour. The command is disabled when there is no neighbour to cross.
  - A multi-selection moves as one block and keeps its internal order; the block
    becomes contiguous at its destination.
  - An *auto* object that is ordered explicitly receives a real `z` value — the
    file records the choice rather than relying on document position, because a
    later insertion would otherwise silently reorder it.
  - When raising or lowering would leave the safe-integer range of `z`, every
    explicit `z` in the document is renumbered to consecutive integers in the
    current visual order and the command is re-applied. No stored value becomes
    `Infinity`, wraps around, or collides with another object's order, and
    objects that did not move keep their relative order.
  - **Automatic stacking** writes ordering only at creation: a boundary created
    around fully enclosed objects is placed below those contents, and a new outer
    boundary below its child boundary. It never re-writes a later explicit choice.

Example:

```
pcd 1.0
title "Checkout"
level container

person user "Shopper"
system shop "Webshop" {
  description "Storefront SPA"
  technology "React"
  tag core shop
  property owner "team-commerce"
}
system_ext erp "Legacy ERP"
container api "Checkout API" { technology "Go" tag core pci }
datastore db "Orders DB" { technology "PostgreSQL" }
queue events "order.events" { technology "Kafka" }
group ctx "Checkout context" { contains api db }
note n1 "PCI scope ends at PSP" { attach erp }
```

### 3.1 Document icons — resources (IR v9, payload v16)

> Status: implemented (IR v16). Both payload forms parse, print and validate in the
> TypeScript engine and the Go CLI, and the corpus fixtures (`icons-svg-text`,
> `icons-raster`, `icons-project`) pin the round trip.

An object's `icon name` property first pointed only at the built-in set. A file
may now carry its **own** icons, so a diagram stays self-contained when it is
mailed, committed or rendered by the CLI — no sidecar file, no network, no icon
font (the offline-only rule). A declaration is a top-level statement:

```
IconStmt  := "icon" Id "{" IconLine* "}"
IconLine  := "label" QuotedText                ← 0..1 human label (the picker name)
           | "media" QuotedText                ← REQUIRED: image/svg+xml | image/png | image/jpeg
           | "text"  QuotedText                ← SVG source, one line per source line
           | "data"  QuotedText                ← canonical Base64 (PNG, JPEG, legacy SVG)
```

Two payload forms, never mixed inside one declaration: an **SVG** declaration
carries one or more `text` lines, a **raster** declaration carries exactly one
`data` line. Both kinds are called a *resource*; the statement keyword stays
`icon`, because the only thing a document can attach a payload to is an object's
icon slot.

```
pcd 1.0
title "Resource section"

system shop "Webshop" {
  icon brand
}

icon brand {
  label "Company mark"
  media "image/svg+xml"
  text "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\">"
  text "  <path d=\"M0 0h10v10z\"/>"
  text "</svg>"
}
```

That fragment is exactly what the canonical printer emits for a three-line
source: SVG stays **source text**, so a reader (or a language model) can see the
drawing and skip the payload section without decoding anything. Base64 is kept
only where text is impossible — a raster.

* **Handles** follow the identifier rule (§1). The built-in namespace is
  **reserved**: reusing a built-in handle is an error (`P207`), so `icon cloud`
  never means two different pictures in two files. Duplicate handles are `P206`.
* **Payload forms.** SVG = one or more `text` lines; PNG/JPEG = exactly one
  `data` line. A declaration with both forms, or with none, is `E121`; `media`
  naming any other type is `E115` (this version cannot draw it, and the printer
  would emit an unusable file).
* **Line joining.** `text` lines join with `\n` in document order and nothing
  else is added, so a source that ends with a newline prints a final `text ""`
  line and round-trips through `parse → print → parse` byte for byte. Each line
  uses the ordinary string escape grammar of §1; no new escaping rule exists.
* **Base64** (`data`) is canonical: standard alphabet, `=` padding, no
  whitespace, length a multiple of four (`E114` when it is not). Bytes are stored
  as supplied — a raster is never re-encoded, so the file holds the image the
  author pasted.
* **Legacy SVG payloads keep parsing.** A `data` payload whose `media` is
  `image/svg+xml` is decoded on load and normalised to the `text` form, so
  `parse → print` migrates an old file and every later round-trip is stable. The
  IR accepts both shapes; the canonical form is `text`.
* **Resolution order**: built-ins are always available, then document
  declarations. A name that resolves to nothing is `P210`.
* **Broken resources never blank the document.** A missing, unsafe, malformed,
  undecodable or oversized payload leaves the object, its label, its geometry and
  its `icon name` reference untouched; the object draws a broken-image
  placeholder with an accessible reason (the same placeholder in canvas, exports
  and CLI render), and the rest of the file renders normally. There is no silent
  fallback to a built-in icon and no network fetch, ever.
* **Safety** (`P209`): SVG source is checked against an element/attribute
  allowlist — no `<script>`, no event handlers, no `<foreignObject>`, no
  `<style>`, no embedded `<image>`, no external `href`, no
  `url()`/`@import`/`javascript:` — and again when it is drawn. The same rule
  table runs in the browser engine and the Go CLI, gated by one shared fixture.
  A payload that fails is reported, never executed and never fetched.
* **Media checks** (`P221`): the decoded bytes of an `image/png` or `image/jpeg`
  payload must start with that format's signature. Declared type and real bytes
  must agree, and a filename or MIME hint is never trusted over the bytes.
* **Limits** (`P208`), per declaration and per document:

  | Limit | Value |
  |---|---|
  | SVG source per declaration | 64 KiB of source text |
  | PNG/JPEG decoded bytes per declaration | 512 KiB |
  | Decoded payload bytes per document | 4 MiB |
  | Declarations per document | 64 |
  | Raster pixel dimensions (checked where the image is decoded) | 2048 × 2048 |

  The first four are checked by both engines from the file alone. Pixel
  dimensions need a decoder, so they are enforced when an image is ingested and
  when a resource is resolved; an oversized raster becomes a broken resource with
  its reason, not a parse failure.
* **Printing**: all declarations come **last**, after the layout section (§2), in
  document order, with the canonical line order `label → media → text…/data` and
  the payload untouched, so `parse → print → parse` is byte-stable. Comments stay
  attached to their own declaration when the section is reordered.
* **Management is a document operation**: renaming a handle rewrites every
  reference (`icon name` on objects and `icon …` in inline style blocks) in one
  undoable step; removal reports the usages and clears them
  only when the author confirms. Deleting an icon never leaves a dangling
  reference behind by accident.
* **Ingest chooses, then the editor stores.** Paste and file import accept SVG
  markup, a `data:` URI, PNG and JPEG. The **bytes** decide the format: a PNG or
  JPEG by signature, markup by its first non-blank byte, and GIF/WebP are refused
  by name rather than converted silently (`P221` covers the file-side check;
  ingest refuses before anything is written). Decoding is a real decode, so a
  payload with a plausible header and damaged data is refused at ingest as well
  rather than stored and reported later.
* **Handles are generated, not guessed.** An image without a name gets a handle
  derived from its file name or label, then made free: the built-in namespace and
  every existing declaration are avoided, so pasting the same image twice yields
  `logo`, `logo2`, … A generated handle is a valid `Id` (§1) and can always be
  renamed afterwards.
* **Add-and-assign is one document operation.** Importing an image for an object
  adds the declaration *and* writes `icon name` on that object in one change, so
  a single undo removes both. A stale inline `style { icon … }` override is
  cleared in the same change, because it would otherwise keep drawing instead of
  the icon just added.
* **Exports**: the payload is local bytes, so SVG/PNG and the CLI renderer carry
  it as-is. Mermaid has no equivalent and declares `icons` dropped (§9).
* **Reading resources in the code view.** The resource section is by far the
  longest part of a file and the least worth reading, so the code view folds each
  complete declaration by default. The header line and the closing `}` stay
  visible; the body is replaced by one line that names what is hidden —
  `icon brand { image/svg+xml · 312 B · 3 lines }`, or `image/png · 69 B` for a
  one-line payload. The summary is words about the payload, never part of it.

  The fold is an editor decoration over the unchanged document, not a rewrite:
  unfolding restores the exact source, and selection, copy, `Shift-Alt-F`,
  search, diagnostics and the printer all still see the real bytes. A folded
  payload copies as itself, and a diagnostic pointing inside it keeps its line
  and column. Folding follows the reader: a declaration they unfolded stays open
  across edits and canvas writes, and a payload holding the caret is never
  hidden. Keyboard folding is `Ctrl-Shift-[` / `Ctrl-Shift-]` (fold/unfold at the
  caret); clicking the summary unfolds by pointer.

  A search that matches hidden text opens the declaration holding the match and
  keeps it open while the query matches there. Typing a query one letter at a
  time matches almost anything at first, so those openings belong to the search:
  narrow the query past a declaration and its summary comes back. A declaration
  the reader opened by hand during a search stays open.

  **Copy structure without resources** (the code pane header) copies the same
  document printed through the canonical printer with its declaration list
  emptied: every object `icon name` reference stays, every payload and its
  `label`/`media` lines go. Because it is the printer's output for a real
  document, the copy parses back into the same diagram minus resources; because
  nothing is removed by pattern, a missing or invalid resource keeps its
  reference visible. The action is offered only for code the app has parsed and
  applied, and says why while it is not — a buffer with an error shows the line
  to fix. A refused clipboard is reported as a failure, never as a copy.
* Provenance and licensing of the built-in set: [ICONS.md](ICONS.md).

### 3.2 Decomposition targets — C4 drill-down (IR v12)

A C4 element may *decompose* into a subordinate diagram that lives either as a
workspace file or inside the parent document. A system opens its container
diagram, a container opens its component diagram. The relation is authorised on
the **parent object only** — a child never points back at its parent — so every
edge has exactly one author and the two ends can never disagree.

```
ObjectAttr += "drilldown" QuotedPath
            | "drilldown" "embedded" QuotedPath "{" DocStmt* "}"
```

The first form is a **linked** target; the second carries the child's complete
recursive document. The IR value is discriminated (`kind: "linked"` or
`kind: "embedded"`): an embedded target always has a `doc`, never an optional
payload that might be missing.

```
system shop "Webshop" {
  drilldown embedded "containers/shop.pcd" {
    pcd 1.0
    title "Containers"
    level container
    container api "API" {
      drilldown "components/api.pcd"
    }
  }
}
```

* **Logical path** — the quoted path is a workspace-relative POSIX `.pcd` path,
  resolved from the declaring document's logical path. Absolute paths,
  backslashes, traversal above the workspace root and non-`.pcd` suffixes are
  errors (`P213`). An embedded child keeps this path as its stable identity even
  when the parent is exported alone.
* **Nesting limits** — at most 8 embedded levels, 64 embedded children and
  256 KiB of nested document text per root (`P218`, shared by parser, validator
  and exporter). A block without the nested `pcd 1.0` magic line aborts the file.
* **Allowed transitions** — decomposition follows C4's zoom levels:

  | parent kind | child `level` (§2) |
  |---|---|
  | `system`, `system_ext` | `container` |
  | `container` | `component`, `deployment` |

  A child that declares **no** `level` line is accepted (the file makes no
  claim). A child that declares a different one is `P214`. `person`, `datastore`,
  `queue`, `note` and `group` cannot decompose at all (`P215`).
* **One owner per child** — a logical path is claimed by at most one object per
  document (`P211`), and by at most one owner across the embedded tree (`P219`).
* **Acyclic** — following linked or embedded decomposition links must not return
  to a logical path already in the trail (`P216`, `P220`).
* **Editing** — an embedded child is not a virtual file. Its identity is the root
  path plus the nested owner/path chain; the canvas, code, properties and flow
  editors use the ordinary document pipeline, and one edit commits one canonical
  root-document write. Changing an embedded child to a linked file (or deleting
  it) is an explicit action with one-step undo. Setting, changing or clearing a
  linked target is one undoable command, and the trail re-resolves from the file
  after every edit.
* **Embedded text** — `source { … }` (§3.3) is program text owned by one object.
  It is deliberately separate from an embedded child document; the two never
  share grammar or identity.
* **Export** — an all-or-nothing planner embeds every transitively reachable
  child. Missing (`P212`), unparsable, invalid, cyclic (`P220`), shared (`P219`)
  or unreadable (`P222`) descendants fail the whole export: there is no partial
  "complete" file and no silent fallback to linked export. The linked option
  keeps the root's authored representation and requires the child files.

* **Rename / move / delete** — renaming or moving a target in the workspace
  rewrites every referring linked `drilldown` path in the same step; deleting a
  target keeps the authored relation and reports `P212`, which the properties
  panel offers to re-point. No hidden backlink is stored, so there is nothing
  else to maintain. An embedded child's logical path travels with the root file.
* **Other exports** — a decomposition relation is not an edge: it draws no link,
  so SVG/PNG and the CLI renderer are unaffected and an unsaved child never
  appears in a parent render. Mermaid has no decomposition concept and declares
  `drilldown` dropped (§9).

### 3.3 Embedded source (IR v10)

An object may carry a short piece of source text — a handler signature, a query, the
interface a container exposes — so a diagram can explain itself without a second
file.

```
ObjectAttr += "source" "{" ( "language" QuotedText | "text" QuotedText )* "}"
```

```
container api "Checkout API" {
  technology "Go"
  source {
    language "go"
    text "func (h *Handler) Charge(ctx context.Context) error {"
    text "  return h.psp.Authorize(ctx)"
    text "}"
  }
}
```

* **Text is data** — one `text` line per source line, in document order; the parser
  joins them with `\n` and the printer emits them back verbatim, one per line
  (round-trip and `format(x) == x` hold). Escapes are the ordinary string escapes
  (`\"`, `\\`), so a source line needs no special quoting rules; leading indentation
  is content, not block structure (§1). A block without any `text` line is a syntax
  error (`E116`), and `language` appears at most once per block.
* **Language** — free-form short label (`go`, `typescript`, `sql`, …), printed
  before the text lines. Absent means "unlabelled"; the viewer then shows plain text.
* **Safety** — source is *text kept in the document*. It is never executed, never
  parsed as markup, never fetched and never rendered as HTML: the viewer prints it in
  a text node, so `<script>` is shown, not run. Embedded source stays as text in the
  active workspace — no URL, fetch, or include.
* **Limits** (`P217`): 64 KiB of source per object, 4096 lines per object, 256 KiB
  per document. Over the limit is an error and the file keeps the text it authored —
  nothing is truncated and nothing is dropped silently.
* **Editing** — the viewer is an editor: saving is one undoable document command and
  an unsaved buffer is reported before a drill-down/navigation discards it.
* **Exports** — source is metadata, not geometry: SVG/PNG/CLI render the element
  without the text (the canvas never draws it either); Mermaid declares `source`
  dropped (§9).

The three "same file" mechanisms stay distinct: `import` (§5) reuses another file's
objects read-only inside this diagram, a flow `goto` (§6) jumps between flows, and
`drilldown` opens a subordinate diagram. None is presented as a substitute for
another.

## 3.4 Containers and membership (IR v16)

> Status: implemented (IR v16). Nesting is valid in both engines; the diagnostics
> below are reported by validation, and the corpus cases `nested-groups`,
> `nested-container`, `sem-contain-kind`, `sem-group-cycle` and
> `sem-group-multiparent` pin them. The membership and ordering rules below are
> implemented as pure operations in `web/src/engine/model/containment.ts` and
> `web/src/engine/model/stackingOps.ts`, and the canvas calls exactly those
> operations: an armed draw tool draws a boundary, a create/move/resize commits
> geometry, membership and automatic stacking as one undo step, and
> Properties → Membership edits membership and runs the four ordering commands.

A **boundary** is an object that holds members with `contains`. Three kinds are
boundaries — `group`, `container` and `component` — and boundaries may nest. A
`group` is only ever a boundary; a `container` or a `component` is also an
ordinary element, drawn with its box, name and icon while it holds members, so one
drawing can show what an element is made of without opening a second file.

Membership has exactly **one author**: the boundary lists its members with
`contains`, and no member names its boundary. There is one parent projection —
*object → direct parent boundary* — and validation, automatic layout, the
properties panel and every canvas operation read the same projection. The renderer
and the CLI never re-derive parents by their own rule.

**Valid documents**

| Rule | Diagnostic |
|---|---|
| `contains` names an object that does not exist | `P105` error |
| a boundary contains itself, or lists one id twice | `P223` error |
| an object is a direct member of more than one boundary | `P224` error |
| boundary nesting deeper than 8 levels | `P225` error |
| membership is cyclic (a boundary's descendant contains it) | `P226` error |
| `contains` on a kind that cannot hold members | `P227` error |

Nested membership is otherwise valid and is the normal way to express a
container inside an environment. Each invalid case is reported and the document
stays readable: the offending boundary keeps its geometry and members, so the
author can fix the code instead of losing the drawing. Validation never *chooses*
between two claiming boundaries — an ambiguous document is an error, not a silent
last-writer-wins.

**Automatic membership from geometry (canvas rule).** Drawing, moving or
resizing an object or boundary reconsiders only the objects that gesture touched:

1. A candidate parent must **fully enclose** the object, including edges that
   merely touch, and must be a boundary (`group`, `container` or `component`).
2. The candidate with the **smallest area** becomes the direct parent, so an
   object inside two nested boundaries belongs to the inner one.
3. Equal-area candidates resolve by document order — the earlier boundary wins.
   The result never depends on the order objects were dragged.
4. Partial overlap, an empty intersection, zero-size geometry or a candidate that
   would create a cycle has no effect at all.
5. Repeating the same gesture, or dragging the object away and back, produces the
   same membership; unrelated objects keep their membership.
6. A manual membership change made in the properties panel persists until a later
   geometry gesture involving that object or its boundary recalculates it.
7. A **boundary's own** geometry gesture reconsiders what it holds: drawing it
   around objects adopts them, growing it adopts the elements it now encloses, and
   shrinking it releases the members that fell outside. Moving a boundary moves its
   members with it — the boundary is one unit, and snapping applies to the whole
   gesture rather than to each object separately.

The gesture shows the prospective parent as transient feedback only; a single
committed undo step carries the geometry, the affected membership and the
automatic stacking.

## 4. Links

```
LinkStmt    := Id ArrowTail [Type] ArrowHead Id [":" QuotedLabel] ["as" Id]
ArrowTail   := "-"          | "<-"
ArrowHead   := "->"         | "->"   (with head "<-" ⇒ direction flags)
Type        := "-" Ident "-"            e.g. -requests-  (default: uses)
Direction   := "a -> b" uni a→b · "a <- b" uni b→a · "a <-> b" bidirectional
```

Grammar (single coherent form, no mermaid alias soup):

```
a -type-> b : "label" as L1     typed, labeled, named
a -> b                          default type `uses`
a <- b : "polled by"            reversed direction
a <-> b                         bidirectional
```

* **Link ids**: optional via `as L1` outside custom flows; a custom-flow message
  requires one. Materialising or extending a custom flow assigns the first unused
  positive `L<n>` to each anonymous connector and writes that same id to its steps.
  Mermaid sequence import uses the same allocation. Persisted ids are never
  recomputed from endpoints or array order, and the printer emits every recorded id.
* **Multiple links between same pair**: allowed, distinguished by id.
* Link endpoints must resolve to objects or imported aliases (§5) — semantic validation.
* **Per-step dwell (F-18)**: a leaf step (`intro`, `info`, `conclusion`, `process`,
  `msg`, `goto`) accepts a trailing `delay <ms>`, e.g.
  `L1 : "hi" delay 1200`. It overrides the beat's default auto-advance time for
  that step only; the printer emits it only when present, and the IR carries it as
  `delayMs`. `alt`/`par` blocks do not take a delay (their beats follow the branches).
* **Per-step advance trigger**: a leaf step may also carry `advance click` or
  `advance end`, after any `delay`. `end` is the default and keeps the current
  auto-advance after the step's dwell. `click` cycles the current beat until the
  presenter clicks to move on; the choice is stored in the IR as `advance` and
  printed only when authored. `alt`/`par` blocks do not take an advance trigger.

* Block form for link attributes (rare; printer uses it only when needed):

```
api -publishes-> events : "order created v2" as L7 {
  tag critical async           ← repeatable; merges (M6: tag filter fade)
  style { line dashed }
  anchor from 0.125             ← optional normalized start perimeter anchor (IR v4)
  anchor to 0.875               ← optional normalized end perimeter anchor (IR v4)
  allow overlap                ← optional avoidance opt-out (IR v5; true-only)
  waypoint (120, 300)          ← 0..n, canvas routing hints, view-independent
}
```

The header `: "label"` is the only link-label location; a block `label` line is
rejected rather than allowing two values to disagree.

* **Endpoint perimeter anchors (CX-01, IR v4)**: `anchor from <n>` and
  `anchor to <n>` each accept `0 <= n < 1`; either may be present independently.
  They select exact points on the entity's rectangular object bounds, including
  corners. Each side owns a quarter of the normalized range, clockwise from the
  top-left corner: top `[0, .25)`, right `[.25, .5)`, bottom `[.5, .75)`, and
  left `[.75, 1)`. Thus `0`, `.25`, `.5`, and `.75` are respectively the
  top-left, top-right, bottom-right, and bottom-left corners. Within a quarter,
  the value is a side-relative fraction, so resizing preserves the intended
  attachment. Missing anchors retain automatic side/midpoint routing.
  Orthogonal, straight, curved and explicit-waypoint routes all use the same
  resolved endpoints. Mermaid export declares `endpoint perimeter anchors` as
  dropped because Mermaid has no equivalent data.

* **Overlap avoidance (IR v5)**: automatic
  orthogonal routes avoid solid non-group objects — *including the route's own two
  endpoints*, which may only be touched at their ports and clearance stubs — and
  previously routed links where a reasonable bounded candidate exists. Document order
  is deterministic; clear existing routes stay unchanged, shared endpoint points are
  allowed, and parallel/coincident links use separate channels when possible. Explicit
  perimeter anchors keep their outward stubs. Group boundaries are not solid obstacles,
  but their non-group children are. Candidates are scored by interior crossings, then
  shared lines with other connectors, then direction reversals (a connector that runs
  out, back and out again reads as a loop), then length, so a detour stays bounded and
  readable. If every candidate conflicts, the minimum-conflict, shortest deterministic
  fallback is used; dense graphs can therefore retain crossings, and such a connector
  reports it. `allow overlap` opts one link out of object and connector avoidance. It
  is emitted only when true; absence and false have identical default behavior.

  Explicit `waypoint` geometry on an **orthogonal** route is planned as a whole
  path. This supersedes the earlier rule that every bend outside an entity was
  authoritative: a bend that makes the connector run out and back is now skipped,
  while an intentional detour that goes around an obstacle without reversing or
  crossing anything is still honoured, even when it is longer than the automatic
  route. A lone authored bend is that intentional detour: it is skipped only when
  inside an entity, so reversal simplification starts at two authored bends. The
  planner scores whole candidates in this order: entity crossings are
  a hard constraint, then fewer full-path direction reversals (a sign change along
  either axis), then fewer skipped bends, shorter Manhattan length and finally
  authored-index ties that keep earlier bends. Work is bounded at O(n²) scored
  routes: at most one bend is removed per step and at most n candidates are tried
  per step.

  A skipped bend is never relocated or deleted from the file. Its reason travels
  with the connector as `inside-entity` (the point lies in an entity) or
  `causes-reversal` (dropping it wins the whole-path score); the printed document
  keeps every authored `waypoint` line unchanged in PDL and IR. The connector
  carries the reason (`data-route-warning` and its accessible description), for
  example `charges: bend 1 at (432, 254) is skipped because it makes the route
  reverse direction.` Canvas, minimap, SVG/PNG and CLI use the same planned
  polyline. Straight and curved routes are outside this rule and keep every
  authored point verbatim. Mermaid export declares `overlap overrides` as dropped
  because the target has no equivalent data.

* **Connector sparks (FLOW-02, IR v7)**: `sparks <1..8>` is the **maximum**
  number of tokens visible on a link during a message step and `speed <0.25..4>`
  scales their motion, where `1` is the historical single-token default speed.
  Absent values reproduce the old behaviour exactly and are never printed. The
  renderer measures the connector and derives the spacing and stagger so tokens
  never all start together and a short line carries fewer tokens; a `<->`
  bidirectional link reverses at the far end and ping-pongs between elements
  until the step ends. `flip` only chooses the initial direction. Each spark follows one numeric beat
  timeline shared with the border pulses: the source border expands, the spark
  is created at peak expansion while the border unexpands, it disappears at the
  arrival endpoint as that border expands and returns to rest, and a settled
  token holds the last endpoint until the step changes. Bidirectional arrivals
  pulse alternating endpoints. Every phase, including stagger and the final
  rest, fits inside the step's dwell; reduced motion shows only the settled
  token and static emphasis. Sparks never change flow timing, step dwell or
  validation.

* **Arrow visual model (F-12)** — links accept these `style` keys, all optional:

```
style {
  head diamond                 ← arrow-head marker: arrow | open | diamond | circle | square | none
  tail circle                  ← marker at the link's tail (same set; default none)
  line dotted                  ← texture: solid | dashed | dotted
  route curved                 ← geometry: orthogonal | straight | curved (IR v3)
  width 2.5                    ← stroke width in document units
}
```

  Absent keys fall back to `head arrow`, `tail none`, `line solid`, `route orthogonal`,
  width 1.5. The printer emits only the keys the document carries, so canvas writes stay
  minimal. Straight and curved routes retain explicit waypoints without orthogonal
  obstacle detours; two-point curves use endpoint tangents and waypoint curves use
  Catmull-Rom-derived cubic Bézier segments. Curves are sampled for hit-testing and
  deterministic link-label placement. Labels prefer their route midpoint, then stable
  nearby candidates that avoid solid objects, unrelated routes, and earlier labels, and that
  stay inside the drawn frame; they paint above shapes (with a backing box, bounded wrapping
  and a leader when displaced) while the routes stay below them. Labels never hold the
  pointer. Placement is view-independent, so a given document always labels the same way.
  `head`/`tail`/`line`/`route`/`width` are link-only; the object style block rejects neither
  (they round-trip) but the renderer ignores them there.

## 5. Imports (hybrid reuse, SPEC D1)

```
import Alias as "./relative/path.pcd"
```

* Path: workspace-relative, POSIX separators, must stay inside workspace (`..` may not
  escape root — traversal error).
* The imported file's top-level **objects become referenceable** as `Alias.objectId`.
* Imported objects render ghosted (dashed border, "imported" badge); read-only; link
  endpoints may reference them; flows may include them.
* Import graph must be **acyclic**; missing files are warnings with problem markers,
  not parse errors (diagram still renders).
* What is *not* imported: flows, layout state, styles, links of the imported file (links always
  live in the file that draws them).

## 6. Flows

```
FlowStmt    := "flow" [QuotedName] ["as" Id] "{" FlowHeader? Step* "}"
FlowHeader  := (FlowDescription | FlowFlag)+
FlowDescription := "description" (QuotedText | "{" FlowTextLine+ "}")
FlowTextLine    := "text" QuotedText
FlowFlag    := "presentation"
```

Steps (ordered; each becomes one numbered beat in playback):

```
Step        := IntroStep | MsgStep | ProcessStep | AltStep | ParStep
             | GotoStep | InfoStep | ConclusionStep

IntroStep       := "intro" StepProse
MsgStep         := RefId [":" QuotedLabel] ["flip"]
                     // references one explicitly named top-level link
ProcessStep     := "process" Id [StepProse]
AltStep         := "alt" [QuotedText] "{" (Branch)* "}"
Branch          := QuotedText "{" Step* "}"          // branch label + its steps
ParStep         := "par" [QuotedText] "{" (Lane)* "}"
Lane            := "{" Step* "}"                      // unlabeled parallel lane
GotoStep        := "goto" [Target] ["return" ("end" | "here")]
                   Target := FilePath "#" FlowId      // other file (workspace-relative)
                          | FlowId                    // same file
InfoStep        := "info" StepProse
ConclusionStep  := "conclusion" StepProse

StepProse       := QuotedText                        // one line
                 | "{" TextLine+ "}"                  // one authored line each
TextLine        := "text" QuotedText

StepPresentation := ["presentation" "{" PresentationLine* "}"]   // after any step
PresentationLine := "description" StepProse
                  | "camera" ("auto" | "hold"
                              | "focus" "(" Number "," Number ")" ["zoom" Number])
                  | "duration" Number                              // camera, 0–300 ms
```

Rules:

* **Flow description**: the quoted `description "…"` line and the multiline
  `description { text "…" … }` block provide single-line and multiline authoring
  for one flow attribute. Either may appear at most once and never together
  (duplicate → `E110`); a block without a `text` line is `E119`. Blank lines are
  authored as `text ""` and kept verbatim. Both forms join into the one IR string
  `description`, with newline separators; the canonical printer chooses the block
  only when that string contains a newline. No rendered HTML is stored.
* **Step prose**: a quoted string escapes only `\` and `"`, so it cannot hold a
  line break. Prose that needs one — the flow's own `intro`/`info`/`conclusion`, a
  `process` note, or a step's `presentation { description … }` — uses the block
  form: one `text "…"` line per authored line, with blank lines written as
  `text ""`. It is the same syntax as the flow notes block, and the IR stores the
  joined text in `text` or `description`, never a rendered form. A block without a
  `text` line is `E120`. Printing keeps the compact quoted form for single-line
  prose, so a document that needs no block keeps its canonical bytes, and a
  trailing `delay`/`advance` may follow the block's closing brace.
* **Presentation flag**: a bare `presentation` at the top of a flow body (at most
  once) persists **Show during presentation**. It is distinct from a step's
  `presentation { … }` block, which follows a step on its own line.
* **MsgStep resolution**: `RefId` must name exactly one explicit link id in the
  file. There is no endpoint-pair or positional fallback in authored source. The
  optional step `label` overrides narration for this step only; when absent, the
  connector label is inherited, including an empty label. `flip` plays the step
  reversed (e.g. a response) without altering the underlying link.
* **Connector identity during editing**: the virtual Default flow may use temporary
  `#<index>` references in memory, never in printed PDL. Materialising a custom
  flow assigns stable explicit ids as described in §4. A structured connector-id
  rename rewrites every nested message reference in the same undoable operation;
  deleting a connector removes those message steps without touching other steps.
* `alt` branches are OR; playback offers a chooser (default = first branch; choice is a
  playback-time concern, never stored).
* `par` lanes animate concurrently; visual lane split during those beats.
* `goto` may cross files (imports not required for goto — navigation-only); `return end`
  resumes after the goto step, `return here` at the goto step (default `end`).
* Empty flow, or flow whose every step is unreachable (no intro/msg/process), is a
  validation warning.

* **Presentation metadata (IR v8)**: an optional `presentation { … }` block may follow *any*
  step — including `alt`/`par` after their closing brace. It carries three order-free lines,
  each at most once:

  * `description "…"` — prose for the step (what the presenter narrates). It
    accepts the block form above once it holds more than one line, which is how a
    presenter writes Markdown. The flow itself may carry a matching `description`
    at the top of its body.
  * `camera auto | hold | focus (x, y) [zoom n]` — `auto` is the default when a step has no
    camera at all, `hold` keeps the previous camera, `focus` frames a canvas point
    (`x`, `y` in document units) with an optional `zoom` inside the existing 0.1–4 limits.
  * `duration <ms>` — camera transition time, 0–300 ms. It needs a `camera` line in the
    same block (a duration without one is a syntax error), and it is *separate* from the
    step's `delay <ms>` dwell: dwell is reading time, duration is travel time.

  Absent metadata prints nothing, so a pre-v8 document keeps its canonical form byte for
  byte. The canonical block order is description, camera, duration, regardless of source
  order, and metadata is only ever stored here — never in a UI-only side channel. Camera
  and step descriptions are flow concepts and never appear on layout lines. Mermaid export
  declares them as drops (see MERMAID-MATRIX).

Example (see SPEC §7 for semantics):

```
flow "Happy path" as happy {
  intro "Customer buys a cart"
  L2 : "adds to cart"
  process api "Validates cart"
  alt "payment method" {
    "card"    { L4 : "charge" }
    "invoice" { L5 : "create invoice" }
  }
  par {
    { L3 }
    { L6 : "receipt" }
  }
  info "PCI scope ends at PSP"
  goto refunds
  conclusion "Order stored"
}
```

## 7. Layout, positions, styles

### 7.1 Top-level layout state

Named `view` blocks were removed (IR v11, ADR 0007). One diagram has one layout
state, expressed as top-level statements:

```
LayoutStmt := "layout" ("auto" Dir | "saved")
            | "hide" "tag" Ident                       // repeatable
            | "hide" Id                                 // repeatable (element-level)
            | "position" Id "(" Number "," Number ")"   // saved coords, canvas units
            | "pin" Id                                  // excluded from auto-layout
```

* A file with no layout statements uses implicit auto layout in `LR` direction with
  everything visible. There is no view selector and no view session.
* `layout auto <LR|TB|RL|BT>` is the only source of automatic layout direction;
  there is no separate top-level `direction` statement. The canonical printer
  places the layout section after flows.
* `layout saved` uses the `position` lines; nodes without a position are auto-placed.
* A file that states `position` lines is a saved layout, whether or not it also
  carries the redundant `layout saved` line: the positions are where the author
  put the objects, so no renderer may lay the drawing out again. Only `layout
  auto <dir>` asks for a computed layout over stated positions, and a file with
  no positions at all falls back to the implicit auto `LR` layout. The editor
  canvas, the diagram cards and the CLI renderer read this one rule, so a file
  draws the same everywhere.
* `pin`/`hide`/`hide tag` remain document display state; their UI lives in the
  properties panel and application menu, not a removed view bar.
* Camera state (zoom/scroll) is **never persisted** in PDL (session concern).

**Legacy files.** `view "…" { … }` and `drilldown "…" view <id>` are rejected with
diagnostics E117/E118 — never silently ignored. To convert by hand, delete the
`view` wrapper, move its `layout`/`position`/`pin`/`hide` lines to the top level, and
drop the `view <id>` suffix from any decomposition.

### 7.2 Coordinates

Canvas units: 1 = 1 px at 100% zoom; origin top-left; y grows downward. Auto-layout
(dagre) outputs are written back only when the user explicitly commits layout ("apply
layout to file") — never silently. **Reset diagram layout** clears saved positions
and persists deterministic auto-layout in one undoable command; it is distinct from
**Reset workspace layout**, which only restores panel geometry. Resetting routes never
changes object positions.

Group boundaries are compound layout parents, so a link whose endpoint is a `group`
is drawn from the boundary's computed rectangle but does not steer auto-layout; the
ranks come from the entity links only. Such a document stays valid and renderable.

### 7.3 Inline styles

```
StyleStmt := "style" "{" StyleLine* "}"       // inside an object or link block
StyleLine := fill ColorHex | stroke ColorHex | text ColorHex | icon Ident
           | shape (rect | round | cyl | queue | person | note)
           | head Marker | tail Marker | line (solid | dashed | dotted)
           | route (orthogonal | straight | curved) | width Number
           | sparks Integer | speed Number | technology QuotedText
```

* Colors: `#rgb` / `#rrggbb`. Theme supplies all defaults; `style` is override-only.
* Styles live only inside their owning object/link block. There is no top-level
  `style <id>` statement and no second collection of style targets in the IR.
* Link texture is written `line dashed`, `line solid`, or `line dotted`; the old
  bare `dashed` attribute and persisted dashed boolean are rejected/removed.

## 8. Mermaid import (converter)

Input: `flowchart`/`graph` (mermaid v10 subset) and C4 statements. Converter = pure
function `text → PDL` (+ diagnostics), implemented identically in TS and Go (IR parity,
SPEC §8.2).

**Shape → kind mapping** (documented heuristic; overridable via `--map` flag on
`panelcraft convert`):

| Mermaid shape | PDL kind |
|---|---|
| `id(text)` rounded | component |
| `id[text]` rect | container (level container) / system (level context) |
| `id([text])` stadium | system_ext |
| `id[(text)]` cylinder | datastore |
| `id((text))` circle | person |
| `id>text]` asymmetric | queue |
| `id{text}` rhombus | note (decision) |
| `subgraph` | group (children → `contains`) |

**C4 mapping**: `System(x,…)`→system, `System_Ext`→system_ext, `Person`→person,
`Container*`→container, `Component*`→component, `SystemDb/Queue`→datastore/queue,
`Rel(a,b,"label","tech")`→link (`tech` → link `style` comment property `technology`).
`Show*`, `Update*`, layout/skinparams: ignored with info diagnostics.

Edges: `-->`, `---`, `-.->`, `==>`, labels (`|text|` and `--text-->`), chained
`a --> b --> c` (expanded), `&` multi-endpoints (expanded to pairs).

Everything else (classes, themes, flowcharts-v2 specifics like `&` subgraph links):
warning + skipped, never silent.

**Nested subgraphs.** Mermaid nests subgraphs, and the format nests groups (§3.4),
so nesting is converted in both directions rather than flattened: an inner
`subgraph` becomes a `group` that the outer group `contains`, and export writes
the same shape back. Nesting deeper than the §3.4 limit of 8 levels is refused
with the same diagnostic the format uses, instead of silently collapsing levels.

## 9. Mermaid export (lossy, declared)

`PDL → flowchart <dir>` with:

* Objects → shapes per inverse mapping table; groups → `subgraph`, nested groups →
  nested `subgraph` blocks (§3.4 nesting is representable).
* Links → `-->` with `|label|`; type retained in label prefix when non-`uses`
  (`"requests: POST /checkout"`) — cheap, lossless-enough convention.
* Tags → mermaid `classDef` (one class per tag), applied via `class` statements.
* Fill colors of `style` overrides → `style id fill:#…`.

**Dropped (declared by the spec's import rules):** flows, positions/layout, imports
(exported file is flattened: imported objects inlined and marked via comment `%%
imported from …`), properties, notes detach, icons (built-in and document-declared), endpoint perimeter anchors,
waypoints, overlap overrides, object stacking order, custom shapes, decomposition
links (`drilldown`, §3.2) and embedded source (`source`, §3.3) — mermaid has neither
concept, so both are named in the drop list the export reports. The automatic layout
direction maps to Mermaid's `flowchart <LR|TB|RL|BT>` declaration; it is not a drop.
C4 export mode (`--c4`): emits C4Context/Container statements when kinds fit, else
fallback flowchart.

## 10. Validation rules (semantic pass; `panelcraft validate`)

| Code | Severity | Rule |
|---|---|---|
| P100 | error | duplicate object, link, or flow id |
| P101 | error | link/flow-step endpoint resolves to nothing |
| P102 | error | import cycle |
| P103 | error | import path escapes workspace |
| P104 | error | flow message references a non-existent explicit link id |
| P105 | error | `contains` names an unknown id |
| P106 | error | note `attach` unknown id |
| P200 | warning | missing import file (renderable without it) |
| P201 | warning | orphan object (no links, no flow references) |
| P202 | warning | empty flow / flow without visual steps |
| P204 | info | position overlaps (reported, not fixed) |
| P206 | error | duplicate document icon handle |
| P207 | error | document icon handle collides with a built-in icon |
| P208 | error | icon payload/declaration count over the §3.1 limits |
| P209 | error | icon payload is not valid UTF-8 or fails the SVG allowlist |
| P210 | warning | `icon` name resolves to no built-in and no declared icon |
| P211 | error | two objects in one document claim the same decomposition target |
| P212 | warning | decomposition target file missing (relation and diagram stay usable) |
| P213 | error | decomposition target path escapes the workspace or is not a `.pcd` path |
| P214 | error | decomposition target declares a C4 level the parent kind cannot open (§3.2) |
| P215 | error | this object kind cannot own a subordinate diagram (§3.2) |
| P216 | error | linked decomposition cycle (the chain returns to a file already in the trail) |
| P217 | error | embedded source over the §3.3 limits (64 KiB / 4096 lines / 256 KiB per doc) |
| P218 | error | embedded decomposition over the §3.2 limits (depth 8 / 64 children / 256 KiB) |
| P219 | error | one logical child embedded by two owners |
| P220 | error | embedded decomposition cycle or link back into an embedded ancestor |
| P221 | error | raster payload bytes do not match the declared PNG/JPEG media type |
| P222 | error | a decomposition child could not be read (complete export refuses to continue) |
| P223 | error | a boundary contains itself or repeats one member id (§3.4) |
| P224 | error | an object is a direct member of more than one boundary (§3.4) |
| P225 | error | boundary nesting deeper than 8 levels (§3.4) |
| P226 | error | boundary membership cycle (§3.4) |
| P227 | error | `contains` on a kind that cannot hold members (§3.4) |

Exit codes per SPEC FR-X. All findings carry `line:col` of the offending token.

## 11. Canonical formatting (printer)

* Fixed section order (§2), objects in **first-definition order**, links likewise.
* One attribute per line; 2-space indent per block level.
* Quotes on all strings; every recorded link id is emitted, referenced or not.
* Printer is idempotent: `format(format(x)) == format(x)` — golden-tested.
* Formatter preserves comments by attaching them to the following statement.
* Resource declarations (`icon …`) print **last**, after the layout section, in
  document order, each with `label`, `media`, then its payload lines. Their
  payload characters are never rewritten, so the trailing section is byte-stable.

## 12. Forward compatibility policy

* Unknown top-level statement: parse error (fail fast — version gate protects).
* Unknown *attribute* inside a known block: kept as raw data (`attributes[]` in IR),
  warning P2xx, re-emitted verbatim on print. Minor version bumps add attributes.
* Format minor version (`pcd 1.x`): additive only; `pcd 2` = new major, converter path.

## 13. EBNF (core, informative)

```ebnf
file        = "pcd" version , { stmt } ;
version     = number , [ "." number ] ;
stmt        = meta | import | icon | object | link | flow | layoutstmt ;
meta        = ("title" string) | ("level" ident) | ("theme" ident) ;
import      = "import" ident "as" path ;
icon        = "icon" ident "{" , [ "label" string ] , "media" string ,
              ( { "text" string } | "data" string ) , "}" ;
object      = kind ident , [ string ] , [ "{" , { attr } , "}" ] ;
attr        = ("description" , string) | ("technology" , string) | ("tag" , ident { ident })
            | ("property" , ident , string) | ("contains" , ident { ident })
            | ("attach" , ident) | ("icon" , ident)
            | ("size" , number , number) | ("z" , number)
            | ("drilldown" , string)
            | ("source" , "{" , [ "language" , string ] , { "text" , string } , "}" ) ;
link        = ident , arrow , ident , [ ":" , string ] , [ "as" , ident ] , [ linkblock ] ;
arrow       = [ "<" ] , "-" , [ ident , "-" ] , [ ">" ] ;   (* <-, ->, <->, -type-> *)
flow        = "flow" , [ string ] , [ "as" , ident ] , "{" ,
              [ "description" , string
              | "description" , "{" , { "text" , string } , "}"
              | "presentation" ] ,
              { step } , "}" ;
step        = ( intro | msg | process | alt | par | goto | info | conclusion ) , [ delay ] , [ advance ] ;
msg         = ident , [ ":" , string ] , [ "flip" ] ;
intro       = "intro" , prose ;
delay       = "delay" , number ;   (* per-step dwell in ms, F-18 *)
advance     = "advance" , ( "click" | "end" ) ;  (* click cycles until the next click *)
alt         = "alt" , [ string ] , "{" , { branch } , "}" ;
branch      = string , "{" , { step } , "}" ;
par         = "par" , [ string ] , "{" , { lane } , "}" ;
lane        = "{" , { step } , "}" ;
goto        = "goto" , [ path , "#" ] , ident , [ "return" , ("end"|"here") ] ;
anchor      = "anchor" , ("from" | "to") , number ;   (* normalized 0 <= n < 1 *)
layoutstmt  = ("layout" , ("auto" , ident | "saved"))
            | ("position" , ident , "(" , number , "," , number , ")")
            | ("pin" , ident) | ("hide" , [ "tag" ] , ident) ;
(* IR v10: `drilldown` and `source` are object attributes — see `attr` above. *)
```

(Formal EBNF is the implementation reference; this section is the readable summary.
Where prose and EBNF disagree, prose wins until M1 lands and this doc is regenerated
from the grammar tests.)

---

## 14. Full example (normative sample, corpus seed `corpus/checkout.pcd`)

```
pcd 1.0
title "Checkout"
level container

import common as "../common/actors.pcd"      # provides common.psp

person user "Shopper"
system shop "Webshop" {
  description "Storefront SPA"
  technology "React"
  tag core
  property owner "team-commerce"
}
container api "Checkout API" {
  technology "Go"
  tag core pci
  style { fill #2d6cdf }
}
datastore db "Orders DB" { technology "PostgreSQL" }
queue events "order.events" { technology "Kafka" }
system_ext psp "Payment Provider"            # imported in real files; inlined here
group ctx "Checkout context" { contains api db }

user -> shop : "browses catalog" as L2
shop -requests-> api : "POST /checkout" as L1
api -writes-> db
api -publishes-> events as L3
api -requests-> psp : "charge card" as L4

flow "Happy path" as happy {
  intro "Customer buys a cart"
  L2 : "adds to cart"
  process api "Validates cart"
  alt "payment method" {
    "card"    { L4 : "charge" }
    "invoice" { info "invoicing not in this story" }
  }
  par "fan-out" {
    { L3 : "order created" }
    { process mailx "send receipt" }        # unknown id `mailx` → P101 (kept for corpus test)
  }
  info "PCI scope ends at PSP"
  conclusion "Order stored"
}

layout auto LR
position user (80, 120)
position api (420, 90)
```

> The deliberately broken line (`process mailx`) documents that **semantic** validation
> reports P101 with position while the rest of the file still parses (error isolation);
> lexical/syntax errors abort the parse for that file only.

---

## 15. Errata and frozen-grammar rulings (M1 normative)

Rulings made while implementing M1 (docs/milestones/M1.md D-M1-*). The grammar is
**frozen at pcd/1** as amended here; changes beyond this list require a version bump.

**Lexical**
- E-01 Colors vs comments: `#` followed by exactly 3 or 6 hex digits and a
  delimiter lexes as COLOR; any other `#` starts a comment (§1 now normative).
- E-02 `//` line comments are accepted alongside `# …` (same comment token;
  drivers: SPDX headers on source files and the architecture seeds).
- E-03 Identifiers: `[a-zA-Z][a-zA-Z0-9_-]*`, max 64 chars (§1 said
  lowercase-only; §4's auto link ids are `L<n>`, so uppercase first letters are
  legal). Overlong runs are E102.
- E-04 A trailing same-line comment attaches to the FOLLOWING statement (the
  lexer has no token-boundary lookahead); comments inside blocks accumulate and
  attach to the next parsed statement, never dropped (§6).

**Grammar**
- E-05 Message steps are reference-only (IR v14, ADR 0009): `L1`,
  `L1 : "step label"`, and `L1 : "response" flip`. The link id precedes the optional
  label and `flip`; there is no `as` modifier or second arrow/endpoints in a flow.
- E-06 `goto` requires a target (§6's optional Target was a typo); a quoted
  target must be `"path#flowId"`. `return end` is the default and is not stored.
- E-07 Reversed arrows normalize: `a <- b` stores `from=b, to=a` (plus type);
  the canonical printer always emits `->`. `<->` keeps endpoints, sets
  `bidir: true` (§4).
- E-08 Duplicate meta directives: first wins, warning W100 (§2).
- E-09 Tagged-id lists (`tag`, `contains`) are line-scoped: members must sit on
  the same line as the keyword (§3).
- E-10 Link/flow ids are data: the canonical printer emits `as <id>`
  whenever an id was recorded, including unreferenced link ids — lossless
  round-trip wins over §4's minimal-noise sketch (§1.2).
- E-11 Empty collections (`tags`, `contains`, `waypoints`) vanish in canonical
  IR JSON and print — absent, not `[]` (§11).
- E-12 Fields the parser recorded are emitted even when empty strings
  (`title ""`, `person a ""`, `a -> b : ""`); Go's IR models presence with
  `*string` for exactly those fields (implementation note, D-M1-22).
- E-13 Objects print in block form only when they have content (F-05): the
  grammar makes the block optional (`object = kind ident , [ string ] , [ "{" ,
  { attr } , "}" ]`), so an attribute-less object prints as `person a "A"` and
  a `{}` style block parses to "no style" and is omitted (§3, §11).
- E-14 Nesting limit: 32 levels, deeper = E112 (§6).
- E-14a Icon payload syntax (§3.1): `E114` = the `data` string is not canonical
  Base64; `E115` = the `media` string names a type this version cannot draw.
  Both abort the file: the declaration could never be rendered, and re-printing
  it would emit a file the app refuses to load.
- E-15 Syntax errors (E100–E120) abort the whole file (doc = null + diagnostics);
  semantic findings never abort (§10, §14 sample).

**Validation**
- E-16 P104 requires the message's explicit link id to exist; endpoint-pair and
  positional fallback were removed in IR v14. P106 applies to any object used as
  `attach` target. P201 counts links and flow
  references only (attached notes still warn — accepted). P202 "visual" steps =
  msg/process/alt/par/goto. Severity split (§10) gates the CLI exit code:
  **exit 1 only for error-severity findings**; warnings/info never fail
  (`panelcraft validate docs/architecture` stays exit 0 with P201 warnings).
- E-17 Unknown block attribute: kept as raw data, warning **P205** (§12 said
  "P2xx"; the assigned code is P205).
- E-18 Import rules: P102 cycle (error), P103 workspace-escaping path (error),
  P200 missing file (warning, still renderable) — traversal is injected via an
  ImportSource so pure validation stays IO-free (§5, §10).

**Canonical IR JSON**
- E-19 Key order is fixed (TS builder order = Go struct field order); empty
  arrays omitted; `true`-only booleans (`bidir`, `flip`); 2-space
  indent + trailing newline; no HTML escaping in `<`, `>`, `&` (§11).

- E-26 Step prose blocks: `intro`, `info`, `conclusion`, a `process`
  note and a step's `presentation { description … }` accept the flow-notes block
  form, so multiline Markdown no longer needs an escape sequence. Single-line
  prose keeps the quoted form and its canonical bytes; a block with no `text` line
  is `E120`. The IR stores the joined text in the existing `text`/`description`
  string, so no field was added and old documents round-trip unchanged.

- E-25 Flow notes (IR v14): the quoted `description "…"` and block
  `description { text "…" … }` forms both populate one `description` string; block
  lines join with `\n`, and `descriptionLines` no longer exists. An empty block is
  E119. The optional bare `presentation` flag stores the **Show during presentation**
  setting. Description and flag are flow attributes printed before steps.
  The supported Markdown is a local typed subset — headings, bold, italic, inline
  code, bullet and numbered lists and links — parsed once and reused by the
  presentation aside and the `.md` export; raw HTML is text, images are unsupported,
  and only http(s), mailto and relative URLs become links. Exported notes headings
  are nested one level below a single-flow heading (`#`) and two below the
  all-flows flow heading (`##`).

- E-27 Single-owner DSL (IR v14, ADR 0009): automatic layout direction is owned
  solely by `layout auto <LR|TB|RL|BT>` (implicit `LR` when absent); top-level
  `direction` and top-level `style <id>` are rejected. Styles remain inline on their
  object/link, link labels remain in the link header, and `line dashed|solid|dotted`
  replaces the bare `dashed` line and boolean. Message steps reference explicit link
  ids and no longer carry endpoint pairs. These are breaking grammar and IR changes,
  not compatibility aliases.

**Import converters (§8)**
- E-20 Converters are best-effort and never silent: presentation directives →
  M100 (info), unknown/unsupported lines → M200 (warning); full mapping table in
  docs/milestones/M1.md D-M1-21. Mermaid `---` prints as `->` (plain) —
  undirectedness is not representable in the IR (accepted approximation).

**Tooling**
- E-21 `panelcraft validate` exit codes: 0 = no error-severity findings, 1 =
  ≥1 error finding or parse abort, 2 = usage error. PATH: files or directories
  (a directory globs `*.pcd`, non-recursive, sorted). `validate --json` emits
  `{files,errors,warnings,infos}`.

**Decomposition and source (IR v10)**
- E-22 `drilldown` is written `drilldown "<path>"`, one per object; the target path
  is a quoted string (a path, not an identifier). A legacy `view <ident>` suffix is
  rejected with E118. The canonical printer emits the line after `size`/`z` and before
  the object's `style` block.
- E-23 A `source` block holds `language "…"` at most once and any number of `text
  "…"` lines in document order (one per source line). No `text` line is `E116`
  (nothing to show, and the printed file would lose the block); any other line
  inside the block is `E.unexpected`, like every other known block. The IR keeps the
  lines separately (`source.lines`) so a reader never re-splits on `\n`.
- E-24 `drilldown`/`source` are object attributes, so they inherit §12: unknown
  attributes still become raw data, and the two new ones are never silently
  downgraded to it. Diagnostics P211–P220 and P222 are semantic (§10) and therefore never
  abort a parse.

**Resources and containers (IR v16)**
- E-28 Payload forms (§3.1): an SVG declaration carries one or more `text`
  lines, a raster (PNG/JPEG) exactly one `data` line; a declaration with both
  or neither is `E121`, and a media type outside the three is `E115`. `text`
  lines join with `\n`, so a source ending in a newline prints a trailing
  `text ""` and stays byte-stable. A legacy `data` SVG payload is decoded on
  load and normalised to `text`: printing an old file migrates it, and every
  later round-trip is stable. A PNG/JPEG payload whose bytes do not start with
  that format's signature is `P221` (semantic — the file still parses and the
  object still draws a broken-resource placeholder).
- E-29 Resource section order (§2, §11): `icon` statements print after the
  layout section. The parser still accepts them anywhere, because the section
  order is a printer rule, not a grammar rule; a file with icons in the middle
  parses and is rewritten to the canonical trailing position.
- E-30 Nested groups (§3.4): `P105` now means only “`contains` names no
  object”; self/duplicate membership is `P223`, multi-parent `P224`, depth over
  8 levels `P225`, cycles `P226`. One parent projection is shared by validation,
  layout, properties and canvas, so a document with two claiming groups reports
  `P224` instead of resolving through map overwrite order.
- E-31 Stacking commands (§3): the four ordering commands operate on visual
  order and renumber explicit `z` values to consecutive integers before they
  would leave the safe-integer range. This is a runtime rule, not a grammar
  change — the file still holds plain `z <int>` lines.
