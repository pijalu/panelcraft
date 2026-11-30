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

### Flow-animation line runs ahead of the spark

Observed:

- During flow animation, a blue line is drawn ahead of the moving spark instead
  of behind it. The trail animation in `web/src/engine/anim/engine.ts` uses the
  same connector path and travel timing as the spark, so their relative position
  must be checked in the browser rather than inferred from their keyframes alone.

Expected:

- The spark leads throughout connector travel. The visible blue segment remains
  behind it as a tail, with no blue line visible on the untravelled path ahead of
  the spark.
- Every spark gets its own synchronized tail on every one-way and bidirectional
  leg. Each tail uses its spark's stagger, route direction and leg timing, reverses
  with that spark between legs, and never appears on the path ahead. The separate
  no-token `trail-fade` illustration remains unchanged.
- Moving sparks and their tails disappear cleanly at arrival; the existing settled
  arrival token remains. Reduced-motion playback stays static.

Fix plan and test approach:

1. Present flow steps with staggered sparks and bidirectional travel. Capture the
   failing forward, reversed and inter-leg frames in the interactive
   shell/filmstrip.
2. Add regression tests that pair every spark with its own trail and sample the
   visible trail endpoints at several instants on every leg. Prove that each trail
   occupies only the path its spark already travelled, including after reversal,
   and that staggered trails never share another spark's timing. Cover arrival,
   the settled end state and cleanup.
3. Create trails per spark and drive their dash keyframes from the same pass
   geometry and timing as that spark, so each leading endpoint follows its spark
   while its trailing endpoint remains behind it. Do not change the shared beat
   timing, arrival-token behavior or reduced-motion behavior.
4. Run the focused animation unit tests and the relevant Playwright flow spec.
   Run `npm run build` before browser validation, capture light and dark travel
   and settled frames, review them against `docs/STYLE-GUIDE.md`, then run
   `npm run check` and record the actual results.

### Blinking text cursor in presentation view

Observed:

- A text cursor blinks in the presentation view even though that view is for
  presenting the diagram rather than editing text.

Expected:

- No blinking text caret is visible anywhere in the read-only presentation view.
  Normal text-entry caret behavior returns after leaving presentation mode.

Fix plan and test approach:

1. Enter presentation view from a freshly loaded diagram, record the blinking
   caret in a capture or filmstrip, and inspect the focused element and computed
   caret styles to identify its source.
2. Add a Playwright regression test that enters presentation mode and verifies
   that no editable element retains a visible caret, including after canvas
   clicks and presentation navigation.
3. Make the smallest change that suppresses or removes the editing caret only in
   presentation mode without disabling presentation controls, keyboard
   navigation, or editing after exit.
4. Run the focused presentation Playwright spec against a fresh `npm run build`.
   Capture light and dark presentation frames, verify keyboard controls and
   editing after exit, review the captures against `docs/STYLE-GUIDE.md`, then
   run `npm run check` and record the actual results.

### Flow steps duplicate connector definitions

Observed:

- A connector is fully declared at the top level, but a flow message step must
  repeat its endpoints and may repeat its arrow, type and label before naming the
  same connector with `as`:

  ```pcd
  pcd 1.0

  person o1 "Person Grub"
  container o2 "Container 2"

  o1 -uses-> o2 : "Magic" as l3 {
    style {
      head diamond
      route curved
    }
  }

  flow "Custom flow" as flow1 {
    o1 -> o2 as l3 presentation {
      description "This is where magic happen"
    }
  }

  position o1 (72, 88)
  position o2 (184, 296)
  ```

- `docs/FILE-FORMAT.md` currently defines this duplicate form as `MsgStep`.
  The TypeScript and Go IRs also retain `from`, `to`, `label` and `linkRef` on a
  message step, although the referenced top-level link already owns the relation.
  These copies can disagree and make link editing and flow resolution needlessly
  complicated.

Expected:

- A flow message step identifies an existing named connector directly instead of
  declaring the relation again. For example:

  ```text
  flow "Custom flow" as flow1 {
    l3 presentation {
      description "This is where magic happen"
    }
  }
  ```

- The referenced link is the single source of truth for endpoints, arrow type,
  default label, heads and style. An optional step-specific label override remains
  available when the narration must differ from the connector's default label;
  omitting it inherits the connector label rather than copying it. A step-level
  `flip` reverses playback, and presentation metadata, dwell and advance behavior
  remain independent.
- Adding an anonymous connector to a custom flow auto-assigns a collision-free,
  stable id and writes that id to both the connector and the flow reference. The id
  survives rerenders, save/reload and undo/redo; it is not recomputed from endpoint
  positions or array order. Parallel connectors therefore stay unambiguous, with
  no endpoint-pair fallback.
- Review the surrounding DSL for the same over-design pattern: duplicate fields,
  fallback identity rules and alternate syntaxes that can disagree. Implement all
  justified simplifications in this same coordinated breaking-change pass. Prefer
  one canonical representation over retaining redundant forms; backward
  compatibility is explicitly not required, so do not preserve the old arrow-form
  message step or other superseded forms solely as legacy aliases.

Fix plan and test approach:

1. Parse the example and record the duplicated message-step IR. Audit the complete
   DSL and its flow, link, inspector, workspace-edit and Mermaid conversion paths
   for copied relation data, fallback resolution rules and alternate forms without
   distinct behavior. Turn each justified simplification into an explicit grammar
   and ownership rule with regression coverage in this same change.
2. Specify reference-only message steps, optional step-label overrides, explicit
   reverse playback, stable id assignment for anonymous links, and rename/delete
   reference maintenance. Do not reintroduce endpoint copies as a compatibility or
   anonymous-link fallback.
3. Add failing TypeScript and Go tests for reference-only parsing, canonical
   printing, IR serialization, missing-link diagnostics, label inheritance and
   overrides, reversed playback, parallel links and renamed endpoints. Add UI
   coverage proving that adding an anonymous connector assigns one stable id,
   creating or editing a flow writes only the reference and optional override,
   and playback resolves the current link definition. Add equivalent focused
   coverage for every other DSL simplification selected by the audit.
4. Implement the coordinated redesign across both parsers and printers, IR types
   and serializers, validation, flow planning, inspectors and workspace
   operations, Mermaid conversion, `docs/FILE-FORMAT.md`, examples and the shared
   corpus. Regenerate rather than hand-edit corpus goldens; remove superseded
   grammar and resolution paths instead of maintaining compatibility aliases.
5. Run the focused TypeScript and Go format/flow tests, regenerate the corpus with
   `node scripts/corpus-accept.mjs`, and run `bash scripts/check-docs.sh`,
   `npm run check`, the full unit suites and Go quality commands separately.
   Build and run the flow-editing and presentation Playwright specs, inspect the
   resulting source and browser output, and record the actual results before
   archiving this item.

### Step explanation creates a titled white column instead of a popup

Observed:

- The supplied presentation capture
  `/Users/muaddib/Library/Caches/goa/images/goa-image-1719051258.png` shows a
  visible **Step explanation** heading and separator above the authored Markdown.
  These add a second, redundant title before the content's own **Why** and **How**
  headings.
- The same capture shows a large white area continuing below the explanation
  card, making the presentation look as though it has a white side column rather
  than a compact popup over the drawing.
- `web/src/ui/PresentDock.tsx` renders the visible heading explicitly.
  `web/src/ui/app.css` gives the step explanation a fixed panel and reserves up to
  360 px of canvas width through `.has-step-explanation .canvas-wrap`; the layout
  therefore treats the explanation as a column even though its card ends after
  the content.

Expected:

- No visible **Step explanation** title or title separator is rendered. The
  authored Markdown begins directly inside the popup; a nonvisual accessible
  label remains available to assistive technology.
- The explanation is a compact, non-modal popup sized to its content, using the
  existing theme surface, border and shadow tokens. The canvas remains visible
  around and below it, with no full-height or otherwise blank white column.
- The floating card has an accessible close control. Closing it reveals an
  accessible **Show step explanation** reopen control in the presentation dock;
  reopening restores the card without changing the canvas. Dismissal applies only
  to the current step, so navigating to another step with an explanation shows
  that step's card. Closing with the keyboard returns focus to the reopen control.
- Showing, dismissing or reopening the explanation does not reserve canvas width,
  shrink the diagram or trigger a column-based camera refit. The card stays inside
  wide and narrow viewports and does not cover the presentation transport. It has
  no modal backdrop or focus trap and does not steal focus when a step opens it.
- Light and dark themes have equivalent geometry and legible contrast. Long
  explanations scroll inside the popup rather than recreating a page-height
  column.

Fix plan and test approach:

1. Reproduce the supplied state in presentation mode. Record the visible heading,
   explanation bounds, canvas margins and camera geometry before changing the
   layout, and compare the result with the supplied capture.
2. Add component regression tests proving that no visible **Step explanation**
   heading is emitted while the explanation keeps an accessible name, and that
   close/reopen controls work by pointer and keyboard with correct focus return.
   Add a Playwright regression proving that closing and reopening the explanation
   leaves canvas width and framing unchanged and paints no blank column.
3. Remove the redundant visible heading and replace only the step-explanation
   column/reserved-space CSS with compact popup positioning and sizing. Add
   per-step dismissal and the dock's reopen control, resetting dismissal when the
   step changes. Remove the explanation-only refit coupling; leave the separate
   flow notes panel and other transport behavior unchanged unless a directly
   related defect is reproduced and added to this plan.
4. Extend browser coverage for short and long Markdown, wide and narrow
   viewports, light and dark themes, popup/transport collision, close/reopen,
   dismissal reset on navigation and clean disappearance after presentation exit.
5. Run the focused component tests, `npm run check` and `npm run build`, then run
   the step-explanation and presentation-layout Playwright specs against that
   fresh build. Capture and review before/after light and dark filmstrips against
   `docs/STYLE-GUIDE.md`, verify the actual terminal output, and record the
   results before archiving this item.

### Extensible drawing styles with built-in and uploaded choices

Observed:

- Drawings currently have one technical visual treatment. There is no user-facing
  drawing-style registry or selector for alternative renderings such as a cartoon
  treatment with hand-drawn boxes, and no way to upload an additional style.
- Existing light/dark color themes and per-object or per-link style properties do
  not provide an extensible rendering style for the drawing as a whole.

Expected:

- The app includes a default drawing-style set with at least:
  - **Technical** — the current precise rendering, preserved as the default.
  - **Cartoon** — visibly hand-drawn boxes, with a coherent treatment for the
    other drawing primitives rather than a box-only effect that leaves the rest
    of the diagram visually unchanged.
- A keyboard-accessible drawing-style selector lists built-in and uploaded styles
  with clear names and useful previews. Applying a style updates the drawing
  without changing diagram semantics, object positions, connector geometry,
  selection behavior or hit targets.
- The selected style is part of the diagram's `.pcd` source through an optional
  top-level declaration, for example `drawingStyle cartoon`; it is not merely a
  workspace preference. Choosing a style updates the source through the normal
  undoable editing path so the choice travels with the diagram code.
- If the source contains no drawing-style declaration, no style is imposed or
  automatically inserted. The diagram keeps the current unstyled/Technical
  rendering, the selector reports that no explicit style was chosen, and loading,
  editing or saving the file does not add a declaration on its own.
- If a declared custom style definition is unavailable, retain its identifier in
  the source and show a non-destructive warning. Do not silently select or write a
  replacement style; any Technical fallback used to keep canvas and exports
  usable must be identified as a fallback rather than as the diagram's choice.
- Drawing style is independent of light/dark color theme and does not replace
  existing object and link properties. Hand-drawn output is deterministic: the
  same diagram and style produce the same paths across rerenders, pan/zoom and
  export, with no random jitter or animation.
- Additional styles can be registered without adding style-specific conditionals
  throughout the renderer. Users upload a versioned, declarative **JSON** package
  into a browser-local application style registry, after which it appears in the
  same selector and persists across reloads. The `.pcd` stores only the style id;
  custom definitions are shared and installed as separate JSON packages, not
  embedded in diagram source or implicitly included in workspace ZIP files.
- Upload validation covers malformed content, unsupported schema versions,
  duplicate or invalid identifiers, excessive sizes and unsafe values. Failures
  explain the problem without replacing the active style or partially installing
  a package.
- Uploaded styles are data, never executable JavaScript. They cannot inject HTML,
  run scripts, load remote assets, bypass SVG sanitization or make runtime network
  requests. Built-in styles and their assets are bundled with the app.
- Canvas and presentation resolve styles from the bundled and browser-local
  registries. SVG/PNG/CLI behavior uses the same resolution rules; CLI rendering
  of a custom id requires an explicitly supplied JSON package. An absent
  declaration is valid and needs no diagnostic; a missing custom definition
  preserves the id and produces the agreed warning plus labelled Technical
  fallback rather than silently exporting a different selected style.

Fix plan and test approach:

1. Inventory the scene renderer, export paths, presentation renderer, source
   editing and CLI render pipeline. Specify the optional `.pcd` declaration and IR
   field, rendering-style port, versioned JSON schema, browser-local application
   registry, separately shared package behavior, missing-definition fallback and
   security limits before implementation; keep this separate from the light/dark
   theme mechanism.
2. Define the initial registry with Technical and Cartoon. Specify which shape,
   connector, marker, label and fill primitives a style may customize and use a
   stable diagram-derived seed for hand-drawn variation. Any new dependency needs
   an architecture decision record before it is introduced.
3. Add failing TypeScript and Go tests for parsing, printing and serializing the
   optional declaration, including unchanged round-trips when it is absent and
   preservation of an unavailable custom identifier. Add renderer tests for the
   default registry, Technical compatibility, deterministic Cartoon output and
   style switching without model or hit-geometry changes. Add UI tests proving
   that selection writes the declaration, no selection is invented when it is
   absent, and uploaded styles appear after reload. Add invalid and adversarial
   upload cases and assertions that no style load can execute code or request an
   external resource.
4. Land the format change atomically across both parsers and printers, IR types
   and serializers, validation, documentation and regenerated corpus fixtures.
   Implement the renderer port and built-in styles, then connect the selector to
   the normal source-edit/undo path and add transactional JSON validation and the
   persistent browser-local registry. Apply the same resolved style to canvas,
   presentation and export paths; add and document the CLI option for explicitly
   supplying a custom JSON package instead of silently substituting Technical.
5. Add unit/component coverage and browser journeys for built-in selection,
   upload, reload, invalid upload recovery, missing custom styles and export.
   Verify every object shape, connectors and labels at several zoom levels, plus
   selection/editing, flow presentation, keyboard access and reduced motion.
6. Run `npm run check`, focused and full unit tests, `npm run test:perf` and the
   Go render/tests separately. Build before Playwright, run style, export,
   accessibility, self-containment and network-blocked browser coverage, and
   capture Technical and Cartoon filmstrips in light and dark themes.
7. Review captures against `docs/STYLE-GUIDE.md`, including deterministic end
   states and contrast, update the relevant format/architecture/user documentation
   and record actual validation results before archiving this item.

Closed items live in [docs/archive/](docs/archive/).
