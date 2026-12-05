// SPDX-License-Identifier: GPL-3.0-only

package pdl

// Sub-diagram hierarchy and embedded source validation (docs/FILE-FORMAT.md §3.2,
// §3.3), TS twin of web/src/engine/model/hierarchy.ts.
//
// The hierarchy is authored on the owner object only — `drilldown embedded
// "<path>" { … }` — so an edge has exactly one author and the two ends can never
// disagree. Every kind may own a sub-diagram: what a shape holds is an authoring
// choice, not a level in a fixed hierarchy. Because a child always travels inside
// its owner, no rule needs to read another file.
import (
	"fmt"
	"path"
	"strings"

	"github.com/pijalu/panelcraft/internal/ir"
)

// Source limits (§3.3): per object and per document, in bytes and lines.
const (
	SourceMaxObjectBytes = 65536
	SourceMaxObjectLines = 4096
	SourceMaxDocBytes    = 262144
	// Embedded decomposition limits (P218): depth, child count and root bytes.
	EmbedMaxDepth = 8
	EmbedMaxNodes = 64
	EmbedMaxBytes = 262144
)

// ResolveDrilldown resolves a `drilldown` path written in from. It rejects
// absolute paths, backslash separators, traversal above the workspace root and
// non-`.pcd` suffixes — all of them P213.
func ResolveDrilldown(from, raw string) (resolved string, problem string) {
	if raw == "" || strings.HasPrefix(raw, "/") || strings.Contains(raw, "\\") {
		return "", "escape"
	}
	dir := ""
	if i := strings.LastIndexByte(from, '/'); i >= 0 {
		dir = from[:i]
	}
	depth := 0
	for _, seg := range strings.Split(dir+"/"+raw, "/") {
		switch seg {
		case "..":
			depth--
		default:
			if seg != "" && seg != "." {
				depth++
			}
		}
		if depth < 0 {
			return "", "escape"
		}
	}
	joined := path.Join(dir, raw)
	if joined == "." || joined == "" {
		return "", "escape"
	}
	if !strings.HasSuffix(strings.ToLower(joined), ".pcd") {
		return joined, "not-pcd"
	}
	return joined, ""
}

// decomposers lists the objects of doc that own a sub-diagram.
func decomposers(doc *ir.Doc) []*ir.Obj {
	out := make([]*ir.Obj, 0, 1)
	for i := range doc.Objects {
		if doc.Objects[i].Drilldown != nil {
			out = append(out, &doc.Objects[i])
		}
	}
	return out
}

// embedState tracks the embedded graph as it is walked: who owns which logical
// path, how many children were seen and how many bytes they print to.
type embedState struct {
	owners map[string]string
	nodes  int
	bytes  int
}

// hierarchyCtx carries what the sub-diagram rules need for one document.
type hierarchyCtx struct {
	doc   *ir.Doc
	file  string
	out   []Diagnostic
	state *embedState
}

// checkHierarchy registers every sub-diagram finding for doc (§3.2/§3.3, codes
// P211, P213, P217–P220). Every rule reads the document tree itself, so
// validation needs no file access and cannot disagree with what the document says.
func checkHierarchy(doc *ir.Doc, file string, out []Diagnostic) []Diagnostic {
	ctx := &hierarchyCtx{
		doc: doc, file: file, out: out,
		state: &embedState{owners: map[string]string{}},
	}
	ancestors := []string{}
	if file != "" {
		ancestors = []string{file}
	}
	ctx.checkTree(1, ancestors)
	return ctx.out
}

// checkTree validates one document and recurses into embedded children with their
// logical workspace path. Embedded documents never become VFS files.
func (c *hierarchyCtx) checkTree(depth int, ancestors []string) {
	c.checkDuplicates()
	c.checkSourceLimits()
	for _, obj := range decomposers(c.doc) {
		c.checkEmbedded(obj, depth, ancestors)
	}
}

// checkEmbedded validates one embedded child: its path shape, cycles, duplicate
// ownership and the size limits, then the child document itself.
func (c *hierarchyCtx) checkEmbedded(obj *ir.Obj, depth int, ancestors []string) {
	child := obj.Drilldown.Doc
	if child == nil {
		c.out = append(c.out, diag("P218",
			"embedded sub-diagram has no document payload", obj.Pos.Line, obj.Pos.Col))
		return
	}
	target, ok := c.embeddedPath(obj)
	if !ok {
		return
	}
	if contains(ancestors, target) {
		c.out = append(c.out, diag("P220", fmt.Sprintf(
			"embedded sub-diagram cycle: %s", strings.Join(append(append([]string{}, ancestors...), target), " → ")),
			obj.Pos.Line, obj.Pos.Col))
		return
	}
	if !c.claim(obj, target) {
		return
	}
	c.state.nodes++
	c.state.bytes += len(PrintDoc(child))
	if depth > EmbedMaxDepth || c.state.nodes > EmbedMaxNodes || c.state.bytes > EmbedMaxBytes {
		c.out = append(c.out, diag("P218", fmt.Sprintf(
			"embedded sub-diagram exceeds limits (depth %d/%d, children %d/%d, bytes %d/%d)",
			depth, EmbedMaxDepth, c.state.nodes, EmbedMaxNodes, c.state.bytes, EmbedMaxBytes),
			obj.Pos.Line, obj.Pos.Col))
	}
	if depth > EmbedMaxDepth {
		return
	}
	c.walk(child, target, depth, ancestors)
}

// walk recurses into the child document as the next level of the tree.
func (c *hierarchyCtx) walk(child *ir.Doc, target string, depth int, ancestors []string) {
	childCtx := &hierarchyCtx{doc: child, file: target, out: c.out, state: c.state}
	childCtx.checkTree(depth+1, append(append([]string{}, ancestors...), target))
	c.out = childCtx.out
}

// embeddedPath validates the logical path of an embedded child (P213).
func (c *hierarchyCtx) embeddedPath(obj *ir.Obj) (string, bool) {
	raw := obj.Drilldown.Path
	target, problem := ResolveDrilldown(c.file, raw)
	if problem == "" {
		return target, true
	}
	msg := fmt.Sprintf("embedded child path \"%s\" is not a .pcd path", raw)
	if problem == "escape" {
		msg = fmt.Sprintf("embedded child path \"%s\" escapes the workspace or is not a relative POSIX path", raw)
	}
	c.out = append(c.out, diag("P213", msg, obj.Pos.Line, obj.Pos.Col))
	return "", false
}

// claim reserves the child path for this owner. A path already embedded by a
// different document is P219; the first claim keeps it.
func (c *hierarchyCtx) claim(obj *ir.Obj, target string) bool {
	previous, seen := c.state.owners[target]
	if seen && previous != c.file {
		c.out = append(c.out, diag("P219", fmt.Sprintf(
			"child \"%s\" is embedded by both \"%s\" and \"%s\"", target, previous, c.file),
			obj.Pos.Line, obj.Pos.Col))
		return false
	}
	c.state.owners[target] = c.file
	return true
}

// checkDuplicates reports two objects of the document claiming the same child (P211).
func (c *hierarchyCtx) checkDuplicates() {
	claimed := map[string]*ir.Obj{}
	for _, obj := range decomposers(c.doc) {
		target, problem := ResolveDrilldown(c.file, obj.Drilldown.Path)
		if problem != "" {
			continue
		}
		first, seen := claimed[target]
		if !seen {
			claimed[target] = obj
			continue
		}
		c.out = append(c.out, diag("P211", fmt.Sprintf(
			"\"%s\" and \"%s\" both claim the sub-diagram \"%s\" (one child per owner: keep one drilldown line)",
			obj.ID, first.ID, target), obj.Pos.Line, obj.Pos.Col))
	}
}

// checkSourceLimits reports embedded source over the §3.3 limits (P217).
func (c *hierarchyCtx) checkSourceLimits() {
	total := 0
	var first *ir.Obj
	for i := range c.doc.Objects {
		obj := &c.doc.Objects[i]
		if obj.Source == nil {
			continue
		}
		if first == nil {
			first = obj
		}
		bytes := len(strings.Join(obj.Source.Lines, "\n"))
		total += bytes
		if bytes > SourceMaxObjectBytes || len(obj.Source.Lines) > SourceMaxObjectLines {
			c.out = append(c.out, diag("P217", fmt.Sprintf(
				"source on \"%s\" is %d bytes in %d lines (limit %d bytes / %d lines)",
				obj.ID, bytes, len(obj.Source.Lines), SourceMaxObjectBytes, SourceMaxObjectLines),
				obj.Pos.Line, obj.Pos.Col))
		}
	}
	if first != nil && total > SourceMaxDocBytes {
		c.out = append(c.out, diag("P217", fmt.Sprintf(
			"embedded source totals %d bytes (limit %d per document)", total, SourceMaxDocBytes),
			first.Pos.Line, first.Pos.Col))
	}
}

// contains reports whether xs holds want.
func contains(xs []string, want string) bool {
	for _, x := range xs {
		if x == want {
			return true
		}
	}
	return false
}
