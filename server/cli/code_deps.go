package cli

import (
	"encoding/json/v2"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/spf13/cobra"
)

const depsHelp = `The project is the one <PATH> is in, the folder's when absent, and its
manifest the nearest above <PATH> that the language server reads: go.mod for
gopls. A folder with none there and some under it answers unavailable and
lists them. The language server runs its language's own tools, for gopls the
go command, which reach the network: the module proxy, and for
vulnerabilities the vulnerability database. The TypeScript servers answer
unavailable.`

// manifest is the params that say which project's manifest a command is
// about: the path given, when one is.
func (s codeScope) manifest(args []string) (map[string]any, error) {
	if len(args) == 0 {
		return map[string]any{}, nil
	}
	path, err := s.inside(args[0])
	if path == "." {
		return map[string]any{}, err
	}
	return map[string]any{"path": path}, err
}

func (e *env) depsCommand() *cobra.Command {
	var upgrades, vulnerabilities bool
	cmd := e.codeCommand("deps [<PATH>]", "List the upgrades and known vulnerabilities of dependencies",
		"Each row is a dependency a newer version of is to be had, at the line of\nthe manifest that names it:\n  <PATH>:<LINE>:<COLUMN> upgrade <MODULE> <VERSION> to <LATEST>\nor a known weakness in a version in use:\n  <PLACE> vulnerability <ID> <MODULE> <VERSION>, fixed in <FIXED>, <REACH>:\n  <SUMMARY>\n<REACH> says how the code gets to it: reaches <FUNCTION>, with the call\nthat leads to the weak function as the place; imported and not called; or\nrequired and not imported, both with the manifest as the place. --upgrades\nor --vulnerabilities lists the one kind. Nothing is changed: nyte code\nupgrade takes a row's module and the version to ask for.\n\n"+depsHelp+"\n\ngopls says nothing when it can't reach the proxy, so an answer with no\nupgrade is partial.\n\n"+answerHelp,
		"  List both for the project of the folder:\n    nyte code deps\n\n  List the vulnerabilities of the project a folder is in:\n    nyte code deps server --vulnerabilities",
		func(cmd *cobra.Command, args []string) error {
			switch {
			case len(args) > 1:
				return usageFor(cmd, cmd.CommandPath()+" takes at most one path")
			case upgrades && vulnerabilities:
				return usageFor(cmd, "--upgrades and --vulnerabilities each list one kind alone; give neither to list both")
			}
			return nil
		},
		func(cmd *cobra.Command, s codeScope, args []string, limit int) error {
			params, err := s.manifest(args)
			if err != nil {
				return err
			}
			switch {
			case upgrades:
				params["what"] = []string{"upgrades"}
			case vulnerabilities:
				params["what"] = []string{"vulnerabilities"}
			}
			r, err := e.ask(cmd.Context(), cmd, s, codeQuestion{method: "code.deps", params: params, rows: "upgrades"})
			if err != nil {
				return err
			}
			q, err := s.dependencies(&r, !vulnerabilities, !upgrades)
			if err != nil {
				return err
			}
			return e.show(q, r, limit)
		})
	cmd.Flags().BoolVar(&upgrades, "upgrades", false, "list the upgrades alone")
	cmd.Flags().BoolVar(&vulnerabilities, "vulnerabilities", false, "list the vulnerabilities alone")
	return cmd
}

// dependencies reads what code.deps answered into rows of the kinds that
// were asked for, and says how they print: each at its place, with what it
// is after it.
func (s codeScope) dependencies(r *codeResult, upgrades, vulnerabilities bool) (codeQuestion, error) {
	var listed struct {
		Manifest string `json:"manifest"`
		Upgrades []struct {
			codeRow
			Module  string `json:"module"`
			Version string `json:"version"`
			Latest  string `json:"latest"`
		} `json:"upgrades"`
		Vulnerabilities []struct {
			ID      string   `json:"id"`
			Summary string   `json:"summary"`
			Module  string   `json:"module"`
			Version string   `json:"version"`
			Fixed   string   `json:"fixed"`
			Reach   string   `json:"reach"`
			Calls   string   `json:"calls"`
			At      *codeRow `json:"at"`
		} `json:"vulnerabilities"`
	}
	if err := json.Unmarshal(r.raw, &listed); err != nil {
		return codeQuestion{}, fmt.Errorf("read the result of code.deps: %w", err)
	}
	r.rows = nil
	for _, u := range listed.Upgrades {
		u.label = "upgrade " + printable(u.Module+" "+u.Version+" to "+u.Latest)
		r.rows = append(r.rows, u.codeRow)
	}
	for _, v := range listed.Vulnerabilities {
		// One that is called is at the call. Any other is in the manifest,
		// which names the module it is in.
		row := codeRow{Path: listed.Manifest}
		fixed, reach := "no version fixes it", "required and not imported"
		if v.Fixed != "" {
			fixed = "fixed in " + v.Fixed
		}
		switch {
		case v.Reach == "called" && v.At != nil:
			row, reach = *v.At, "reaches "+v.Calls
		case v.Reach == "called":
			reach = "reaches " + v.Calls
		case v.Reach == "imported":
			reach = "imported and not called"
		}
		row.label = printable("vulnerability " + v.ID + " " + v.Module + " " + v.Version + ", " + fixed + ", " + reach + ": " + v.Summary)
		r.rows = append(r.rows, row)
	}

	var counts []string
	if upgrades {
		counts = append(counts, counted(len(listed.Upgrades), "upgrade"))
	}
	switch n := len(listed.Vulnerabilities); {
	case !vulnerabilities:
	case n == 1:
		counts = append(counts, "1 vulnerability")
	case n == 0:
		counts = append(counts, "no vulnerabilities")
	default:
		counts = append(counts, strconv.Itoa(n)+" vulnerabilities")
	}
	return codeQuestion{
		line: func(r codeRow) string {
			if r.Line == 0 {
				return s.shown(r.Path) + " " + r.label
			}
			return s.at(r) + " " + r.label
		},
		found: func(codeResult) string { return strings.Join(counts, ", ") + " in " + s.shown(listed.Manifest) },
	}, nil
}

func (e *env) upgradeCommand() *cobra.Command {
	return e.editAction("upgrade [<PATH>] <MODULE> <VERSION>", "Ask for another version of a dependency in the manifest",
		"The manifest asks for <VERSION> of <MODULE>, as nyte code deps lists both,\nand what goes with the manifest changes with it: go.mod and go.sum for\ngopls, which runs go get. No version is looked up, so the same command is\nthe same edit. A version the language server can't get is refused in its\nwords. Nothing is built or checked afterwards.\n\n"+depsHelp+"\n\n"+editHelp,
		"  Ask for the version that fixes a vulnerability:\n    nyte code upgrade golang.org/x/text v0.3.8\n\n  See the edit for the project a folder is in:\n    nyte code upgrade server golang.org/x/text v0.3.8 --plan",
		func(cmd *cobra.Command, args []string) error {
			if (len(args) == 2 || len(args) == 3) && args[len(args)-2] != "" && args[len(args)-1] != "" {
				return nil
			}
			return usageFor(cmd, cmd.CommandPath()+" takes a module and a version, after the project's path when it has one")
		},
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.manifest(args[:len(args)-2])
			if err != nil {
				return codeQuestion{}, err
			}
			params["module"], params["version"] = args[len(args)-2], args[len(args)-1]
			return codeQuestion{method: "code.upgrade", params: params}, nil
		})
}

func (e *env) tidyCommand() *cobra.Command {
	return e.editAction("tidy [<PATH>]", "Make the manifest say what the code needs",
		"The manifest drops the dependencies nothing uses and gains the ones that\nare missing, and what goes with it changes too: for gopls what go mod tidy\ndoes to go.mod and go.sum. A manifest that needs no change says\nso: complete, nothing to change.\n\n"+depsHelp+"\n\n"+editHelp,
		"  Tidy the manifest of the folder's project:\n    nyte code tidy\n\n  See the edit for the project a folder is in:\n    nyte code tidy server --plan",
		func(cmd *cobra.Command, args []string) error {
			if len(args) > 1 || slices.Contains(args, "") {
				return usageFor(cmd, cmd.CommandPath()+" takes at most one path, which isn't empty")
			}
			return nil
		},
		func(s codeScope, args []string) (codeQuestion, error) {
			params, err := s.manifest(args)
			return codeQuestion{method: "code.tidy", params: params}, err
		})
}
