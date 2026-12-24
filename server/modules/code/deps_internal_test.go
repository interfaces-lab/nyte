package code

import (
	"os"
	"slices"
	"testing"
)

// The result is what gopls 0.24 answered gopls.vulncheck with for a module
// that requires golang.org/x/text v0.3.0 and calls
// language.ParseAcceptLanguage, read against testdata/vulndb: two advisories
// written there by hand after GO-2021-0113 and GO-2022-1059, so that the
// check ran without the network.
func TestGovulncheckFindingsAreOneRowForEachWeaknessWithHowFarTheCodeReachesIt(t *testing.T) {
	t.Parallel()
	result, err := os.ReadFile("testdata/gopls-vulncheck.json")
	if err != nil {
		t.Fatal(err)
	}
	found, err := vulnerabilityReaders["govulncheck"](result)
	if err != nil {
		t.Fatal(err)
	}
	want := []Vulnerability{
		{
			ID: "GO-2021-0113", Aliases: []string{"CVE-2021-38561", "GHSA-ppp9-7jff-5vj2"}, Summary: "Out-of-bounds read in golang.org/x/text/language",
			Module: "golang.org/x/text", Version: "v0.3.0", Fixed: "v0.3.7", Reach: "called", Calls: "golang.org/x/text/language.ParseAcceptLanguage",
			At: &Site{Location{Path: "main.go", Line: 11, Column: 46}},
		},
		{
			ID: "GO-2022-1059", Aliases: []string{"CVE-2022-32149", "GHSA-69ch-w2m2-3vjp"}, Summary: "Denial of service via crafted Accept-Language header in golang.org/x/text/language",
			Module: "golang.org/x/text", Version: "v0.3.0", Fixed: "v0.3.8", Reach: "called", Calls: "golang.org/x/text/language.ParseAcceptLanguage",
			At: &Site{Location{Path: "main.go", Line: 11, Column: 46}},
		},
	}
	same := func(a, b Vulnerability) bool {
		return a.ID == b.ID && slices.Equal(a.Aliases, b.Aliases) && a.Summary == b.Summary && a.Module == b.Module && a.Version == b.Version && a.Fixed == b.Fixed && a.Reach == b.Reach && a.Calls == b.Calls && *a.At == *b.At
	}
	if !slices.EqualFunc(found, want, same) {
		t.Errorf("the findings read as\n%+v\nwant\n%+v", found, want)
	}

	// A weakness the code only imports the package of, or only requires the
	// module of, is said so, with no call.
	lesser := `{"Result": {"Findings": [
		{"osv": "GO-1", "fixed_version": "v2", "trace": [{"module": "m", "version": "v1"}]},
		{"osv": "GO-1", "fixed_version": "v2", "trace": [{"module": "m", "version": "v1", "package": "m/p"}]},
		{"osv": "GO-2", "trace": [{"module": "m", "version": "v1"}]}
	]}}`
	found, err = vulnerabilityReaders["govulncheck"]([]byte(lesser))
	if err != nil || len(found) != 2 || found[0].Reach != "imported" || found[0].Calls != "" || found[0].At != nil || found[1].Reach != "required" || found[1].Fixed != "" {
		t.Errorf("findings without a call read as %+v (%v), want one imported and one required", found, err)
	}
	if _, err := vulnerabilityReaders["govulncheck"]([]byte(`[]`)); err == nil {
		t.Error("a result that is no object was read")
	}
}
