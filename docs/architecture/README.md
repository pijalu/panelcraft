# PanelCraft architecture workspace (PDL)

This directory is PanelCraft's **own architecture documentation**, authored in
PanelCraft's native format (PDL, `.pcd`) — dogfooding rule, SPEC §14 and
agents.md ground rule 7.

## Files

| File | Shows |
|---|---|
| `overview.pcd` | Deployment topology: SPA, browser storage, GitHub Pages, Go binary + headless Chrome; "Docs self-hosting" flow |
| `modules.pcd` | Web module graph: engine/workspace/ui packages with dependency directions (ports rule) |

## Status: validated

Both files are grammar-valid PDL and machine-checked on every run:
`go run ./cmd/panelcraft validate docs/architecture` reports 0 errors, and
`go test ./internal/pdl` parses each file as a seed. A copy of each file also lives in
`testdata/corpus/` (`docs-overview`, `docs-modules`) as a frozen TS⇄Go parity seed — those
copies are snapshots, so a diagram may move ahead of its seed, but it must never stop
parsing. Fix a diagram the moment a change makes one of them stale; they are documentation,
not fixtures to match.

## Rules for contributors

* Architecture diagrams live **only** here, in `.pcd` — no ASCII/mermaid art in Markdown.
* Prose stays Markdown; normative content never lives in a picture alone.
* Keep files grammar-valid; they are corpus seeds — a broken doc file breaks CI from M1.
