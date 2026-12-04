# Diagram browser and canvas adoption UX

**Status:** requirements and format/interaction contracts ratified (Goal 0 complete); implementation goals 1–12 still pending
**Purpose:** durable requirements and TODO for the next work session. This file is a
backlog specification, not evidence that the behavior already exists.
**Execution plan:** [Goal-ready implementation plan](UX-ADOPTION-IMPLEMENTATION-PLAN.md)
**Evidence log:** [Milestone log](milestones/UX-ADOPTION.md)

## 1. Product intent

Reduce the distance between the reference diagramming experience and PanelCraft without
copying its navigation chrome or adding network services. The four original goals are:

1. separate diagram management with visual previews;
2. make flows around a selected object immediately visible;
3. make pasted/imported icons easy to use and safe to embed in a `.pcd` file;
4. keep menus small while adding practical drawing and ordering commands.

The later container review adds first-class nesting, automatic membership, and explicit
ordering controls. The container reference is a subdued rounded boundary behind fully
readable children and connectors, with its name at the upper left and containment context
kept secondary.

## 2. Agreed UX contract

### 2.1 Diagram browser

- The application opens on a separate **Diagrams** home with diagram preview cards.
- A drawing has a clear **Back to diagrams** action.
- The home provides direct **New**, **Import**, **Open**, and search actions.
- Returning to the browser and reopening a drawing must not discard its editor state:
  selection, viewport, open tabs, code caret, and undo history remain available.
- Do not copy the reference product's large navigation sidebar, collaboration controls,
  avatars, comments, sharing controls, or duplicate pinned/recent sections.
- The existing Files panel remains useful for quick switching until the browser workflow
  is proven; removing it is a separate decision.
- Preview generation is local and read-only. Invalid files get an explicit preview
  placeholder rather than disappearing or preventing other cards from opening.

### 2.2 Selection-driven connection emphasis

- Selecting an object starts emphasis immediately; no Play command is required.
- Every incoming and outgoing connection of the selected object animates at the same time.
- Each connection retains its own configured speed, spark count, direction, and
  bidirectional behavior.
- Ordinary connector direction is the document's `from` to `to` direction. A flow step's
  `flip` belongs to that flow step and is not a property of the underlying connector.
- Emphasis repeats while the object remains selected. Changing or clearing the selection
  stops the previous emphasis session before starting the next one.
- This is a selection-local preview, not flow playback: no step badges, narration, flow
  selection, automatic camera movement, or document edits.
- Unrelated diagram content remains readable; selection emphasis does not apply the
  playback step's global fading.
- With reduced motion requested, retain static connection emphasis and suppress travel.

### 2.3 Pasted and imported resources

- Accept SVG, PNG with transparency, and JPEG through an easy paste/import workflow.
- Store sanitized SVG as SVG text, not as Base64.
- Store PNG and JPEG bytes as canonical Base64 with an explicit media type.
- Pasting an image for a selected object creates a unique resource handle, adds the
  resource declaration, and assigns that handle to the object in one undoable operation.
- The icon picker/import surface supports the same formats. Ordinary CodeMirror paste and
  PanelCraft's copied-object paste must not be intercepted as icon imports.
- Resource declarations are distinct `icon` blocks and print at the **end of the file**,
  after objects, links, flows, and layout. Older files with declarations elsewhere remain
  readable and acquire canonical ordering when printed.
- The code view folds or elides resource payloads without changing their stored value.
  Normal copy retains the real file; a separate **Copy structure without resources**
  action uses the parsed document rather than regular-expression stripping.
- A missing, undecodable, or unsafe referenced resource renders a broken-image-like
  placeholder. The reference and document remain intact, and the problem is available as
  a diagnostic. No external image request or silent built-in substitution is allowed.
- SVG sanitization remains mandatory on both ingest and render. Raster import validates
  the actual bytes and decoded image rather than trusting a filename or supplied MIME type.
- Resource size/count limits must cover raster bytes and decoded dimensions as well as the
  existing SVG limits. No remote persistence, CDN, or new runtime origin is introduced.

The exact payload keyword and IR representation are format-design work. They must preserve
existing Base64 SVG files while making new SVG imports text-based.

### 2.4 Containers and membership

- The group tool supports dragging a rectangle over existing elements, similar to the
  selection tool. Releasing creates the boundary and includes fully enclosed elements.
- **Full enclosure is the membership rule.** Partial overlap alone never adds membership.
- Creating or moving an element inside a container assigns the logical container.
- Creating, moving, or resizing containers and their members reconciles affected
  memberships at gesture commit, not on every pointer-move document write.
- Nested containers are supported. The direct parent is the smallest enclosing eligible
  container; this prevents an outer container from also claiming every descendant directly.
- Membership reconciliation must be deterministic, acyclic, and independent of pointer
  direction. Equal-area ties need a stable document-order rule.
- A prospective parent may be highlighted during a gesture, but `.pcd` membership changes
  once on commit. Geometry, membership, and automatic ordering form one undo operation.
- Moving an element fully outside its container removes that automatic membership on the
  move commit. Moving it back inside restores membership.
- Manual **Contained by** edits remain group-owned `contains` changes. They are not a second
  child-owned field. A later geometry edit of that object or container may recalculate its
  automatic membership; no hidden exclusion flag is introduced.
- Properties exposes **Contained by** for an object, including **None**, change, and remove
  actions. A selected container also exposes its direct members.
- New boundaries paint behind their contents. Nested boundaries paint behind their direct
  child boundaries while keeping every child readable.
- Visual target: low-contrast rounded boundary, upper-left title, full-contrast children,
  legible internal and cross-boundary connectors. Nested-parent context is secondary to
  the diagram content.

### 2.5 Ordering commands and menu budget

- Provide **Bring to front**, **Bring forward**, **Send backward**, and **Send to back**.
- Commands are available both in Properties and in the object context menu.
- Keep the four commands together under the existing **Arrange** context submenu and an
  **Arrange** Properties section rather than adding four top-level application commands.
- Keep numeric stacking order as an advanced control.
- Each command is one undo step and preserves the relative order of unaffected objects.
- Links retain their existing paint rule below objects; these commands order objects.

### 2.6 Ratified interaction contracts

These were decided in Goal 0 so that no later goal has to invent a user-visible rule.
They are requirements, not shipped behavior.

**Keyboard and focus — Diagrams home**

- Opening the app or pressing **Back to diagrams** puts focus on the home's search field.
There is no new global shortcut for Back: it lives in the header and in the existing
application-menu workspace section, so Tab reaches it and no existing shortcut is stolen.
- Tab order on the home is: header actions → search field → New/Import → cards in visual
order. Cards form one composite widget: arrow keys move between cards, `Home`/`End` jump to
the first/last card, `Enter` or `Space` opens the focused card.
- Each card exposes an accessible name of "<diagram name>, <path>, <state>", states being
loading, ready, or invalid. An invalid card is still focusable and its reason is announced.
- Returning with **Back to diagrams** restores focus to the card that opened the drawing. If
that card no longer exists (file deleted or renamed), focus goes to the search field instead.
- Opening a drawing moves focus to the editor's canvas region so the existing canvas keys
(`1`–`9`, arrows, Space-drag, `F`) work without an extra click.

**Keyboard and focus — containers and membership**

- The group tool keeps its palette key and quick placement, so a group can be placed with the
keyboard alone; drag-to-draw is the pointer equivalent, not the only path.
- `Escape` cancels an armed tool or an in-flight boundary drag without touching the document.
- **Contained by** and the member list are ordinary form controls: reachable by Tab, changed with
the arrow keys, committed on change; each commit is one undo step and focus stays on the
control that was used.

**Keyboard and focus — ordering commands**

- The four ordering commands have no global shortcut. They are reached through the canvas
context menu's Arrange group (menu key or right-click, arrows and `Enter` as today) and the
Properties Arrange section, because they act on a selection and the reference experience
exposes them contextually. This keeps the shortcut budget untouched.

**Image paste context**

- An image on the clipboard is imported only when the **canvas** has focus and exactly one
object is selected. Code-editor paste, multi-selection, no selection, links-only selection,
and dialogs keep their current behavior; an image pasted into code stays text (or nothing).
- A rejected paste (permission denied, empty clipboard, unsupported format, oversized image,
decoder failure) leaves the document unchanged and reports the reason without a modal.

**Resource source in the code view**

- Payload lines are folded, not elided: selection, normal copy, search and Format always see
the real bytes. **Copy structure without resources** is a separate command that prints the
parsed document without its `icon` declarations.

## 3. Current-state impact already established

### Workspace and shell

- `AppHeader.tsx` already has a compact header; the hamburger contains workspace commands.
- `FileTree.tsx` supports file operations but has no previews or separate diagram home.
- `workspace.ts` exposes reusable tree/file/open/create/import operations.
- The workspace node model has no viewed/edited timestamps; recent-file behavior is not
  part of this request.
- `cliRender.ts` demonstrates parser/layout/render reuse but is not a card-grid API: it
  creates CLI-specific roots and changes global theme state.

### Flow and animation

- `FlowAnimator` already accepts beats containing multiple links and iterates them
  concurrently, including speed, spark count, flip-resolved endpoints, and bidirectional
  travel. Selection emphasis needs a local multi-link beat/session, not a second spark
  engine.
- Existing animation is finite and tied to a playback beat. Selection emphasis therefore
  needs explicit repeat and cancellation lifetime handling.
- Existing reduced-motion behavior provides static end states and no WAAPI travel.
- Current flow highlighting is flow-step to canvas. Canvas object selection does not yet
  create this all-incident-connections preview.

### Resources

- `iconIngest.ts`, `iconOps.ts`, `useProjectIcons.ts`, and `IconPicker.tsx` already provide
  SVG ingest, sanitization, document operations, undo/code synchronization, and management.
- Current SVG declarations require canonical Base64 and only `image/svg+xml`; SVG text and
  raster media require parser, IR, renderer, CLI, and documentation changes.
- TypeScript and Go printers currently place icons after imports and before objects. Both
  must move them after layout together, with corpus/parity fixtures regenerated.
- Current unresolved/unsafe project icons draw as nothing. The requested broken-image
  placeholder changes that behavior; `P210` and the existing unknown-handle picker label
  can inform the diagnostic without blocking the whole drawing.

### Containers and ordering

- Objects already have optional numeric `z`; equal values retain document order.
- Membership is group-owned `contains`; validation currently rejects nested groups as
  `P105` because version 1 explicitly supports flat groups only.
- `CanvasController.addObject` places a default-sized object. Dragging a new group boundary
  is new interaction behavior.
- Drag and resize currently change geometry and routes, not geometric containment.
- Properties exposes numeric stacking order under Advanced, but no front/back commands or
  membership editor.
- The context menu intentionally excludes ordering commands today. Its documentation test
  and user guide must be updated with the new command contract, not treated as failures to
  suppress.

## 4. Implementation sequence

The [goal-ready implementation plan](UX-ADOPTION-IMPLEMENTATION-PLAN.md) is the authoritative
breakdown of dependencies, module ownership, test slices, completion criteria, and machine
gates. The phases below remain the product-level summary.

### Phase 0 — specification and compatibility

- [x] Approve this backlog as a milestone/work package before implementation — recorded in
      [the milestone log](milestones/UX-ADOPTION.md).
- [x] Amend the project-icon ADR for SVG text, raster resources, trailing declarations, and
      broken-resource rendering ([ADR-0006](adr/0006-document-scoped-icons.md)).
- [x] Specify the resource payload grammar, IR version, backwards compatibility, security
      limits, and structure-only copy behavior in `FILE-FORMAT.md` §3.1 (errata E-28/E-29).
- [x] Specify nested-group invariants and deterministic containment reconciliation
      (`FILE-FORMAT.md` §3.4, errata E-30). Remove the flat-group restriction and define Mermaid
      import/export behavior for nesting (§8, §9).
- [x] Ratify keyboard, focus, paste-context and ordering-command contracts (§2.6 above,
      `FILE-FORMAT.md` §3 ordering rules).
- [ ] `USER-GUIDE.md` describes each behavior **when the goal that ships it lands** (Goals 5,
      7, 8, 10, 11 and 12 name the sections). Writing it earlier would document behavior the
      application does not have.

### Phase 1 — format and pure operations first

- [ ] Implement resource and nested-group changes in TypeScript parser/IR/printer and Go
      parser/IR/printer as one parity change.
- [ ] Add pure ordering and membership operations with tests for nesting, cycles, unknown
      members, full enclosure, equal-area ties, and undoable document updates.
- [ ] Regenerate corpus and parity fixtures through the acceptance scripts; never hand-edit
      generated IR goldens.

### Phase 2 — diagram browser

- [ ] Add the initial Diagrams home, preview cards, direct actions, and Back to diagrams.
- [ ] Extract a read-only preview rendering path; lazy-render visible cards and cache by
      file content, theme, and size.
- [ ] Preserve editor sessions across home/editor navigation.

### Phase 3 — resources and icon paste

- [ ] Add SVG/PNG/JPEG clipboard and file ingest, payload validation, unique handles, and
      atomic resource-plus-assignment commits.
- [ ] Render local SVG/raster data and broken-resource placeholders in canvas and exports.
- [ ] Print resources after layout; add payload folding/elision and parser-driven structure
      copy.

### Phase 4 — selection emphasis

- [ ] Derive all incident links for a single selected object and map their persisted speed,
      spark count, direction, and bidirectional settings into one local emphasis session.
- [ ] Add repeat, replacement, cancellation, and document-change cleanup without touching
      playback transport, camera, code, or selection state.
- [ ] Provide reduced-motion static emphasis.

### Phase 5 — containers and ordering UX

- [ ] Add drag-to-draw boundaries, prospective-parent feedback, nested membership
      reconciliation, and automatic boundary ordering.
- [ ] Add the Properties membership editor and four ordering commands.
- [ ] Add the context-menu Arrange entries and update the intentional menu tests/docs.

## 5. Acceptance evidence required for every UI phase

- [ ] Unit tests exercise the new behavior before the implementation fix/feature is marked
      complete; TypeScript and Go format parity remains green.
- [ ] Playwright covers the real paste, selection, navigation, drawing, nesting, membership,
      ordering, undo/redo, and broken-resource paths.
- [ ] Verify incoming/outgoing concurrency and each connection's speed, sparks, direction,
      and bidirectional behavior with deterministic animation evidence.
- [ ] Verify reduced motion, keyboard operation, focus restoration, narrow viewports, and
      accessibility scans.
- [ ] Capture and review light/dark screenshots against `STYLE-GUIDE.md`, including the
      subdued nested container treatment and diagram preview cards.
- [ ] Prove static and direct-directory sessions make no workspace network requests and no
      imported image can fetch an external resource.
- [ ] Run `npm run check`, `npx vitest run`, `npx playwright test`, `go test ./...`,
      `bash scripts/check-docs.sh`, and `bash scripts/check-repo-clean.sh --worktree`.
- [ ] Record actual command output and screenshot-review results in the eventual milestone
      log. No checkbox above is completion evidence by itself.

## 6. Completion and archival

- Keep this file as the active TODO while any part of the workstream remains unfinished.
  Check an item only with its actual test, parity, screenshot-review, or other cited
  evidence.
- When implementation completes, update the normative and user-facing documentation in the
  same workstream: `SPEC.md`, `FILE-FORMAT.md`, affected ADRs, `USER-GUIDE.md`,
  `CHANGELOG.md`, the milestone log, and any architecture/workspace documentation affected
  by the change.
- Archive the completed implementation plan under `docs/archive/` rather than leaving a
  finished plan presented as pending work. Update every link to its new location.
- Remove completed items from the open backlog in `SPEC.md`; retain only genuinely open
  follow-ups there. The milestone and archived plan retain the completed history and its
  verification evidence.
- Do not archive this file while unchecked work remains. A partial release updates the
  relevant documentation and leaves the remaining TODO visible here.

## 7. Resume point

Requirements clarification is complete, including full enclosure, nested containers, and
selection-triggered animation. The current application was previously built and selected
shell, flow-highlighting, and icon-manager Playwright scenarios passed. Those baseline
checks do not verify any requirement in this proposed update.

Next action, when implementation is requested: approve and start Goal 0 in the linked
implementation plan, then proceed through its dependency graph with evidence recorded here.
