// SPDX-License-Identifier: GPL-3.0-only

package pdl

import (
	"strings"
	"testing"
)

// TestEmbeddedSubDiagramRoundTrip mirrors the TS parser/printer test: a child
// document travels inside the element that owns it and survives a canonical print
// without losing the nesting.
func TestEmbeddedSubDiagramRoundTrip(t *testing.T) {
	src := `pcd 1.0

system shop "Webshop" {
  drilldown embedded "containers/shop.pcd" {
    pcd 1.0
    title "Containers"
    level container

    container api "API" {
      drilldown embedded "components/api.pcd" {
        pcd 1.0

        component handler "Handler"
      }
      source {
        language "go"
        text "func Run() {}"
      }
    }
  }
}
`
	res := Parse(src)
	if res.Doc == nil {
		t.Fatalf("doc must parse: %v", res.Diagnostics)
	}
	drill := res.Doc.Objects[0].Drilldown
	if drill == nil || drill.Path != "containers/shop.pcd" {
		t.Fatalf("drilldown = %+v, want the logical child path", drill)
	}
	if drill.Doc == nil || drill.Doc.Title == nil || *drill.Doc.Title != "Containers" {
		t.Fatalf("embedded doc title = %+v", drill.Doc)
	}
	nested := drill.Doc.Objects[0].Drilldown
	if nested == nil || nested.Path != "components/api.pcd" || nested.Doc == nil {
		t.Fatalf("nested target = %+v, want an embedded document", nested)
	}
	if printed := PrintDoc(res.Doc); printed != src {
		t.Fatalf("canonical print diverges:\n got %q\nwant %q", printed, src)
	}
}

// TestLinkedDrilldownRefused pins the format rule: a bare path names a child that
// lives somewhere else, so it is refused with a message saying what to write.
func TestLinkedDrilldownRefused(t *testing.T) {
	res := Parse("pcd 1.0\nsystem a \"A\" {\n  drilldown \"a.pcd\"\n}\n")
	if res.Doc != nil {
		t.Fatal("doc must not parse with a linked drilldown")
	}
	if !hasCode(res.Diagnostics, ErrLinkedDrilldown) {
		t.Fatalf("codes = %v, want %s", codesOf(res.Diagnostics), ErrLinkedDrilldown)
	}
	if got := res.Diagnostics[0].Message; !strings.Contains(got, `drilldown embedded "path.pcd"`) {
		t.Fatalf("message = %q, want the syntax to write instead", got)
	}
}

// TestEmbeddedDecompositionRequiresMagicLine pins the parse-abort rule: a
// document block without `pcd 1.0` is never accepted as an embedded child.
func TestEmbeddedDecompositionRequiresMagicLine(t *testing.T) {
	res := Parse("pcd 1.0\nsystem a \"A\" {\n  drilldown embedded \"b.pcd\" {\n    title \"no magic\"\n  }\n}\n")
	if res.Doc != nil {
		t.Fatal("doc must not parse without a nested magic line")
	}
	if !hasCode(res.Diagnostics, ErrInvalidVersion) {
		t.Fatalf("codes = %v, want %s", codesOf(res.Diagnostics), ErrInvalidVersion)
	}
}
