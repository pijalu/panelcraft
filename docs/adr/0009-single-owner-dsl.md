<!-- SPDX-License-Identifier: GPL-3.0-only -->
# ADR 0009: give relation, layout, style, and prose state one owner

Status: accepted for the coordinated draft-format revision requested in `bugs.md`.
This is a deliberately breaking grammar and IR cleanup, not a compatibility alias
layer. The implementation, documentation, examples, and shared TypeScript/Go
corpus land together.

## Context

The draft PDL grew several ways to spell or store the same fact. The most serious
case is a flow message step: it repeats a connector's endpoints and may repeat
its label while also naming that connector with `as`. The TypeScript and Go IRs
store both copies, playback falls back to a direction-insensitive endpoint-pair
lookup, and parallel anonymous links need positional references. Similar
duplication exists in layout direction, style placement, line texture, flow
notes, and link labels.

Before this decision, `testdata/corpus/checkout/canonical.ir.json` recorded a
message with `from`, `to`, `label`, and `linkRef` even though the referenced link
already owned all four relation facts. A second message had only the repeated
pair and no durable identity at all.

## Decisions

The following are the selected simplifications from the complete grammar audit.
Each removes competing semantic state or a parser-only alias; none is retained
under a legacy spelling.

### 1. A message step is only a connector reference

`MsgStep := RefId [":" QuotedLabel] ["flip"]` replaces the arrow-form message
statement. `linkRef` is required in the message-step IR; `from` and `to` are
removed. The top-level link alone owns endpoints, type, direction, default label,
heads, routing, tags, and style. The step's optional `label` is an override only:
absence inherits, including when the inherited value is empty; an authored empty
override remains empty. `flip` affects playback only. Step descriptions, camera,
dwell, and advance remain step-owned metadata.

There is no endpoint-pair resolution fallback and no printed positional reference.
A missing or duplicate link id is a validation error. Parallel links are selected
only by their explicit ids.

Anonymous links remain valid outside custom flows. The live, unpersisted Default
flow may use an in-memory `#<index>` target because it has no source
representation. Materialising or extending a custom flow allocates `L<n>` from
the first unused positive number, writes that id to the link, and writes the same
id to every materialised step. Once written, the id is data: rerendering, reload,
undo, and redo never recalculate it from endpoints or array order. Structured
rename/delete document operations update or remove every nested step reference
in the same undoable transition.

### 2. Layout direction has one field and one statement

`layout auto <LR|TB|RL|BT>` owns automatic layout direction. The separate
`direction <dir>` meta statement and `Doc.direction`/`Doc.Direction` IR field are
removed. With no directive, implicit automatic layout uses `LR`; `layout saved`
continues to use the auto direction only when an operation explicitly needs one.
Mermaid import writes the canonical layout directive rather than a second meta
field.

### 3. An object or link owns its complete style block

The top-level `style <target> { ... }` statement and `Doc.styles` IR collection
are removed. Style is authored inside the owning object or link block, where the
canvas and workspace editors already write it. This removes the former conflict
in which top-level and inline fill values could disagree and different exporters
could choose different winners. Icon usage, rename, and removal inspect the one
remaining inline location. Validation rule P203 and its top-level-style path are
removed with the statement.

### 4. Line texture has one canonical representation

The bare `dashed` style line and `StyleBlock.dashed`/`StyleBlock.Dashed` IR field
are removed. `line dashed` is the sole spelling; `line solid` and `line dotted`
remain values of the same field. The canvas may flatten this value for its
renderer, but parsing, serialisation, Mermaid conversion, and document merging
never create a second persisted boolean. The redundant connector checkbox is
removed in favour of the existing line-texture picker; the object checkbox writes
the same canonical field.

### 5. A link label has one source location

The link header `: "label"` is the only label spelling. The parser-only block
`label "..."` alternative is removed. It had no multiline or presentation
behaviour distinct from the header and could overwrite it silently.

### 6. Flow notes have one IR value

`Flow.description` is the only notes field in both IRs; `descriptionLines` is
removed. Quoted source stores one line, while `description { text "..." ... }`
stores multiline Markdown. Both parse into the same string, with newline
separators, and the canonical printer chooses the block only when the value
contains a newline. This is the same ownership rule already used by step prose.
The two source forms are not legacy aliases: the block supplies readable
multiline authoring that a quoted string deliberately does not provide.

## Audit decisions that do not justify removal

* `#` and `//` comments remain equivalent lexical forms: the latter is required
  for the repository's SPDX source headers and architecture corpus seeds.
* Top-level `a <- b` remains an authoring convenience and normalises immediately
  to one directed link. Unlike the removed message form, it cannot create a
  second relation or disagree with another stored value. Bidirectional links
  have distinct behaviour.
* A sub-diagram is embedded in the element that owns it ([ADR 0010](0010-sub-diagram-is-embedded.md));
  the earlier two-form `drilldown` this section protected is gone. Import aliases, local
  object ids, and icon handles have separate, validated namespaces; their resolution is not
  a connector-identity fallback.
* Inline and block step prose remain because multiline Markdown is distinct
  behaviour, and both already share one IR string and a canonical printer.
* Optional titles, names, ids, and explicit enum defaults are not duplicated
  semantic state. Flow title fallback in display code is a presentation label,
  not a substitute connector identity. Positional recovery for embedded-document
  navigation is UI routing state, not a second PDL relation.
* Tags, properties, contains lists, waypoints, anchors, stacking, sparks,
  presentation metadata, `alt`, `par`, and `goto` each have one semantic owner;
  no further alternate form without distinct behaviour was found.

## Consequences

The IR version advances from 13 to 14. Old arrow-form messages, `direction`
metadata, top-level style statements, bare `dashed`, and link-block labels fail
as superseded syntax instead of round-tripping through compatibility branches.
Corpus inputs are rewritten to the canonical forms and their IR goldens are
regenerated with the repository tool, never edited by hand. TypeScript and Go
parsers, printers, serializers, and validators must remain byte-for-byte in
parity. Browser coverage must prove id allocation plus label override survival
through source editing, undo/redo, and reload.
