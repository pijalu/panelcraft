// SPDX-License-Identifier: GPL-3.0-only

package pdl

import (
	"strings"
	"testing"

	"github.com/pijalu/panelcraft/internal/ir"
)

const singleOwnerSource = `pcd 1.0

person o1 "Person Grub"
container o2 "Container 2"

o1 -uses-> o2 : "Magic" as l3 {
  style {
    head diamond
    route curved
  }
}

flow "Custom flow" as flow1 {
  l3 : "" flip presentation {
    description "Narration"
  }
}
`

func parseSingleOwner(t *testing.T, source string) *ir.Doc {
	t.Helper()
	result := Parse(source)
	if result.Doc == nil {
		t.Fatalf("parse failed: %+v", result.Diagnostics)
	}
	if len(result.Diagnostics) != 0 {
		t.Fatalf("unexpected diagnostics: %+v", result.Diagnostics)
	}
	return result.Doc
}

func TestReferenceOnlyMessageStep(t *testing.T) {
	doc := parseSingleOwner(t, singleOwnerSource)
	step := doc.Flows[0].Steps[0]
	if step.Type != "msg" || step.LinkRef != "l3" || step.Label == nil || *step.Label != "" || !step.Flip {
		t.Fatalf("unexpected message step: %+v", step)
	}
	if got := PrintDoc(doc); got != singleOwnerSource {
		t.Fatalf("canonical print diverges:\n%s\nwant:\n%s", got, singleOwnerSource)
	}
	encoded, err := ir.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	json := string(encoded)
	if strings.Contains(json, `"descriptionLines"`) || strings.Count(json, `"from"`) != 1 {
		t.Fatalf("message copied relation or prose state: %s", json)
	}
}

func TestSupersededFormsAreRejected(t *testing.T) {
	tests := map[string]string{
		"arrow message":   strings.Replace(singleOwnerSource, "l3 :", "o1 -> o2 as l3 :", 1),
		"direction":       "pcd 1.0\ndirection TB\n",
		"top-level style": "pcd 1.0\nsystem a \"A\"\nstyle a { fill #fff }\n",
		"bare dashed":     "pcd 1.0\nsystem a \"A\"\nsystem b \"B\"\na -> b {\n  style {\n    dashed\n  }\n}\n",
		"block label":     "pcd 1.0\nsystem a \"A\"\nsystem b \"B\"\na -> b {\n  label \"duplicate\"\n}\n",
	}
	for name, source := range tests {
		t.Run(name, func(t *testing.T) {
			if result := Parse(source); result.Doc != nil {
				t.Fatalf("superseded form parsed: %s", PrintDoc(result.Doc))
			}
		})
	}
}

func TestSingleOwnerCanonicalState(t *testing.T) {
	doc := parseSingleOwner(t, "pcd 1.0\nlayout auto TB\n")
	if doc.Layout == nil || doc.Layout.Directive == nil || doc.Layout.Directive.Dir != "TB" {
		t.Fatalf("layout direction not retained: %+v", doc.Layout)
	}
	encoded, err := ir.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), `"direction"`) {
		t.Fatalf("duplicate direction state: %s", encoded)
	}

	notes := parseSingleOwner(t, "pcd 1.0\nflow \"F\" as f {\n  description {\n    text \"Heading\"\n    text \"\"\n    text \"Body\"\n  }\n}\n")
	if notes.Flows[0].Description == nil || *notes.Flows[0].Description != "Heading\n\nBody" {
		t.Fatalf("notes did not use one string: %+v", notes.Flows[0])
	}
	oneLine := parseSingleOwner(t, "pcd 1.0\nflow \"F\" as f {\n  description {\n    text \"Summary\"\n  }\n}\n")
	if got := PrintDoc(oneLine); !strings.Contains(got, `description "Summary"`) || strings.Contains(got, `text "Summary"`) {
		t.Fatalf("single-line notes did not canonicalise: %s", got)
	}
}

func TestReferenceValidationRequiresUniqueLinkIDs(t *testing.T) {
	missing := parseSingleOwner(t, strings.Replace(singleOwnerSource, "as l3 {", "as other {", 1))
	assertDiagnosticCode(t, Validate(missing, Options{}), "P104")
	duplicate := parseSingleOwner(t, strings.Replace(singleOwnerSource, "flow \"Custom flow\"", "o1 -> o2 as l3\nflow \"Custom flow\"", 1))
	assertDiagnosticCode(t, Validate(duplicate, Options{}), "P100")
}

func assertDiagnosticCode(t *testing.T, diagnostics []Diagnostic, code string) {
	t.Helper()
	for _, diagnostic := range diagnostics {
		if diagnostic.Code == code {
			return
		}
	}
	t.Fatalf("missing diagnostic %s: %+v", code, diagnostics)
}
