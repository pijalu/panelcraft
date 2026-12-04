# ARCHITECTURE — PanelCraft

Skeleton (M0). Details evolve per milestone; module diagrams live as `.pcd`
files in [docs/architecture/](architecture/README.md) — written in PanelCraft
itself (SPEC §14), marked *unvalidated* until M1 parser lands
(`panelcraft validate docs/architecture` becomes a CI gate in M1).

## System shape

Client-only web UI (vite + Preact + TS strict) + single Go binary. The SPA is the
product; the Go binary embeds the built SPA (`go:embed web/dist`) and serves it
(`panelcraft serve`), plus CLI verbs (validate/convert/render, M1+). Static and
unconfigured serving keep all workspace state in the browser. Explicit local filesystem or
Git mode adds a same-origin persistence API; no third-party origin receives workspace data.

## Package map

| Package | Role | Depends on |
|---|---|---|
| `web/src/engine/model` | IR types + operations, semantic validation | — (pure) |
| `web/src/engine/format` | PDL lexer/parser/printer, mermaid converters | model |
| `web/src/engine/render` | SVG scene graph renderer, hit-testing | model |
| `web/src/engine/layout` | deterministic dagre auto-layout, including compound C4 boundaries | model |
| `web/src/engine/flows` | flow step machine | model |
| `web/src/engine/anim` | animation plan builder, reduced-motion | flows |
| `web/src/workspace` | virtual FS, ZIP, IndexedDB/HTTP/directory storage adapters, optional Git history, undo | model |
| `web/src/ui` | Preact components, panels, dialogs | engine + workspace via ports |
| `web/src/ui/diagrams` | Diagrams home: card catalogue, lazy preview cache, view/session rule | engine (preview, format) + workspace via ports |
| `web/src/engine/preview` | read-only document preview port: PDL → self-contained SVG, cancellable, no global theme or DOM state | model, format, layout, render, canvas controller, workspace (read-only) |
| `web/src/cliRender` | storage-free browser entry for standalone SVG/PNG rendering; delegates to `engine/preview` | engine + preview |
| `cmd/panelcraft` | CLI entry (serve/validate/convert/render/version) | internal/*, web |
| `internal/server` | embedded SPA HTTP shell (CSP, fallback, read-only /files/*, optional workspace API) | web (dist), storage |
| `internal/storage` | confined filesystem/Git stores, optimistic revisions and local history | go-git |
| `internal/ir` | Go IR codec (M1) | — |
| `internal/pdl` | Go PDL parser/printer (M1, mirrors TS) | ir |
| `internal/render` | loopback-only chromedp headless render | server (serves embedded CLI entry) |
| `testdata/corpus` | golden corpus shared by TS + Go tests | — |

## Ports rule (SOLID, agents.md)

Engine and workspace never import `ui` or browser globals directly — they
depend on interfaces ("ports"): `LayoutEngine`, `Storage`, `Clock`,
`AnimPlayer`, `DocumentPreviewRenderer`. UI composes concrete adapters; tests
substitute fakes (in-memory storage, fake-indexeddb, deterministic clock). This
keeps `engine/*` pure and corpus-parity testable on both TS and Go sides.

`AnimPlayer` is deliberately stateless on the adapter side: it hands back a handle per
animation and keeps no registry, so pausing, resuming, settling or cancelling reaches
exactly the animations whose handles the caller holds. Each animator paints into a layer
it owns — the flow animator's layers carry a channel identity — and the app wires one
player per channel (beat playback, camera glide), so a transport control for one channel
can never freeze, settle or delete another's work.

Selection emphasis is a third owner on the same rule. `SelectionEmphasis`
(`web/src/ui/selectionEmphasis.ts`) holds a `FlowAnimator` of its own — separate channel,
separate layer, separate handle set and separate loops — and paints one container per
incident connector, so two parallel connectors (or two speeds) never coordinate through
shared state. It owns no dim or emphasis classes: those stay with playback, which is why two
owners can no longer fight over one class attribute. The projection that decides what to animate
(`incidentLinks`) is pure, takes the document and one object id, and is tested without a DOM.

`engine/preview` is the one engine package that composes the canvas controller, much
as `cliRender` did before it: a scene has to be serialized into SVG by the same
renderer the editor uses, or a preview would not look like the file. It stays
read-only — no undo, no persistence, no flows — and it is the only place outside
the editor that serializes a document.

### One parent projection and one resource resolution

Membership is decided in one place. `engine/model/parents.ts` answers "who contains
whom" from the document, and validation, automatic layout, the Properties panel and the
canvas operations all read that answer instead of each rebuilding their own; the draw,
move, resize and manual-edit paths feed it through `containment.ts`
(`containmentCandidates`, `reconcileContainment`), and `stackingOps.ts` owns the four
ordering commands. Because the operations are pure and shared, the canvas, the CLI
renderer and the tests cannot disagree about which boundary owns an object or what
"bring to front" means.

Resources have one resolution too. `workspace/imageIngest.ts` sniffs the bytes of
whatever was pasted or imported (the declared type is not trusted), `ui/rasterDecoder.ts` is
the one place a browser decode happens, and `engine/render/resourceResolver.ts` maps a
document handle to a drawable payload or a typed broken result — for the canvas, the picker
thumbnail, both browser exports and the CLI placeholder alike. Nothing in that path
fetches: a resource is bytes in the file, so a document draws the same with the network
cut.

### Workspace persistence adapters

`WorkspaceManager` and `Autosaver` depend on the snapshot-oriented `StoragePort`;
they do not select IndexedDB, HTTP, memory, or browser-directory implementations.
`web/src/workspace/store/selection.ts` composes startup storage: only the served
`<meta name="panelcraft-storage" content="filesystem">` or `content="git"` selects
the HTTP adapter. Static hosting performs no API discovery. The directory picker is
a separate, capability-gated user action and a cancelled or failed load leaves the
current backend intact.

The Go `storage.Store` port supplies load, compare-and-save, and clear operations.
The filesystem implementation owns canonical root confinement, depth limits, hidden
metadata, and ordinary-file reconciliation. HTTP maps its errors to transport statuses
and carries strong revisions in `ETag`/`If-Match`; transport policy never leaks into
the store. The local Git backend composes filesystem storage and implements the same port,
while history uses the separate `VersionStore` interface for list/show/restore.
Non-Git stores need no history methods; TypeScript exposes the matching optional
`StoragePort.versions` capability.

Server mutations are confined to loopback, same-origin requests. JSON plus a
non-simple request header prevents cross-origin form writes; responses are `no-store`
and the service worker bypasses the workspace API. External edits produce conflicts,
not silent overwrites. Multi-file reconciliation is not a transaction and the design
does not claim multi-user collaboration.

## Diagrams home and the editor session

`web/src/ui/diagrams/` holds the browser and the session rule around it.

- **Two views, one mounted editor.** `DiagramsLayer` renders the editor surface and,
  in front of it, the home. Showing the home does not unmount the editor: it is hidden
  with `visibility` (so its layout box, and the canvas's measured size, are unchanged) and
  marked `inert` (so keyboard and assistive technology stay on the home). Selection,
  viewport, tabs, the code caret, CodeMirror's undo history and the canvas undo stack are
  therefore preserved by *not* tearing the editor down — a snapshot/restore round trip
  cannot preserve an undo stack, only the visible parts of a session.
- **The same rule for the canvas.** A hidden editor measures the same size, so returning
  to it never re-fits a 0×0 canvas; while it is hidden its subtree pauses animations and
  accepts no input.
- **Startup.** `viewRoute.initialView` decides: a presentation fragment (`#present=…`)
  boots into the editor because the link names a flow; every other load — including a
  restored workspace — starts on the home.
- **Cards.** `catalog.ts` lists the drawings and gives each a content key (source plus the
  files it imports); `previewStore.ts` keys pictures by that content key, theme and frame
  size, renders them one at a time through the `DocumentPreviewRenderer` port, and keeps a
  bounded LRU. `useInView.ts` gates the first request on proximity to the viewport.

## Data flow (one file, end to end)

```
.pcd text ──parse──► IR ──validate──► IR (P1xx/P2xx diagnostics)
    ▲                     │
    │ print (canonical)   ├──► render (SVG scene graph)
    │                     ├──► layout (auto-layout positions)
    │                     └──► flows/anim (step plans)
 workspace (virtual FS) ── persist ──► StoragePort (IndexedDB / same-origin API / directory)
```

Go mirrors the `text ⇄ IR` leg exactly (`internal/pdl` + `internal/ir`),
enforced byte-parity on the shared golden corpus from M1 (CI gate). The Go
Mermaid converters emit canonical PDL directly. For CLI rendering, the binary
serves the embedded `?cli-render=1` entry on an ephemeral loopback listener;
that entry receives source through the browser adapter, never opens a workspace,
and returns sanitized SVG or a Chrome PNG screenshot.

## Deployment topologies

1. **Static SPA** — `web/dist` on any file server / GitHub Pages (FR-H);
   asset-origin scan + network-blocked e2e prove self-containment. The
   service worker (`web/src/sw.ts`, emitted by the vite build) precaches the
   shell — the SPA boots offline (N8); user data stays in IndexedDB, never in
   the SW.
2. **Single binary, browser storage** — `panelcraft serve` embeds `web/dist`; strict CSP,
   SPA fallback and optional read-only `/files/*`. With no `-local`, there is no workspace
   API and persistence remains IndexedDB. Version stamped at link time
   (`-ldflags -X main.version`); release matrix linux/darwin/windows × amd64/arm64
   (CGO off, `scripts/release.sh`).
3. **Single binary, local filesystem** — `panelcraft serve -local DIR` advertises and
   serves the confined workspace API on loopback. `-storage-type filesystem` is the
   default; `filestorage` is an alias. `-depth N` limits visible descendants. This mode
   writes real UTF-8 files and `.panelcraft/workspace.json`, preserving `.git`, hidden
   metadata, out-of-depth content, binary files, and non-regular files.
4. **Single binary, local Git** — `-storage-type git` opens or initializes a standalone
   non-bare repository at exactly `DIR` and composes the filesystem store. Content changes
   create commits with the configured author; metadata-only saves do not. History preview
   reads commit objects, while restore reconciles files and creates a forward commit.
   Externally staged paths and merges block mutation. No Git executable, hook, credential,
   remote, or network operation is involved; bare and linked-worktree repositories are
   unsupported, and Git history does not preserve empty directories.
5. **Direct browser directory** — supporting browsers offer **Open local folder…** after
   an explicit user gesture. The directory adapter reconciles the same workspace snapshot
   without HTTP or a server. Handles last for the session; static hosting and IndexedDB
   remain available on unsupported browsers.

## Security posture (SPEC N6, M7-WP4)

- Strict CSP on `serve` (no inline eval in the app), no telemetry.
- Exported SVG passes a DOM-prune sanitizer (script/foreignObject/iframe
  elements + `on*` / `javascript:` / `srcdoc` attributes removed, then
  re-serialized); the fuzz suite (`sanitize.fuzz.test.ts`) replays 500+
  hostile-label pipelines and 13 raw adversarial cases against it.
- CLI/workspace import paths cannot escape the workspace root (`P103`,
  `filepath.Rel` guard); `/files/*` rejects traversal (tested).
- Local filesystem storage uses a canonical root and rejects symlink escapes,
  reserved metadata, out-of-depth paths, binary/non-UTF-8 documents and non-regular
  files. Git revisions combine HEAD with the filesystem content hash; staged external
  changes and merges in progress block mutation. Writable serving is rejected on
  non-loopback addresses until authentication
  and authorization exist. Strong `If-Match` revisions protect external edits.
- The a11y gate (`e2e/m7-a11y.spec.ts`) runs axe WCAG 2.1 A/AA over the shell
  and dialogs in both themes.
