package code

import (
	"bufio"
	"cmp"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/url"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// reportLimit is the longest report of a checker that is read.
const reportLimit = 64 << 20

// reported is a checker's report as its reader read it.
type reported struct {
	findings []noted
	// finished is what the report says of whether the checker ran to its
	// end, and nil when it doesn't say. unfinished is why it did not, in the
	// report's words.
	finished   *bool
	unfinished string
}

// noted is one finding as a report writes it.
type noted struct {
	// path is the file as the report names it: absolute, or relative to the
	// folder the checker ran in. It is empty when the report gives no place.
	path string
	// line and column count from 1, and are 0 where the report gives none.
	// counts is what the report says a column counts, where it says: points
	// for code points.
	line, column int
	counts       string
	// severity is -1 where the report gives none.
	severity              int
	code, source, message string
}

// A reader reads one format of findings, whatever checker wrote it.
// reportReaders are the formats a row's reader can name.
var reportReaders = map[string]func(io.Reader, *CheckerRow) (reported, error){
	"sarif":        readSARIF,
	"react-doctor": readReactDoctor,
	"lines":        readLines,
}

// severityNamed is the severity a report's word for one stands for, or -1.
func severityNamed(word string) int {
	switch strings.ToLower(word) {
	case "error", "err", "fatal":
		return 0
	case "warning", "warn":
		return 1
	case "information", "info", "note":
		return 2
	case "hint", "help", "none":
		return 3
	}
	return -1
}

// readSARIF reads SARIF 2.1.0. A result that passed or does not apply is no
// finding. Whether the checker ran to its end is read from the invocations,
// where a run has them.
func readSARIF(r io.Reader, _ *CheckerRow) (reported, error) {
	type located struct {
		URI       string `json:"uri"`
		URIBaseID string `json:"uriBaseId"`
		Index     *int   `json:"index"`
	}
	var log struct {
		Runs *[]struct {
			Tool struct {
				Driver struct {
					Name  string `json:"name"`
					Rules []struct {
						ID                   string `json:"id"`
						DefaultConfiguration struct {
							Level string `json:"level"`
						} `json:"defaultConfiguration"`
					} `json:"rules"`
				} `json:"driver"`
			} `json:"tool"`
			ColumnKind         string `json:"columnKind"`
			OriginalURIBaseIDs map[string]struct {
				URI string `json:"uri"`
			} `json:"originalUriBaseIds"`
			Artifacts []struct {
				Location located `json:"location"`
			} `json:"artifacts"`
			Invocations []struct {
				ExecutionSuccessful        *bool  `json:"executionSuccessful"`
				ExitCodeDescription        string `json:"exitCodeDescription"`
				ToolExecutionNotifications []struct {
					Level   string `json:"level"`
					Message struct {
						Text string `json:"text"`
					} `json:"message"`
				} `json:"toolExecutionNotifications"`
			} `json:"invocations"`
			Results []struct {
				RuleID    string `json:"ruleId"`
				RuleIndex *int   `json:"ruleIndex"`
				Level     string `json:"level"`
				Kind      string `json:"kind"`
				Message   struct {
					Text string `json:"text"`
				} `json:"message"`
				Locations []struct {
					PhysicalLocation struct {
						ArtifactLocation located `json:"artifactLocation"`
						Region           struct {
							StartLine   int `json:"startLine"`
							StartColumn int `json:"startColumn"`
						} `json:"region"`
					} `json:"physicalLocation"`
				} `json:"locations"`
			} `json:"results"`
		} `json:"runs"`
	}
	if err := json.UnmarshalRead(r, &log); err != nil {
		return reported{}, err
	}
	if log.Runs == nil {
		return reported{}, errors.New("it has no runs")
	}
	var read reported
	for _, run := range *log.Runs {
		for _, invocation := range run.Invocations {
			if invocation.ExecutionSuccessful == nil {
				continue
			}
			if read.finished == nil {
				read.finished = new(true)
			}
			if *invocation.ExecutionSuccessful || !*read.finished {
				continue
			}
			*read.finished = false
			reason := strings.TrimSpace(invocation.ExitCodeDescription)
			for _, notification := range invocation.ToolExecutionNotifications {
				if notification.Level == "error" {
					if text := strings.TrimSpace(notification.Message.Text); text != "" {
						reason = text
						break
					}
				}
			}
			read.unfinished = cmp.Or(reason, "its report says it did not run to its end")
		}
		for _, result := range run.Results {
			if result.Kind == "pass" || result.Kind == "notApplicable" {
				continue
			}
			level := result.Level
			if level == "" && result.RuleIndex != nil && *result.RuleIndex >= 0 && *result.RuleIndex < len(run.Tool.Driver.Rules) {
				level = run.Tool.Driver.Rules[*result.RuleIndex].DefaultConfiguration.Level
			}
			found := noted{severity: severityNamed(cmp.Or(level, "warning")), code: result.RuleID, source: run.Tool.Driver.Name, message: result.Message.Text}
			if len(result.Locations) > 0 {
				at := result.Locations[0].PhysicalLocation
				where := at.ArtifactLocation
				if where.URI == "" && where.Index != nil && *where.Index >= 0 && *where.Index < len(run.Artifacts) {
					where = run.Artifacts[*where.Index].Location
				}
				path, err := uriFile(where.URI)
				if err != nil {
					return reported{}, err
				}
				if base, err := uriFile(run.OriginalURIBaseIDs[where.URIBaseID].URI); err == nil && path != "" && !filepath.IsAbs(path) {
					path = filepath.Join(base, path)
				}
				found.path, found.line, found.column = path, at.Region.StartLine, at.Region.StartColumn
				if run.ColumnKind == "unicodeCodePoints" {
					found.counts = "points"
				}
			}
			read.findings = append(read.findings, found)
		}
	}
	return read, nil
}

// uriFile is the path a report's URI names: that of a file URI, or the URI
// itself, a path relative to where the checker ran.
func uriFile(uri string) (string, error) {
	parsed, err := url.Parse(uri)
	switch {
	case err != nil:
		return "", fmt.Errorf("it names a file as %q, which is no URI", uri)
	case parsed.Scheme != "" && parsed.Scheme != "file":
		return "", fmt.Errorf("it names a file as %q, which is no file", uri)
	}
	return filepath.FromSlash(parsed.Path), nil
}

// readReactDoctor reads the JSON report of react-doctor --json, version 3,
// which has an ID for each finding and says of each project whether all of
// it was checked.
func readReactDoctor(r io.Reader, _ *CheckerRow) (reported, error) {
	var report struct {
		SchemaVersion int   `json:"schemaVersion"`
		OK            *bool `json:"ok"`
		Error         *struct {
			Message string `json:"message"`
		} `json:"error"`
		Projects []struct {
			PackageRoot   string   `json:"packageRoot"`
			Complete      *bool    `json:"complete"`
			SkippedChecks []string `json:"skippedChecks"`
			Diagnostics   []struct {
				ID                 string `json:"id"`
				NormalizedFilePath string `json:"normalizedFilePath"`
				Plugin             string `json:"plugin"`
				Rule               string `json:"rule"`
				Severity           string `json:"severity"`
				Message            string `json:"message"`
				Line               int    `json:"line"`
				Column             int    `json:"column"`
			} `json:"diagnostics"`
		} `json:"projects"`
		SkippedProjects []jsontext.Value `json:"skippedProjects"`
	}
	if err := json.UnmarshalRead(r, &report); err != nil {
		return reported{}, err
	}
	switch {
	case report.SchemaVersion != 3:
		return reported{}, fmt.Errorf("its schemaVersion is %d, and version 3 is read", report.SchemaVersion)
	case report.OK == nil:
		return reported{}, errors.New("it does not say whether it is ok")
	}
	finished := *report.OK
	read := reported{finished: &finished}
	if !finished {
		var reason string
		if report.Error != nil {
			reason = strings.TrimSpace(report.Error.Message)
		}
		read.unfinished = cmp.Or(reason, "react-doctor failed")
	}
	if skipped := len(report.SkippedProjects); skipped > 0 && finished {
		finished, read.unfinished = false, "react-doctor skipped "+count(skipped, "project")
	}
	var seen []string
	for _, project := range report.Projects {
		if (project.Complete == nil || !*project.Complete) && finished {
			finished, read.unfinished = false, "react-doctor did not check all of "+project.PackageRoot
			if len(project.SkippedChecks) > 0 {
				read.unfinished += ": it skipped " + strings.Join(project.SkippedChecks, ", ")
			}
		}
		for _, d := range project.Diagnostics {
			if slices.Contains(seen, d.ID) {
				continue
			}
			seen = append(seen, d.ID)
			read.findings = append(read.findings, noted{
				path: filepath.Join(project.PackageRoot, filepath.FromSlash(d.NormalizedFilePath)), line: d.Line, column: d.Column,
				severity: severityNamed(d.Severity), code: d.Rule, source: d.Plugin, message: d.Message,
			})
		}
	}
	return read, nil
}

// linesPattern reads path:line:column: message, the column optional, as
// compilers and many linters write a finding.
const linesPattern = `^(?P<path>[^\s:]+):(?P<line>\d+):(?:(?P<column>\d+):)?\s*(?:(?P<severity>error|warning|info|note|hint):\s*)?(?P<message>.+)$`

// readLines reads the lines that match the row's pattern, each a finding,
// and leaves the rest. Such output never says whether the checker ran to its
// end.
func readLines(r io.Reader, row *CheckerRow) (reported, error) {
	pattern := regexp.MustCompile(cmp.Or(row.Pattern, linesPattern))
	var read reported
	lines := bufio.NewScanner(r)
	lines.Buffer(nil, 1<<20)
	for lines.Scan() {
		found := pattern.FindStringSubmatch(strings.TrimRight(lines.Text(), "\r"))
		if found == nil {
			continue
		}
		finding := noted{severity: -1}
		for i, name := range pattern.SubexpNames() {
			switch name {
			case "path":
				finding.path = found[i]
			case "line":
				_, _ = fmt.Sscan(found[i], &finding.line)
			case "column":
				_, _ = fmt.Sscan(found[i], &finding.column)
			case "severity":
				finding.severity = severityNamed(found[i])
			case "code":
				finding.code = found[i]
			case "message":
				finding.message = found[i]
			}
		}
		read.findings = append(read.findings, finding)
	}
	return read, lines.Err()
}
