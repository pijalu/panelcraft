// SPDX-License-Identifier: GPL-3.0-only

package pdl

// PDL parser (M1-WP7 port of TS parser.ts) — recursive descent per
// FILE-FORMAT §13. Policy (§2/§10): a syntax error aborts the file (doc=nil +
// diagnostics); semantic problems defer to Validate (P-codes).
import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/pijalu/panelcraft/internal/ir"
)

var (
	kinds = map[string]bool{
		"person": true, "system": true, "system_ext": true, "container": true,
		"component": true, "datastore": true, "queue": true, "group": true, "note": true,
	}
	dirs        = map[string]bool{"LR": true, "TB": true, "RL": true, "BT": true}
	metaLevels  = map[string]bool{"context": true, "container": true, "component": true, "deployment": true}
	themes      = map[string]bool{"light": true, "dark": true}
	stepKws     = map[string]bool{"intro": true, "process": true, "alt": true, "par": true, "goto": true, "info": true, "conclusion": true}
	reFullIdent = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9_-]{0,63}$`)
)

const maxDepth = 32

// Embedded decomposition documents may nest at most eight levels deep.
const maxEmbedDepth = 8

// UX08-WP11 camera bounds (IR v8): the canvas zoom limits, ms ≤ 300.
const (
	cameraZoomMin = 0.1
	cameraZoomMax = 4.0
	cameraMsMax   = 300.0
)

// presentationKeys are the accepted block keys (order-free, at most once).
var presentationKeys = map[string]bool{"description": true, "camera": true, "duration": true}

// abort carries a syntax error out of the recursion (§2: aborts the file).
type abort struct{ d Diagnostic }

type parser struct {
	src        string
	toks       []Token
	i          int
	pending    []string // comments awaiting the next statement
	diags      []Diagnostic
	titleSet   *bool // TS `??=` semantics, scoped to one document
	embedDepth int
}

// tokPos converts a token position to an IR Pos.
func tokPos(t Token) ir.Pos { return ir.Pos{Line: t.Line, Col: t.Col} }

func (p *parser) fail(t Token, code, msg string) {
	panic(abort{d: diag(code, msg, t.Line, t.Col)})
}

func (p *parser) peek() Token {
	idx := p.i
	if idx > len(p.toks)-1 {
		idx = len(p.toks) - 1
	}
	return p.toks[idx]
}

func (p *parser) next() Token {
	t := p.peek()
	if p.i < len(p.toks)-1 {
		p.i++
	}
	return t
}

// lastLine is the line of the last consumed token. A step body may end in a
// text block, so a trailing `delay`/`advance` follows its closing brace rather
// than the line the step started on.
func (p *parser) lastLine() int {
	idx := p.i - 1
	if idx < 0 {
		idx = 0
	}
	return p.toks[idx].Line
}

func (p *parser) expect(typ TokenType, text string) Token {
	t := p.next()
	if t.Type != typ || (text != "" && t.Text != text) {
		want := text
		if want == "" {
			want = string(typ)
		}
		got := t.Text
		if got == "" {
			got = string(t.Type)
		}
		p.fail(t, ErrUnexpected, fmt.Sprintf("expected %s, got '%s'", want, got))
	}
	return t
}

func (p *parser) takeComments() []string {
	c := p.pending
	p.pending = nil
	return c
}

// skipComments: comments never drop — they accumulate and attach to the next
// statement that takes them.
func (p *parser) skipComments() {
	for p.peek().Type == TokComment {
		p.pending = append(p.pending, p.next().Text)
	}
}

func (p *parser) takeDocComments(doc *ir.Doc) {
	c := p.takeComments()
	if len(c) > 0 && doc.Comments == nil {
		doc.Comments = c
	}
}

func (p *parser) num(t Token) float64 {
	if t.Type != TokNumber {
		p.fail(t, ErrUnexpected, fmt.Sprintf("expected number, got '%s'", orType(t)))
	}
	v, err := strconv.ParseFloat(t.Text, 64)
	if err != nil {
		p.fail(t, ErrUnexpected, fmt.Sprintf("expected number, got '%s'", t.Text))
	}
	return v
}

func orType(t Token) string {
	if t.Text != "" {
		return t.Text
	}
	return string(t.Type)
}

// captureRaw consumes tokens through end of line; returns the raw source slice.
func (p *parser) captureRaw(first Token) string {
	last := first
	for p.peek().Type != TokEOF && p.peek().Line == first.Line {
		last = p.next()
	}
	return strings.TrimSpace(p.src[first.Start:last.End])
}

func (p *parser) expectClose(t0 Token, what string) {
	if p.peek().Type == TokEOF {
		p.fail(t0, ErrUnclosedBlock, fmt.Sprintf("unclosed %s block", what))
	}
	p.expect(TokPunct, "}")
}

// ---- file ------------------------------------------------------------------

func (p *parser) parseFile() *ir.Doc {
	return p.parseDoc(false, Token{})
}

// parseDoc parses one document from the current token position. Nested
// embedded documents share the token stream so positions stay file-relative.
func (p *parser) parseDoc(nested bool, open Token) *ir.Doc {
	previous := p.titleSet
	set := false
	p.titleSet = &set
	defer func() { p.titleSet = previous }()
	p.skipComments()
	first := p.peek()
	if first.Type != TokIdent || first.Text != "pcd" {
		p.fail(first, ErrInvalidVersion, `missing "pcd <version>" magic line`)
	}
	p.next()
	ver := p.expect(TokNumber, "")
	major, _ := strconv.Atoi(strings.SplitN(ver.Text, ".", 2)[0])
	if major > 1 {
		p.fail(ver, ErrInvalidVersion, fmt.Sprintf("unsupported major version %d", major))
	}
	doc := &ir.Doc{IRVersion: ir.IRVersion, FormatVersion: ver.Text}
	// Pre-magic comments are doc-level (D-M1-2): the magic line is canonical first.
	if lead := p.takeComments(); len(lead) > 0 {
		doc.Comments = lead
	}
	p.statementLoop(doc, nested, open)
	return doc
}

func (p *parser) statementLoop(doc *ir.Doc, nested bool, open Token) {
	for {
		p.skipComments()
		t := p.peek()
		if nested && t.Type == TokPunct && t.Text == "}" {
			p.expectClose(open, "embedded document")
			return
		}
		if t.Type == TokEOF {
			if nested {
				p.fail(open, ErrUnclosedBlock, "unclosed embedded document")
			}
			return
		}
		if t.Type != TokIdent {
			p.fail(t, ErrUnknownTopLevel, fmt.Sprintf("unknown top-level statement '%s'", orType(t)))
		}
		if t.Text == "pcd" {
			p.fail(t, ErrUnexpected, "duplicate magic line")
		}
		p.statement(doc)
	}
}

// statement dispatches one top-level statement (kind idents and links fall
// through the default arm).
func (p *parser) statement(doc *ir.Doc) {
	t := p.peek()
	switch t.Text {
	case "title":
		p.next()
		p.takeDocComments(doc)
		if !*p.titleSet {
			v := p.str()
			doc.Title = &v
			*p.titleSet = true
		} else {
			_ = p.str() // first title wins (D-M1: `??=` keeps the first)
		}
	case "level", "theme":
		p.next()
		p.takeDocComments(doc)
		p.parseMeta(doc, t.Text)
	case "drawingStyle":
		p.next()
		p.takeDocComments(doc)
		value := p.ident()
		if doc.DrawingStyle == "" {
			doc.DrawingStyle = value
		} else {
			p.diags = append(p.diags, diagSev(WDuplicateMeta,
				"duplicate drawingStyle directive (first kept)", t.Line, t.Col, SevWarning))
		}
	case "import":
		doc.Imports = append(doc.Imports, p.parseImport())
	case "icon":
		doc.Icons = append(doc.Icons, p.parseIcon())
	case "flow":
		doc.Flows = append(doc.Flows, p.parseFlow())
	case "view":
		p.fail(t, ErrLegacyView, "named view blocks are no longer supported; move layout/position/pin/hide lines to the top level")
	case "layout", "position", "pin", "hide":
		p.parseLayoutStmt(t.Text, doc)
	case "direction":
		p.fail(t, ErrUnexpected, "direction is no longer supported; use layout auto <dir>")
	case "style":
		p.fail(t, ErrUnexpected, "style is no longer supported; use an inline object/link style block")
	default:
		if kinds[t.Text] {
			doc.Objects = append(doc.Objects, p.parseObject())
			return
		}
		doc.Links = append(doc.Links, p.parseLink())
	}
}

func (p *parser) str() string {
	return p.expect(TokString, "").Value
}

func (p *parser) parseMeta(doc *ir.Doc, key string) {
	allowed := metaLevels
	if key == "theme" {
		allowed = themes
	}
	p.metaEnum(doc, key, p.next(), allowed)
}

func (p *parser) metaEnum(doc *ir.Doc, key string, t Token, allowed map[string]bool) {
	if t.Type != TokIdent || !allowed[t.Text] {
		p.fail(t, ErrUnexpected, fmt.Sprintf("invalid %s value '%s'", key, t.Text))
	}
	var dup bool
	switch key {
	case "level":
		dup = doc.Level != ""
		if !dup {
			doc.Level = t.Text
		}
	case "theme":
		dup = doc.Theme != ""
		if !dup {
			doc.Theme = t.Text
		}
	}
	if dup {
		p.diags = append(p.diags, diagSev(WDuplicateMeta,
			fmt.Sprintf("duplicate %s directive (first kept)", key), t.Line, t.Col, SevWarning))
	}
}

// ---- import / object --------------------------------------------------------

func (p *parser) parseImport() ir.ImportStmt {
	t0 := p.next()
	comments := p.takeComments()
	alias := p.ident()
	p.expect(TokIdent, "as")
	path := p.expect(TokString, "").Value
	return ir.ImportStmt{Alias: alias, Path: path, Comments: comments, Pos: tokPos(t0)}
}

// parseIcon reads a document icon declaration (§3.1): the payload form (one or
// more `text` lines for SVG source, one `data` line for rasters and legacy SVG)
// and the media type are syntax, not semantics — a declaration that carries both
// or neither form, an unreadable Base64 payload or a media type this build cannot
// draw can never be rendered, so it aborts the file like any other grammar error.
func (p *parser) parseIcon() ir.IconDecl {
	t0 := p.next()
	comments := p.takeComments()
	id := p.ident()
	pos := tokPos(t0)
	var label, mediaType, data *string
	var lines []string
	seen := map[string]bool{}
	p.expect(TokPunct, "{")
	for {
		p.skipComments()
		t := p.peek()
		if t.Type == TokEOF {
			p.fail(t0, ErrUnclosedBlock, "unclosed icon block")
		}
		if t.Type == TokPunct && t.Text == "}" {
			p.next()
			break
		}
		kw := p.expect(TokIdent, "")
		switch kw.Text {
		case "label":
			p.once(seen, kw, "label")
			v := p.str()
			label = &v
		case "media":
			p.once(seen, kw, "media")
			v := p.str()
			mediaType = &v
		case "text":
			// `text` repeats: one quoted line per SVG source line.
			lines = append(lines, p.str())
		case "data":
			p.once(seen, kw, "data")
			v := p.str()
			data = &v
		default:
			p.fail(kw, ErrUnexpected, fmt.Sprintf("unknown icon line '%s'", kw.Text))
		}
	}
	if mediaType == nil {
		p.fail(t0, ErrUnexpected, "icon declaration requires a media line")
	}
	supported := false
	for _, mt := range ir.IconMediaTypes {
		if mt == *mediaType {
			supported = true
		}
	}
	if !supported {
		p.fail(t0, ErrInvalidIconMedia, fmt.Sprintf("unsupported icon media type '%s'", *mediaType))
	}
	decl := ir.IconDecl{ID: id, Label: label, MediaType: *mediaType, Comments: comments, Pos: pos}
	p.iconPayload(t0, &decl, lines, data)
	return decl
}

// iconPayload enforces exactly one payload form (E121) and normalises a legacy
// Base64 SVG payload to source text, so printing migrates the file. A payload
// that is not UTF-8 text cannot be normalised without corrupting it, so it stays
// as Base64 and is reported by validation (P209).
func (p *parser) iconPayload(t0 Token, decl *ir.IconDecl, lines []string, data *string) {
	hasText := len(lines) > 0
	hasData := data != nil
	if hasText == hasData {
		if hasText {
			p.fail(t0, ErrIconPayloadForm, "icon declaration cannot carry both text and data payloads")
		}
		p.fail(t0, ErrIconPayloadForm, "icon declaration requires text (SVG) or data (raster/legacy SVG) payload lines")
	}
	if hasText {
		if decl.MediaType != "image/svg+xml" {
			p.fail(t0, ErrIconPayloadForm, "text payload lines require media \"image/svg+xml\"")
		}
		svg := strings.Join(lines, "\n")
		decl.SVG = &svg
		return
	}
	if !ir.IsCanonicalBase64(*data) {
		p.fail(t0, ErrInvalidIconData, "icon data must be canonical Base64 (standard alphabet, padding, no whitespace)")
	}
	if decl.MediaType == "image/svg+xml" {
		if svg := ir.DecodeIconSvg(*data); svg != nil {
			decl.SVG = svg
			return
		}
	}
	decl.Data = data
}

func (p *parser) parseObject() ir.Obj {
	t0 := p.next()
	comments := p.takeComments()
	o := ir.Obj{Kind: t0.Text, ID: p.ident(), Pos: tokPos(t0)}
	if p.peek().Type == TokString {
		v := p.next().Value
		o.Name = &v
	}
	if p.peek().Type == TokPunct && p.peek().Text == "{" {
		p.next()
		p.objectBlock(&o, t0)
	}
	o.Comments = comments
	return o
}

func (p *parser) objectBlock(o *ir.Obj, t0 Token) {
	seen := map[string]bool{}
	for {
		p.skipComments()
		if p.peek().Type == TokEOF {
			p.fail(t0, ErrUnclosedBlock, "unclosed object block")
		}
		if p.peek().Type == TokPunct && p.peek().Text == "}" {
			p.next()
			return
		}
		t := p.expect(TokIdent, "")
		if p.objectAttr(o, seen, t0, t) || p.hierarchyAttr(o, seen, t) {
			continue
		}
		o.Attributes = append(o.Attributes, ir.RawAttr{Raw: p.captureRaw(t), Pos: tokPos(t)})
	}
}

// objectAttr handles one known object attribute; false = unknown (raw attr).
func (p *parser) objectAttr(o *ir.Obj, seen map[string]bool, t0, t Token) bool {
	switch t.Text {
	case "description":
		p.once(seen, t, "description")
		v := p.str()
		o.Description = &v
	case "technology":
		p.once(seen, t, "technology")
		v := p.str()
		o.Technology = &v
	case "tag":
		o.Tags = append(o.Tags, p.identList()...)
	case "property":
		key := p.ident()
		value := p.str()
		o.Properties = append(o.Properties, ir.Property{Key: key, Value: value})
	case "contains":
		p.once(seen, t, "contains")
		o.Contains = p.identList()
	case "attach":
		p.once(seen, t, "attach")
		o.Attach = p.refID()
	case "icon":
		p.once(seen, t, "icon")
		o.Icon = p.ident()
	case "size":
		p.once(seen, t, "size")
		w := p.num(p.expect(TokNumber, ""))
		h := p.num(p.expect(TokNumber, ""))
		if w <= 0 || h <= 0 {
			p.fail(t, ErrUnexpected, "size must be positive")
		}
		o.Size = &ir.ObjSize{W: w, H: h}
	case "style":
		p.once(seen, t, "style")
		o.Style = p.parseStyleBlock(t0, "object")
	case "z":
		p.once(seen, t, "z")
		z := p.num(p.expect(TokNumber, ""))
		// CX-03 parity with the TS parser: safe integers only, explicit 0 kept.
		if z != math.Trunc(z) || math.Abs(z) > 9007199254740991 {
			p.fail(t, ErrUnexpected, "z must be an integer")
		}
		o.Z = &z
	default:
		return false
	}
	return true
}

// hierarchyAttr handles the IR v10 decomposition and source attributes (§3.2,
// §3.3) in their own function so the attribute table stays inside the
// complexity gate and one concern per function.
func (p *parser) hierarchyAttr(o *ir.Obj, seen map[string]bool, t Token) bool {
	switch t.Text {
	case "drilldown":
		p.once(seen, t, "drilldown")
		o.Drilldown = p.parseDrilldown()
	case "source":
		p.once(seen, t, "source")
		o.Source = p.parseSource(t)
	default:
		return false
	}
	return true
}

func (p *parser) once(seen map[string]bool, t Token, key string) {
	if seen[key] {
		p.fail(t, ErrDuplicateAttr, fmt.Sprintf("duplicate attribute '%s'", key))
	}
	seen[key] = true
}

// parseDrilldown reads `embedded "<path>" { pcd 1.0 … }` (IR v17, FILE-FORMAT
// §3.2). A bare path is refused with a message that says what to write instead,
// because a child that lives in a file of its own can disagree with its owner.
// The legacy `view <id>` suffix is likewise rejected rather than silently dropped
// (ADR 0007).
func (p *parser) parseDrilldown() *ir.Drilldown {
	first := p.peek()
	if first.Type == TokString {
		p.str()
		peeked := p.peek()
		if peeked.Type == TokIdent && peeked.Text == "view" {
			p.fail(p.next(), ErrLegacyDrilldownView, "a named view on a drilldown is no longer supported; remove the \"view <id>\" suffix")
		}
		p.fail(first, ErrLinkedDrilldown, "a sub-diagram travels inside the document that owns it: write drilldown embedded \"path.pcd\" { pcd 1.0 … }")
	}
	if first.Type != TokIdent || first.Text != "embedded" {
		p.fail(first, ErrUnexpected, "drilldown expects embedded \"path.pcd\" { pcd 1.0 … }")
	}
	if p.embedDepth >= maxEmbedDepth {
		p.fail(first, ErrNestingTooDeep, fmt.Sprintf("embedded decomposition nesting exceeds %d levels", maxEmbedDepth))
	}
	p.next()
	path := p.str()
	open := p.expect(TokPunct, "{")
	p.embedDepth++
	doc := p.parseDoc(true, open)
	p.embedDepth--
	return &ir.Drilldown{Path: path, Doc: doc}
}

// parseSource reads `{ language "…" text "…" … }` (IR v10, §3.3): one `text`
// line per source line, in document order. No text line is E116 — the block
// would show nothing and the printer would drop it, breaking round-trip.
func (p *parser) parseSource(t0 Token) *ir.SourceBlock {
	p.expect(TokPunct, "{")
	src := &ir.SourceBlock{}
	seen := map[string]bool{}
	for {
		p.skipComments()
		if p.peek().Type == TokEOF {
			p.fail(t0, ErrUnclosedBlock, "unclosed source block")
		}
		if p.peek().Type == TokPunct && p.peek().Text == "}" {
			p.next()
			break
		}
		t := p.expect(TokIdent, "")
		switch t.Text {
		case "language":
			p.once(seen, t, "language")
			src.Language = p.str()
		case "text":
			src.Lines = append(src.Lines, p.str())
		default:
			p.fail(t, ErrUnexpected, fmt.Sprintf("unknown source line '%s'", t.Text))
		}
	}
	if len(src.Lines) == 0 {
		p.fail(t0, ErrEmptySource, "source block needs at least one text line")
	}
	return src
}

// ident validates a PDL identifier (§1 + errata D-M1-8).
func (p *parser) ident() string {
	return p.identTok(p.expect(TokIdent, ""))
}

func (p *parser) identTok(t Token) string {
	if !reFullIdent.MatchString(t.Text) {
		p.fail(t, ErrInvalidIdent, fmt.Sprintf("invalid identifier '%s'", t.Text))
	}
	return t.Text
}

func (p *parser) identList() []string {
	var ids []string
	first := p.peek()
	for p.peek().Type == TokIdent && p.peek().Line == first.Line {
		ids = append(ids, p.identTok(p.next()))
	}
	if len(ids) == 0 {
		p.fail(p.peek(), ErrUnexpected, "expected identifier")
	}
	return ids
}

// ---- style ------------------------------------------------------------------

// parseStyleBlock parses a style block; an empty block returns nil so the IR
// omits the style key entirely (TS serializer parity).
func (p *parser) parseStyleBlock(t0 Token, where string) *ir.StyleBlock {
	p.expect(TokPunct, "{")
	sb := &ir.StyleBlock{}
	seen := map[string]bool{}
	for {
		p.skipComments()
		if p.peek().Type == TokEOF {
			p.fail(t0, ErrUnclosedBlock, fmt.Sprintf("unclosed %s style block", where))
		}
		if p.peek().Type == TokPunct && p.peek().Text == "}" {
			p.next()
			break
		}
		t := p.expect(TokIdent, "")
		if !p.styleLine(sb, seen, t) {
			sb.Raw = append(sb.Raw, ir.RawAttr{Raw: p.captureRaw(t), Pos: tokPos(t)})
		}
	}
	if isEmptyStyle(sb) {
		return nil
	}
	return sb
}

// linkStyleLine handles the visual model shared by inline link style blocks.
func (p *parser) linkStyleLine(sb *ir.StyleBlock, seen map[string]bool, t Token) bool {
	switch t.Text {
	case "head", "tail":
		p.once(seen, t, t.Text)
		id := p.ident()
		if t.Text == "head" {
			sb.Head = id
		} else {
			sb.Tail = id
		}
	case "line":
		p.once(seen, t, "line")
		id := p.ident()
		if id != "solid" && id != "dashed" && id != "dotted" {
			p.fail(t, ErrUnexpected, fmt.Sprintf("invalid line style '%s'", id))
		}
		sb.Line = id
	case "route":
		p.once(seen, t, "route")
		id := p.ident()
		if id != "orthogonal" && id != "straight" && id != "curved" {
			p.fail(t, ErrUnexpected, fmt.Sprintf("invalid route mode '%s'", id))
		}
		sb.Route = id
	case "width":
		p.once(seen, t, "width")
		w := p.num(p.expect(TokNumber, ""))
		sb.Width = &w
	default:
		return p.sparkStyleLine(sb, seen, t)
	}
	return true
}

// sparkStyleLine handles the FLOW-02 playback keys; false = not a spark key.
func (p *parser) sparkStyleLine(sb *ir.StyleBlock, seen map[string]bool, t Token) bool {
	switch t.Text {
	case "sparks":
		p.once(seen, t, "sparks")
		n := p.num(p.expect(TokNumber, ""))
		if n != math.Trunc(n) || n < 1 || n > 8 {
			p.fail(t, ErrUnexpected, "sparks must be an integer between 1 and 8")
		}
		sb.Sparks = &n
	case "speed":
		p.once(seen, t, "speed")
		v := p.num(p.expect(TokNumber, ""))
		if math.IsNaN(v) || v < 0.25 || v > 4 {
			p.fail(t, ErrUnexpected, "speed must be between 0.25 and 4")
		}
		sb.Speed = &v
	default:
		return false
	}
	return true
}

// styleLine handles one known style line; false = unknown (raw).
func (p *parser) styleLine(sb *ir.StyleBlock, seen map[string]bool, t Token) bool {
	if p.linkStyleLine(sb, seen, t) {
		return true
	}
	switch t.Text {
	case "fill", "stroke", "text":
		p.once(seen, t, t.Text)
		c := p.next()
		if c.Type != TokColor {
			p.fail(c, ErrInvalidColor, fmt.Sprintf("%s needs a #rgb/#rrggbb color", t.Text))
		}
		switch t.Text {
		case "fill":
			sb.Fill = c.Text
		case "stroke":
			sb.Stroke = c.Text
		default:
			sb.Text = c.Text
		}
	case "icon", "shape":
		p.once(seen, t, t.Text)
		v := p.expect(TokIdent, "").Text
		if t.Text == "icon" {
			sb.Icon = v
		} else {
			sb.Shape = v
		}
	case "dashed":
		p.fail(t, ErrUnexpected, "bare dashed is no longer supported; use line dashed")
	default:
		return false
	}
	return true
}

func isEmptyStyle(sb *ir.StyleBlock) bool {
	return sb.Fill == "" && sb.Stroke == "" && sb.Text == "" && sb.Icon == "" &&
		sb.Shape == "" && sb.Head == "" && sb.Tail == "" &&
		sb.Line == "" && sb.Route == "" && sb.Width == nil && sb.Sparks == nil && sb.Speed == nil && len(sb.Raw) == 0
}

// ---- links ------------------------------------------------------------------

func (p *parser) parseLink() ir.Link {
	t0 := p.next()
	comments := p.takeComments()
	l := ir.Link{Pos: tokPos(t0)}
	p.linkEnds(&l, t0)
	p.linkModifiers(&l)
	if p.peek().Type == TokPunct && p.peek().Text == "{" {
		p.next()
		p.linkBlock(&l, t0)
	}
	l.Comments = comments
	return l
}

// linkEnds: `from [type-]arrow to` with reversed-arrow normalization (errata
// D-M1-11).
func (p *parser) linkEnds(l *ir.Link, t0 Token) {
	from := p.refIDFrom(t0)
	arrow := p.expect(TokArrow, "")
	to := p.refID()
	info := arrow.Arrow
	if info != nil && info.Tail && !info.Head {
		l.From, l.To = to, from
	} else {
		l.From, l.To = from, to
	}
	if info != nil {
		if info.Type != "" {
			l.Type = info.Type
		}
		if info.Tail && info.Head {
			l.Bidir = true
		}
	}
}

// linkModifiers: order-free `: label` / `as id` tail (errata D-M1-9).
func (p *parser) linkModifiers(l *ir.Link) {
	for {
		t := p.peek()
		switch {
		case t.Type == TokPunct && t.Text == ":":
			p.next()
			v := p.str()
			l.Label = &v
		case t.Type == TokIdent && t.Text == "as":
			p.next()
			l.ID = p.ident()
		default:
			return
		}
	}
}

func (p *parser) linkAnchor(l *ir.Link, seen map[string]bool, t Token) {
	endpoint := p.expect(TokIdent, "").Text
	if endpoint != "from" && endpoint != "to" {
		p.fail(t, ErrUnexpected, "anchor endpoint must be from or to")
	}
	p.once(seen, t, "anchor "+endpoint)
	value := p.num(p.expect(TokNumber, ""))
	if value < 0 || value >= 1 {
		p.fail(t, ErrUnexpected, "expected 0 <= anchor < 1")
	}
	if endpoint == "from" {
		l.FromAnchor = &value
	} else {
		l.ToAnchor = &value
	}
}

func (p *parser) linkBlock(l *ir.Link, t0 Token) {
	seen := map[string]bool{}
	for {
		p.skipComments()
		if p.peek().Type == TokEOF {
			p.fail(t0, ErrUnclosedBlock, "unclosed link block")
		}
		if p.peek().Type == TokPunct && p.peek().Text == "}" {
			p.next()
			return
		}
		t := p.expect(TokIdent, "")
		switch t.Text {
		case "label":
			p.fail(t, ErrUnexpected, `link-block label is no longer supported; use the header : "label"`)
		case "tag":
			l.Tags = append(l.Tags, p.identList()...)
		case "style":
			l.Style = p.parseStyleBlock(t0, "link")
		case "anchor":
			p.linkAnchor(l, seen, t)
		case "allow":
			p.once(seen, t, "allow overlap")
			p.expect(TokIdent, "overlap")
			l.AllowOverlap = true
		case "waypoint":
			p.expect(TokPunct, "(")
			x := p.num(p.next())
			p.expect(TokPunct, ",")
			y := p.num(p.next())
			p.expect(TokPunct, ")")
			l.Waypoints = append(l.Waypoints, [2]float64{x, y})
		default:
			l.Attributes = append(l.Attributes, ir.RawAttr{Raw: p.captureRaw(t), Pos: tokPos(t)})
		}
	}
}

// ---- flows ------------------------------------------------------------------

func (p *parser) parseFlow() ir.Flow {
	t0 := p.next()
	comments := p.takeComments()
	f := ir.Flow{Pos: tokPos(t0)}
	if p.peek().Type == TokString {
		v := p.next().Value
		f.Title = &v
	}
	if p.peek().Type == TokIdent && p.peek().Text == "as" {
		p.next()
		f.ID = p.ident()
	}
	p.expect(TokPunct, "{")
	p.flowHeader(&f)
	f.Steps = p.parseSteps(1)
	p.expectClose(t0, "flow")
	f.Comments = comments
	return f
}

// flowHeader reads the atomic flow attributes before any step: one quoted
// description or one multiline block, plus the presentation flag. Each may
// appear once, in any source order.
func (p *parser) flowHeader(f *ir.Flow) {
	seen := map[string]bool{}
	for {
		p.skipComments()
		t := p.peek()
		if t.Type != TokIdent {
			return
		}
		switch t.Text {
		case "description":
			p.once(seen, t, "description")
			p.next()
			if p.peek().Type == TokPunct && p.peek().Text == "{" {
				v := strings.Join(p.descriptionBlock(t), "\n")
				f.Description = &v
			} else {
				v := p.quoted(p.next(), "description")
				f.Description = &v
			}
		case "presentation":
			p.once(seen, t, "presentation")
			p.next()
			f.Presentation = true
		default:
			return
		}
	}
}

// descriptionBlock reads one text line per authored Markdown line, including
// blank ones. An empty block is E119: it would not survive a print round-trip.
func (p *parser) descriptionBlock(t0 Token) []string {
	return p.textLines(t0, ErrEmptyFlowDescription, "description block needs at least one text line")
}

// textLines reads a `{ text "…" … }` block: the one place multiline prose is
// authored, shared by the flow notes block and by every step-level prose string.
func (p *parser) textLines(t0 Token, emptyCode, emptyMessage string) []string {
	p.expect(TokPunct, "{")
	var lines []string
	for {
		p.skipComments()
		if p.peek().Type == TokEOF {
			p.fail(t0, ErrUnclosedBlock, "unclosed text block")
		}
		if p.peek().Type == TokPunct && p.peek().Text == "}" {
			p.next()
			break
		}
		t := p.expect(TokIdent, "")
		if t.Text != "text" {
			p.fail(t, ErrUnexpected, fmt.Sprintf("unknown text block line '%s'", t.Text))
		}
		lines = append(lines, p.str())
	}
	if len(lines) == 0 {
		p.fail(t0, emptyCode, emptyMessage)
	}
	return lines
}

// stepText reads step prose: a quoted string, or a block of text lines whose
// lines are joined with a newline.
func (p *parser) stepText(t0 Token, what string) string {
	if p.peek().Type == TokPunct && p.peek().Text == "{" {
		lines := p.textLines(t0, ErrEmptyStepText, what+" block needs at least one text line")
		return strings.Join(lines, "\n")
	}
	return p.quoted(p.next(), what)
}

func (p *parser) parseSteps(depth int) []ir.Step {
	if depth > maxDepth {
		p.fail(p.peek(), ErrNestingTooDeep, fmt.Sprintf("nesting deeper than %d", maxDepth))
	}
	var steps []ir.Step
	for {
		p.skipComments()
		t := p.peek()
		if t.Type == TokEOF || (t.Type == TokPunct && t.Text == "}") {
			return steps
		}
		if t.Type == TokIdent && stepKws[t.Text] {
			steps = append(steps, p.parseKeywordStep(t.Text, depth))
			continue
		}
		if t.Type == TokIdent {
			steps = append(steps, p.parseMsgStep())
			continue
		}
		p.fail(t, ErrUnexpected, fmt.Sprintf("unexpected %s in flow body", t.Type))
	}
}

func (p *parser) quoted(t Token, what string) string {
	if t.Type != TokString {
		p.fail(t, ErrUnexpected, fmt.Sprintf("%s needs a quoted string", what))
	}
	return t.Value
}

// refIDFrom is refID for the already-consumed leading token.
func (p *parser) refIDFrom(t Token) string {
	first := p.identTok(t)
	if n := p.peek(); n.Type == TokPunct && n.Text == "." {
		p.next()
		return first + "." + p.ident()
	}
	return first
}

// refID parses an object reference: a plain id or an import-qualified
// `alias.objectId` (FR-I2).
func (p *parser) refID() string {
	first := p.ident()
	if t := p.peek(); t.Type == TokPunct && t.Text == "." {
		p.next()
		return first + "." + p.ident()
	}
	return first
}

// stepDelay consumes an optional trailing `delay <ms>` on a step's line.
func (p *parser) stepDelay(line int, s *ir.Step) {
	t := p.peek()
	if t.Type != TokIdent || t.Text != "delay" || t.Line != line {
		return
	}
	p.next()
	ms := p.num(p.expect(TokNumber, ""))
	if ms < 0 {
		p.fail(t, ErrUnexpected, "delay must not be negative")
	}
	s.DelayMs = &ms
}

// stepModifiers consumes the optional trailing `delay <ms>` and
// `advance click|end` on a step's own line.
func (p *parser) stepModifiers(line int, s *ir.Step) {
	p.stepDelay(line, s)
	t := p.peek()
	if t.Type != TokIdent || t.Text != "advance" || t.Line != line {
		return
	}
	p.next()
	v := p.expect(TokIdent, "")
	if v.Text != "click" && v.Text != "end" {
		p.fail(v, ErrUnexpected, "advance must be click or end")
	}
	a := v.Text
	s.Advance = &a
}

func (p *parser) parseKeywordStep(kw string, depth int) ir.Step {
	t0 := p.next()
	comments := p.takeComments()
	s := ir.Step{Type: kw, Comments: comments, Pos: tokPos(t0)}
	switch kw {
	case "intro", "info", "conclusion":
		v := p.stepText(t0, kw)
		s.Text = &v
	case "process":
		s.Target = p.refID()
		if n := p.peek(); n.Type == TokString || (n.Type == TokPunct && n.Text == "{") {
			v := p.stepText(t0, kw)
			s.Text = &v
		}
	case "alt":
		s.Label, s.Branches = p.parseAltBody(t0, depth)
	case "par":
		s.Label, s.Lanes = p.parseParBody(t0, depth)
	default: // goto
		p.parseGoto(&s)
	}
	if kw != "alt" && kw != "par" {
		p.stepModifiers(p.lastLine(), &s)
	}
	p.presentation(t0, &s)
	return s
}

// ---- presentation metadata (UX08-WP11 / IR v8) -----------------------------

// presentation consumes an optional `presentation { … }` block after any step.
// Absent means "no metadata": the step behaves as before and the printer omits
// the block, so old documents keep their canonical form byte for byte.
func (p *parser) presentation(t0 Token, s *ir.Step) {
	t := p.peek()
	if t.Type != TokIdent || t.Text != "presentation" {
		return
	}
	p.next()
	p.expect(TokPunct, "{")
	desc, camera, duration, empty := p.presentationBody(t0)
	if empty {
		return
	}
	s.Description = desc
	if duration != nil {
		camera.DurationMs = duration
	}
	s.Camera = camera
}

// presentationBody parses the block body: description, camera and duration.
func (p *parser) presentationBody(t0 Token) (*string, *ir.Camera, *float64, bool) {
	var description *string
	var camera *ir.Camera
	var duration *float64
	empty := true
	seen := map[string]bool{}
	for {
		p.skipComments()
		key := p.peek()
		if key.Type == TokPunct && key.Text == "}" {
			p.next()
			break
		}
		if key.Type == TokEOF {
			p.fail(t0, ErrUnclosedBlock, "unclosed presentation block")
		}
		name := p.presentationKey(key, seen)
		empty = false
		switch name {
		case "description":
			v := p.stepText(key, "description")
			description = &v
		case "camera":
			camera = p.parseCamera(key)
		default:
			duration = p.cameraDuration(key)
		}
	}
	if duration != nil && camera == nil {
		p.fail(t0, ErrUnexpected, "duration needs a camera line in the same block")
	}
	return description, camera, duration, empty
}

// presentationKey validates one block key (order-free, at most once).
func (p *parser) presentationKey(key Token, seen map[string]bool) string {
	if key.Type != TokIdent {
		p.fail(key, ErrUnexpected, "unexpected "+string(key.Type)+" in presentation block")
	}
	name := key.Text
	if !presentationKeys[name] {
		p.fail(key, ErrUnexpected, "unknown presentation key '"+name+"'")
	}
	if seen[name] {
		p.fail(key, ErrDuplicateAttr, "duplicate '"+name+"' in presentation block")
	}
	seen[name] = true
	p.next()
	return name
}

// parseCamera reads `camera auto | hold | focus (x, y) [zoom n]`.
func (p *parser) parseCamera(key Token) *ir.Camera {
	mode := p.expect(TokIdent, "")
	if mode.Text == "auto" || mode.Text == "hold" {
		return &ir.Camera{Mode: mode.Text}
	}
	if mode.Text != "focus" {
		p.fail(mode, ErrUnexpected, "invalid camera mode '"+mode.Text+"' (auto, hold or focus)")
	}
	p.expect(TokPunct, "(")
	x := p.num(p.expect(TokNumber, ""))
	p.expect(TokPunct, ",")
	y := p.num(p.expect(TokNumber, ""))
	p.expect(TokPunct, ")")
	camera := &ir.Camera{Mode: "focus", X: &x, Y: &y}
	camera.Zoom = p.cameraZoom(key)
	return camera
}

// cameraZoom reads an optional `zoom <n>` on the camera line, bounded like the canvas.
func (p *parser) cameraZoom(key Token) *float64 {
	t := p.peek()
	if t.Type != TokIdent || t.Text != "zoom" || t.Line != key.Line {
		return nil
	}
	p.next()
	zoom := p.num(p.expect(TokNumber, ""))
	if zoom < cameraZoomMin || zoom > cameraZoomMax {
		p.fail(t, ErrUnexpected, "zoom must be within 0.1 and 4")
	}
	return &zoom
}

// cameraDuration reads `duration <ms>`: camera transition time, 0–300 ms.
func (p *parser) cameraDuration(key Token) *float64 {
	ms := p.num(p.expect(TokNumber, ""))
	if ms < 0 || ms > cameraMsMax {
		p.fail(key, ErrUnexpected, "duration must be within 0 and 300")
	}
	return &ms
}

func (p *parser) parseAltBody(t0 Token, depth int) (*string, []ir.Branch) {
	label := p.optLabel()
	p.expect(TokPunct, "{")
	var branches []ir.Branch
	for {
		p.skipComments()
		if p.peek().Type == TokPunct && p.peek().Text == "}" {
			break
		}
		if p.peek().Type == TokEOF {
			p.fail(t0, ErrUnclosedBlock, "unclosed alt block")
		}
		bt := p.next()
		bpos := tokPos(bt)
		blabel := p.quoted(bt, "alt branch")
		p.expect(TokPunct, "{")
		bsteps := p.parseSteps(depth + 1)
		p.expectClose(bt, "alt branch")
		branches = append(branches, ir.Branch{Label: &blabel, Steps: bsteps, Pos: bpos})
	}
	p.next()
	return label, branches
}

func (p *parser) parseParBody(t0 Token, depth int) (*string, [][]ir.Step) {
	label := p.optLabel()
	p.expect(TokPunct, "{")
	var lanes [][]ir.Step
	for {
		p.skipComments()
		if p.peek().Type == TokPunct && p.peek().Text == "}" {
			break
		}
		if p.peek().Type == TokEOF {
			p.fail(t0, ErrUnclosedBlock, "unclosed par block")
		}
		p.expect(TokPunct, "{")
		lane := p.parseSteps(depth + 1)
		p.expectClose(t0, "par lane")
		lanes = append(lanes, lane)
	}
	p.next()
	return label, lanes
}

// optLabel reads an optional leading quoted label.
func (p *parser) optLabel() *string {
	if p.peek().Type == TokString {
		v := p.next().Value
		return &v
	}
	return nil
}

// parseGoto: ident flow, or "path.pcd#flowId" with optional `return here|end`.
func (p *parser) parseGoto(s *ir.Step) {
	t := p.next()
	if t.Type != TokIdent && (t.Type != TokString || !strings.Contains(t.Value, "#")) {
		p.fail(t, ErrInvalidGoto, `goto needs ident or "path.pcd#flowId"`)
	}
	if t.Type == TokIdent {
		v := p.identTok(t)
		s.Flow = &v
	} else {
		file := t.Value[:strings.LastIndex(t.Value, "#")]
		flow := t.Value[strings.LastIndex(t.Value, "#")+1:]
		s.File = &file
		s.Flow = &flow
	}
	if p.peek().Type == TokIdent && p.peek().Text == "return" {
		p.next()
		r := p.expect(TokIdent, "")
		switch r.Text {
		case "here":
			s.Ret = "here"
		case "end":
			// default: no marker
		default:
			p.fail(r, ErrUnexpected, fmt.Sprintf("invalid goto return '%s'", r.Text))
		}
	}
}

// parseMsgModifiers consumes the order-free message modifiers and then
// hands the step to the shared presentation parser.
func (p *parser) parseMsgModifiers(t0 Token, s *ir.Step) {
	for {
		t := p.peek()
		switch {
		case t.Type == TokPunct && t.Text == ":":
			p.next()
			v := p.expect(TokString, "").Value
			s.Label = &v
		case t.Type == TokIdent && t.Text == "flip":
			p.next()
			s.Flip = true
		case t.Type == TokIdent && (t.Text == "delay" || t.Text == "advance") && t.Line == t0.Line:
			p.stepModifiers(p.lastLine(), s)
			p.presentation(t0, s)
			return
		default:
			p.presentation(t0, s)
			return
		}
	}
}

func (p *parser) parseMsgStep() ir.Step {
	t0 := p.next()
	comments := p.takeComments()
	s := ir.Step{Type: "msg", LinkRef: p.identTok(t0), Comments: comments, Pos: tokPos(t0)}
	if p.peek().Type == TokArrow {
		p.fail(p.peek(), ErrUnexpected, "arrow-form message steps are no longer supported; reference a named link")
	}
	p.parseMsgModifiers(t0, &s)
	return s
}

// ---- top-level layout state (ADR 0007) --------------------------------------

func (p *parser) layoutState(doc *ir.Doc, t0 Token, comments []string) *ir.LayoutState {
	if doc.Layout == nil {
		doc.Layout = &ir.LayoutState{Pos: tokPos(t0)}
	}
	doc.Layout.Comments = append(doc.Layout.Comments, comments...)
	return doc.Layout
}

func (p *parser) parseLayoutStmt(kw string, doc *ir.Doc) {
	t0 := p.next()
	comments := p.takeComments()
	l := p.layoutState(doc, t0, comments)
	switch kw {
	case "layout":
		mode := p.expect(TokIdent, "").Text
		if mode == "saved" {
			l.Directive = &ir.LayoutDirective{Mode: "saved"}
			return
		}
		if mode != "auto" {
			p.fail(t0, ErrUnexpected, fmt.Sprintf("invalid layout mode '%s'", mode))
		}
		dir := p.expect(TokIdent, "").Text
		if !dirs[dir] {
			p.fail(t0, ErrUnexpected, fmt.Sprintf("invalid layout dir '%s'", dir))
		}
		l.Directive = &ir.LayoutDirective{Mode: "auto", Dir: dir}
	case "position":
		id := p.ident()
		p.expect(TokPunct, "(")
		x := p.num(p.next())
		p.expect(TokPunct, ",")
		y := p.num(p.next())
		p.expect(TokPunct, ")")
		l.Positions = append(l.Positions, ir.LayoutPos{ID: id, X: x, Y: y})
	case "pin":
		l.Pins = append(l.Pins, p.ident())
	case "hide":
		t := p.next()
		if t.Type == TokIdent && t.Text == "tag" {
			l.HiddenTags = append(l.HiddenTags, p.ident())
			return
		}
		if t.Type != TokIdent {
			p.fail(t, ErrUnexpected, "hide needs an id")
		}
		l.Hidden = append(l.Hidden, p.identTok(t))
	}
}

// ---- entry ------------------------------------------------------------------

// ParseResult is the outcome of parsing one file.
type ParseResult struct {
	Doc         *ir.Doc
	Diagnostics []Diagnostic
}

// Parse PDL source; syntax errors abort the file (§2), never panic past API.
func Parse(src string) ParseResult {
	lx := Lex(src)
	p := &parser{src: src, toks: lx.Tokens}
	p.diags = append(p.diags, lx.Diagnostics...)
	return p.run()
}

func (p *parser) run() (res ParseResult) {
	defer func() {
		if r := recover(); r != nil {
			ab, ok := r.(abort)
			if !ok {
				panic(r)
			}
			res.Doc = nil
			res.Diagnostics = append(p.diags, ab.d)
		}
	}()
	res.Doc = p.parseFile()
	res.Diagnostics = p.diags
	return res
}
