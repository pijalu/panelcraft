// SPDX-License-Identifier: GPL-3.0-only
//
// Boundary parent projection (FILE-FORMAT §3.4, IR v16) — the Go half of the
// rule that web/src/engine/model/parents.ts implements for the browser.
//
// Only a boundary (`group`, `container` or `component`) names members with
// `contains`, and a member never names its boundary, so the document has exactly
// one author for membership. Validation, automatic layout and the CLI renderer
// read the same projection instead of each deriving parents with its own rule; a
// document with two claiming boundaries is reported rather than resolved by
// map-overwrite order.
package pdl

import (
	"fmt"
	"strings"

	"github.com/pijalu/panelcraft/internal/ir"
)

// MaxBoundaryDepth is the deepest legal boundary nesting (§3.4).
const MaxBoundaryDepth = 8

// BoundaryKinds are the kinds that may own members with `contains` (§3.4). A
// `group` is only a boundary; a `container` and a `component` are also ordinary
// elements, which is what lets one drawing show what an element is made of.
var BoundaryKinds = map[string]bool{"group": true, "container": true, "component": true}

// IsBoundaryKind reports whether objects of kind may list members.
func IsBoundaryKind(kind string) bool { return BoundaryKinds[kind] }

// membershipIssue is one invalid membership edge with the code the format assigns.
type membershipIssue struct {
	code    string
	message string
	group   *ir.Obj
}

// membershipPairs lists every (boundary, member) pair in document order, keeping
// self references and duplicates so the caller can report them. A `contains` list
// on a kind that cannot own members is included as well, so it is reported
// (P227) instead of being silently ignored.
func membershipPairs(doc *ir.Doc) []struct {
	group  *ir.Obj
	member string
} {
	var pairs []struct {
		group  *ir.Obj
		member string
	}
	for i := range doc.Objects {
		o := &doc.Objects[i]
		for _, m := range o.Contains {
			pairs = append(pairs, struct {
				group  *ir.Obj
				member string
			}{o, m})
		}
	}
	return pairs
}

// ParentMap is the direct parent of every member id, first claim winning. A
// document where two groups claim one object is invalid (P224) but still
// renderable, so this answers with document order as the tie-break.
func ParentMap(doc *ir.Doc) map[string]string {
	parent := map[string]string{}
	for _, p := range membershipPairs(doc) {
		if p.member == p.group.ID {
			continue
		}
		if !IsBoundaryKind(p.group.Kind) {
			continue // a stray list is P227, not membership
		}
		if _, ok := parent[p.member]; !ok {
			parent[p.member] = p.group.ID
		}
	}
	return parent
}

// AncestorsOf is the ancestor chain of id, innermost first; it stops at a cycle.
func AncestorsOf(doc *ir.Doc, id string) []string {
	parents := ParentMap(doc)
	var out []string
	seen := map[string]bool{id: true}
	current, ok := parents[id]
	for ok && !seen[current] {
		out = append(out, current)
		seen[current] = true
		current, ok = parents[current]
	}
	return out
}

// InCycle reports whether walking up from id revisits a group. AncestorsOf
// cannot show a cycle because it stops to stay finite, so it is detected here.
func InCycle(doc *ir.Doc, id string) bool {
	parents := ParentMap(doc)
	seen := map[string]bool{id: true}
	current, ok := parents[id]
	for ok {
		if seen[current] {
			return true
		}
		seen[current] = true
		current, ok = parents[current]
	}
	return false
}

// membershipIssues reports every membership rule violation once per edge.
func membershipIssues(doc *ir.Doc) []membershipIssue {
	objects := map[string]bool{}
	for i := range doc.Objects {
		objects[doc.Objects[i].ID] = true
	}
	var issues []membershipIssue
	claims := map[string][]string{}
	seenCount := map[string]int{}
	for _, p := range membershipPairs(doc) {
		key := p.group.ID + "\x00" + p.member
		seenCount[key]++
		if !IsBoundaryKind(p.group.Kind) {
			issues = append(issues, membershipIssue{"P227",
				fmt.Sprintf("%s \"%s\" cannot contain members (only a group, container or component can)", p.group.Kind, p.group.ID),
				p.group})
			continue
		}
		if p.member == p.group.ID {
			issues = append(issues, membershipIssue{"P223",
				fmt.Sprintf("%s \"%s\" contains itself", p.group.Kind, p.group.ID), p.group})
			continue
		}
		if seenCount[key] > 1 {
			issues = append(issues, membershipIssue{"P223",
				fmt.Sprintf("%s \"%s\" lists member \"%s\" twice", p.group.Kind, p.group.ID, p.member), p.group})
			continue
		}
		claims[p.member] = append(claims[p.member], p.group.ID)
		if len(claims[p.member]) > 1 {
			issues = append(issues, membershipIssue{"P224",
				fmt.Sprintf("\"%s\" is a direct member of more than one boundary (%s)", p.member, strings.Join(claims[p.member], ", ")),
				p.group})
			continue
		}
		if !objects[p.member] {
			continue // unknown ids are P105, reported with the objects
		}
		if depth := len(AncestorsOf(doc, p.member)); depth > MaxBoundaryDepth {
			issues = append(issues, membershipIssue{"P225",
				fmt.Sprintf("\"%s\" is nested %d levels deep (limit %d)", p.member, depth, MaxBoundaryDepth), p.group})
		}
	}
	seenCycle := map[string]bool{}
	for _, p := range membershipPairs(doc) {
		if seenCycle[p.group.ID] {
			continue
		}
		if InCycle(doc, p.group.ID) {
			seenCycle[p.group.ID] = true
			issues = append(issues, membershipIssue{"P226",
				fmt.Sprintf("%s membership is cyclic through \"%s\"", p.group.Kind, p.group.ID), p.group})
		}
	}
	return issues
}
