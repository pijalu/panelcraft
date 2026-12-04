// SPDX-License-Identifier: GPL-3.0-only
//
// Container parent projection (FILE-FORMAT §3.4, IR v16) — the Go half of the
// rule that web/src/engine/model/parents.ts implements for the browser.
//
// Only a `group` names members (`contains`), and a member never names its group,
// so the document has exactly one author for membership. Validation, automatic
// layout and the CLI renderer read the same projection instead of each deriving
// parents with its own rule; a document with two claiming groups is reported
// rather than resolved by map-overwrite order.
package pdl

import (
	"fmt"
	"strings"

	"github.com/pijalu/panelcraft/internal/ir"
)

// MaxGroupDepth is the deepest legal boundary nesting (§3.4).
const MaxGroupDepth = 8

// membershipIssue is one invalid membership edge with the code the format assigns.
type membershipIssue struct {
	code    string
	message string
	group   *ir.Obj
}

// membershipPairs lists every (group, member) pair in document order, keeping
// self references and duplicates so the caller can report them.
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
		if o.Kind != "group" {
			continue
		}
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
		if p.member == p.group.ID {
			issues = append(issues, membershipIssue{"P223", fmt.Sprintf("group \"%s\" contains itself", p.group.ID), p.group})
			continue
		}
		if seenCount[key] > 1 {
			issues = append(issues, membershipIssue{"P223",
				fmt.Sprintf("group \"%s\" lists member \"%s\" twice", p.group.ID, p.member), p.group})
			continue
		}
		claims[p.member] = append(claims[p.member], p.group.ID)
		if len(claims[p.member]) > 1 {
			issues = append(issues, membershipIssue{"P224",
				fmt.Sprintf("\"%s\" is a direct member of more than one group (%s)", p.member, strings.Join(claims[p.member], ", ")),
				p.group})
			continue
		}
		if !objects[p.member] {
			continue // unknown ids are P105, reported with the objects
		}
		if depth := len(AncestorsOf(doc, p.member)); depth > MaxGroupDepth {
			issues = append(issues, membershipIssue{"P225",
				fmt.Sprintf("\"%s\" is nested %d levels deep (limit %d)", p.member, depth, MaxGroupDepth), p.group})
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
				fmt.Sprintf("group membership is cyclic through \"%s\"", p.group.ID), p.group})
		}
	}
	return issues
}
