// SPDX-License-Identifier: GPL-3.0-only

package pdl

import (
	"strings"
	"testing"

	"github.com/pijalu/panelcraft/internal/ir"
)

func TestDrawingStyleRoundTripAndAbsence(t *testing.T) {
	plain := Parse("pcd 1.0\ntheme dark\nsystem shop \"Shop\"\n")
	if plain.Doc == nil || plain.Doc.DrawingStyle != "" {
		t.Fatalf("absent drawing style = %+v", plain.Doc)
	}
	if got := PrintDoc(plain.Doc); strings.Contains(got, "drawingStyle") {
		t.Fatalf("absence was canonicalised into a declaration: %q", got)
	}
	for _, id := range []string{"technical", "hand-drawn", "customer-pencil"} {
		result := Parse("pcd 1.0\ntheme light\ndrawingStyle " + id + "\n")
		if result.Doc == nil || result.Doc.DrawingStyle != id {
			t.Fatalf("drawingStyle %q: doc=%+v diagnostics=%+v", id, result.Doc, result.Diagnostics)
		}
		encoded, err := ir.Marshal(result.Doc)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(encoded), `"drawingStyle": "`+id+`"`) {
			t.Fatalf("drawingStyle missing from IR: %s", encoded)
		}
		if got := PrintDoc(result.Doc); !strings.Contains(got, "theme light\ndrawingStyle "+id+"\n") {
			t.Fatalf("canonical declaration = %q", got)
		}
	}
}

func TestDrawingStyleDuplicateAndInvalid(t *testing.T) {
	result := Parse("pcd 1.0\ndrawingStyle hand-drawn\ndrawingStyle pencil\n")
	if result.Doc == nil || result.Doc.DrawingStyle != "hand-drawn" {
		t.Fatalf("first duplicate must win: %+v", result.Doc)
	}
	if len(result.Diagnostics) != 1 || result.Diagnostics[0].Code != WDuplicateMeta {
		t.Fatalf("duplicate diagnostics = %+v", result.Diagnostics)
	}
	for _, declaration := range []string{`drawingStyle "hand-drawn"`, "drawingStyle 1bad"} {
		result := Parse("pcd 1.0\n" + declaration + "\n")
		if result.Doc != nil {
			t.Fatalf("invalid declaration parsed: %s", declaration)
		}
	}
}
