package workspace

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"io"
	"os/exec"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
)

const (
	searchDefault = 2000
	lineLimit     = 1000
)

type searchParams struct {
	api.Object
	Folder        abs.Path `json:"folder"`
	Query         string   `json:"query"`
	Regex         bool     `json:"regex,omitzero"`
	CaseSensitive bool     `json:"case_sensitive,omitzero"`
	WholeWord     bool     `json:"whole_word,omitzero"`
	Include       []string `json:"include,omitzero"`
	Exclude       []string `json:"exclude,omitzero"`
	Limit         uint     `json:"limit,omitzero"`
}

type Found struct {
	api.Object
	Path    string  `json:"path"`
	Matches []Match `json:"matches"`
}

type Match struct {
	Line   int    `json:"line"`
	Column int    `json:"column"`
	Length int    `json:"length"`
	Text   string `json:"text"`
}

type searched struct {
	api.Object
	Truncated bool `json:"truncated,omitzero"`
}

type searchLineParser func(line string) (path string, match Match, ok bool)

func (w *Workspace) search(ctx context.Context, _ api.Owner, p searchParams, emit func(Found) error) (searched, error) {
	root, err := rooted(string(p.Folder))
	if err != nil {
		return searched{}, err
	}
	_ = root.Close()
	if p.Query == "" {
		return searched{}, &api.Error{Code: api.CodeBadRequest, Message: "query is empty"}
	}
	var flags []string
	if !p.Regex {
		flags = append(flags, "--fixed-strings")
	}
	if !p.CaseSensitive {
		flags = append(flags, "--ignore-case")
	}
	if p.WholeWord {
		flags = append(flags, "--word-regexp")
	}
	var (
		tool  string
		args  []string
		parse searchLineParser
	)
	if rg, lookErr := exec.LookPath("rg"); lookErr == nil {
		tool = rg
		args = append([]string{"--json", "--no-config", "--hidden", "--glob=!.git"}, flags...)
		if p.CaseSensitive {
			args = append(args, "--case-sensitive")
		}
		for _, glob := range p.Include {
			args = append(args, "--glob="+glob)
		}
		for dir := range systemDirs(string(p.Folder)) {
			args = append(args, "--glob=!/"+dir)
		}
		for _, glob := range p.Exclude {
			args = append(args, "--glob=!"+glob)
		}
		args = append(args, "--regexp="+p.Query, "./")
		parse = parseRG
	} else {
		if tool, err = userGit(); err != nil {
			return searched{}, err
		}
		args = append([]string{"-c", "grep.fallbackToNoIndex=true", "grep", "--no-index", "--exclude-standard", "--no-color", "-I", "-z", "--line-number", "--column"}, flags...)
		if p.Regex {
			args = append(args, "--extended-regexp")
		}
		args = append(args, "-e", p.Query, "--")
		anywhere := func(glob string) string {
			if strings.Contains(glob, "/") {
				return glob
			}
			return "**/" + glob
		}
		for _, glob := range p.Include {
			args = append(args, ":(glob)"+anywhere(glob))
		}
		if len(p.Include) == 0 {
			args = append(args, ".")
		}
		for _, glob := range p.Exclude {
			args = append(args, ":(glob,exclude)"+anywhere(glob))
		}
		for dir := range systemDirs(string(p.Folder)) {
			args = append(args, ":(top,exclude)"+dir)
		}
		queryLen := 0
		if !p.Regex {
			queryLen = units(p.Query)
		}
		parse = func(line string) (string, Match, bool) {
			fields := strings.SplitN(line, "\x00", 4)
			if len(fields) != 4 || !utf8.ValidString(fields[3]) {
				return "", Match{}, false
			}
			n, _ := strconv.Atoi(fields[1])
			col, _ := strconv.Atoi(fields[2])
			text := fields[3]
			return fields[0], Match{Line: n, Column: 1 + units(text[:min(max(col-1, 0), len(text))]), Length: queryLen, Text: shown(text)}, true
		}
	}
	runCtx, stop := context.WithCancel(ctx)
	defer stop()
	cmd := exec.CommandContext(runCtx, tool, args...) //nolint:gosec // G204: the query goes in as one argument that can't be read as an option.
	cmd.Dir = string(p.Folder)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		return searched{}, err
	}
	if err := cmd.Start(); err != nil {
		return searched{}, err
	}
	result, err := scanSearch(out, cmp.Or(p.Limit, searchDefault), parse, emit)
	stop()
	waited := cmd.Wait()
	if err != nil {
		return searched{}, err
	}
	if exit, ok := errors.AsType[*exec.ExitError](waited); ok && exit.ExitCode() > 1 && !result.Truncated && ctx.Err() == nil {
		return searched{}, &api.Error{Code: api.CodeBadRequest, Message: strings.TrimSpace(stderr.String())}
	}
	return result, nil
}

func scanSearch(out io.Reader, limit uint, parse searchLineParser, emit func(Found) error) (searched, error) {
	var (
		result searched
		found  Found
		count  uint
	)
	lines := bufio.NewReader(out)
	for {
		line, err := lines.ReadString('\n')
		if path, match, ok := parse(line); ok {
			path = strings.TrimPrefix(path, "./")
			if path != found.Path && len(found.Matches) > 0 {
				if err := emit(found); err != nil {
					return searched{}, err
				}
				found.Matches = nil
			}
			found.Path = path
			if count++; count > limit {
				result.Truncated = true
				break
			}
			found.Matches = append(found.Matches, match)
		}
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return searched{}, err
		}
	}
	if len(found.Matches) > 0 {
		return result, emit(found)
	}
	return result, nil
}

func parseRG(line string) (string, Match, bool) {
	var m struct {
		Type string
		Data struct {
			Path, Lines struct{ Text string }
			LineNumber  int `json:"line_number"`
			Submatches  []struct{ Start, End int }
		}
	}
	if json.Unmarshal([]byte(line), &m, json.MatchCaseInsensitiveNames(true)) != nil || m.Type != "match" || len(m.Data.Submatches) == 0 || m.Data.Lines.Text == "" {
		return "", Match{}, false
	}
	text, first := m.Data.Lines.Text, m.Data.Submatches[0]
	if first.Start < 0 || first.Start > first.End || first.End > len(text) {
		return "", Match{}, false
	}
	return m.Data.Path.Text, Match{Line: m.Data.LineNumber, Column: 1 + units(text[:first.Start]), Length: units(text[first.Start:first.End]), Text: shown(text)}, true
}

func units(text string) int {
	count := 0
	for _, r := range text {
		count++
		if r > 0xFFFF {
			count++
		}
	}
	return count
}

func shown(line string) string {
	line = strings.TrimRight(line, "\r\n")
	if len(line) <= lineLimit {
		return line
	}
	cut := lineLimit
	for cut > 0 && !utf8.RuneStart(line[cut]) {
		cut--
	}
	return line[:cut]
}
