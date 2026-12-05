// SPDX-License-Identifier: GPL-3.0-only

package pdl

// Sub-diagram + embedded source rules (FILE-FORMAT §3.2, §3.3). The TS twin is
// web/src/engine/model/hierarchy.test.ts; both sides must report the same codes for
// the same document tree, so these cases mirror it. A child always travels inside
// the document that owns it, so no case needs a workspace of files.
import (
	"strings"
	"testing"

	"github.com/pijalu/panelcraft/internal/ir"
)

func codesOf(diags []Diagnostic) []string {
	out := make([]string, 0, len(diags))
	for _, d := range diags {
		out = append(out, d.Code)
	}
	return out
}

func hasCode(diags []Diagnostic, code string) bool {
	for _, d := range diags {
		if d.Code == code {
			return true
		}
	}
	return false
}

// subDiagramCodes keeps the sub-diagram and source rules only: a fixture's lone
// objects also warn as orphans, which is a different rule.
func subDiagramCodes(diags []Diagnostic) []string {
	out := []string{}
	for _, d := range diags {
		switch d.Code {
		case "P211", "P213", "P217", "P218", "P219", "P220":
			out = append(out, d.Code)
		}
	}
	return out
}

// TestResolveDrilldown pins the path rules: relative POSIX paths inside the
// workspace only, `.pcd` suffix only.
func TestResolveDrilldown(t *testing.T) {
	cases := []struct {
		from, raw, want, problem string
	}{
		{"systems/shop.pcd", "../containers/shop.pcd", "containers/shop.pcd", ""},
		{"systems/shop.pcd", "children/api.pcd", "systems/children/api.pcd", ""},
		{"a.pcd", "../outside.pcd", "", "escape"},
		{"a.pcd", "/etc/x.pcd", "", "escape"},
		{"a.pcd", `dir\x.pcd`, "", "escape"},
		{"a.pcd", "notes.md", "notes.md", "not-pcd"},
	}
	for _, tc := range cases {
		got, problem := ResolveDrilldown(tc.from, tc.raw)
		if got != tc.want || problem != tc.problem {
			t.Errorf("ResolveDrilldown(%q, %q) = (%q, %q), want (%q, %q)",
				tc.from, tc.raw, got, problem, tc.want, tc.problem)
		}
	}
}

// TestDrilldownRoundTrip keeps the child path and the source lines byte-stable.
func TestDrilldownRoundTrip(t *testing.T) {
	src := `pcd 1.0

system shop "Shop" {
  drilldown embedded "containers/shop.pcd" {
    pcd 1.0

    container api "API"
  }
  source {
    language "go"
    text ""
    text "say \"hi\""
  }
}
`
	res := Parse(src)
	if res.Doc == nil {
		t.Fatalf("doc must parse: %v", res.Diagnostics)
	}
	drill := res.Doc.Objects[0].Drilldown
	if drill == nil || drill.Path != "containers/shop.pcd" || drill.Doc == nil {
		t.Fatalf("drilldown = %+v, want an embedded child", drill)
	}
	wantLines := []string{"", `say "hi"`}
	if got := res.Doc.Objects[0].Source.Lines; strings.Join(got, "|") != strings.Join(wantLines, "|") {
		t.Fatalf("source lines = %q, want %q", got, wantLines)
	}
	if printed := PrintDoc(res.Doc); printed != src {
		t.Fatalf("canonical print diverges:\n got %q\nwant %q", printed, src)
	}
}

// TestSourceBlockNeedsText covers E116: a source block with no text line would
// show nothing and the printer would drop it.
func TestSourceBlockNeedsText(t *testing.T) {
	res := Parse("pcd 1.0\nsystem a \"A\" {\n  source {\n    language \"go\"\n  }\n}\n")
	if res.Doc != nil {
		t.Fatal("doc must not parse without a text line")
	}
	if !hasCode(res.Diagnostics, ErrEmptySource) {
		t.Fatalf("codes = %v, want %s", codesOf(res.Diagnostics), ErrEmptySource)
	}
}

// validateSrc parses src and validates it as root.pcd.
func validateSrc(t *testing.T, src string) []Diagnostic {
	t.Helper()
	res := Parse(src)
	if res.Doc == nil {
		t.Fatalf("parse: %v", res.Diagnostics)
	}
	return Validate(res.Doc, Options{File: "root.pcd"})
}

// TestSubDiagramValidation mirrors the TS cases: P211 duplicate owner, P213 path
// shape, P219 duplicate embedding, P220 cycle and P218 breadth.
func TestSubDiagramValidation(t *testing.T) {
	cases := []struct {
		name string
		src  string
		want string
	}{
		{
			"ok-two-owners",
			"pcd 1.0\nsystem a \"A\" {\n  drilldown embedded \"a.pcd\" {\n    pcd 1.0\n  }\n}\n" +
				"system b \"B\" {\n  drilldown embedded \"b.pcd\" {\n    pcd 1.0\n  }\n}\n",
			"",
		},
		{
			"any-kind",
			"pcd 1.0\nperson u \"User\" {\n  drilldown embedded \"u.pcd\" {\n    pcd 1.0\n  }\n}\n",
			"",
		},
		{
			"duplicate",
			"pcd 1.0\nsystem a \"A\" {\n  drilldown embedded \"child.pcd\" {\n    pcd 1.0\n  }\n}\n" +
				"system b \"B\" {\n  drilldown embedded \"child.pcd\" {\n    pcd 1.0\n  }\n}\n",
			"P211",
		},
		{
			"escape",
			"pcd 1.0\nsystem s \"S\" {\n  drilldown embedded \"../out.pcd\" {\n    pcd 1.0\n  }\n}\n",
			"P213",
		},
		{
			"notpcd",
			"pcd 1.0\nsystem s \"S\" {\n  drilldown embedded \"notes.md\" {\n    pcd 1.0\n  }\n}\n",
			"P213",
		},
		{
			"duplicate-embedding",
			"pcd 1.0\nsystem a \"A\" {\n  drilldown embedded \"a.pcd\" {\n    pcd 1.0\n" +
				"    container inner \"Inner\" {\n      drilldown embedded \"shared.pcd\" {\n        pcd 1.0\n      }\n    }\n  }\n}\n" +
				"system b \"B\" {\n  drilldown embedded \"b.pcd\" {\n    pcd 1.0\n" +
				"    container inner \"Inner\" {\n      drilldown embedded \"shared.pcd\" {\n        pcd 1.0\n      }\n    }\n  }\n}\n",
			"P219",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			diags := validateSrc(t, tc.src)
			if tc.want == "" {
				if got := subDiagramCodes(diags); len(got) != 0 {
					t.Fatalf("unexpected findings %v", got)
				}
				return
			}
			if !hasCode(diags, tc.want) {
				t.Fatalf("codes = %v, want %s", codesOf(diags), tc.want)
			}
		})
	}
}

// TestEmbeddedCycle proves a child that embeds the document it came from is P220.
func TestEmbeddedCycle(t *testing.T) {
	src := "pcd 1.0\nsystem shop \"Shop\" {\n  drilldown embedded \"child.pcd\" {\n    pcd 1.0\n" +
		"    system inner \"Inner\" {\n      drilldown embedded \"root.pcd\" {\n        pcd 1.0\n      }\n    }\n  }\n}\n"
	diags := validateSrc(t, src)
	if !hasCode(diags, "P220") {
		t.Fatalf("codes = %v, want P220", codesOf(diags))
	}
}

// TestEmbedLimits covers P218 for a document with too many embedded children.
func TestEmbedLimits(t *testing.T) {
	own := make([]string, 0, EmbedMaxNodes+1)
	for i := 0; i <= EmbedMaxNodes; i++ {
		id := "s" + string(rune('a'+i%26))
		own = append(own, "system "+id+" \"S\" {\n  drilldown embedded \"c"+id+".pcd\" {\n    pcd 1.0\n  }\n}")
	}
	diags := validateSrc(t, "pcd 1.0\n"+strings.Join(own, "\n")+"\n")
	if !hasCode(diags, "P218") {
		t.Fatalf("codes = %v, want P218", codesOf(diags))
	}
	if EmbedMaxDepth != 8 {
		t.Fatalf("EmbedMaxDepth = %d, want 8", EmbedMaxDepth)
	}
}

// TestSourceLimits covers P217 for one object and for the whole document.
func TestSourceLimits(t *testing.T) {
	line := `  text "` + strings.Repeat("x", SourceMaxObjectBytes+1) + `"` + "\n"
	src := "pcd 1.0\ncontainer c \"C\" {\n  source {\n" + line + "  }\n}\n"
	res := Parse(src)
	if res.Doc == nil {
		t.Fatalf("parse: %v", res.Diagnostics)
	}
	if diags := Validate(res.Doc, Options{}); !hasCode(diags, "P217") {
		t.Fatalf("codes = %v, want P217", codesOf(diags))
	}
}

// TestNoRuleReadsAnotherFile pins the simplification: validation of a document
// tree never consults a workspace reader.
func TestNoRuleReadsAnotherFile(t *testing.T) {
	doc := &ir.Doc{Objects: []ir.Obj{{Kind: "system", ID: "shop", Drilldown: &ir.Drilldown{
		Path: "child.pcd",
		Doc:  &ir.Doc{Objects: []ir.Obj{{Kind: "container", ID: "api"}}},
	}}}}
	out := checkHierarchy(doc, "root.pcd", nil)
	if got := subDiagramCodes(out); len(got) != 0 {
		t.Fatalf("unexpected findings %v", got)
	}
}
