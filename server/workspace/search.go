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
)

const (
	searchDefault = 2000

	lineLimit = 1000
)

type searchParams struct {
	api.Object

	Folder        string   `json:"folder"`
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

type engine struct {
	args func(searchParams) []string
	read func(line []byte, query searchParams) (path string, found *Match)
}

func (w *Workspace) search(ctx context.Context, _ api.Owner, p searchParams, emit func(Found) error) (searched, error) {
	t, err := w.tree(p.Folder)
	if err != nil {
		return searched{}, err
	}

	if p.Query == "" {
		return searched{}, &api.Error{Code: api.CodeBadRequest, Message: "query is empty"}
	}

	tool, with := "rg", ripgrep

	_, err = exec.LookPath(tool)
	if err != nil {
		if tool, err = userGit(); err != nil {
			return searched{}, err
		}

		with = gitGrep
	}

	ctx, stop := context.WithCancel(ctx)
	defer stop()

	cmd := exec.CommandContext(ctx, tool, with.args(p)...) //nolint:gosec // G204: the query goes in as one argument that can't be read as an option.
	cmd.Dir = t.root

	var said bytes.Buffer

	cmd.Stderr = &said

	out, err := cmd.StdoutPipe()
	if err != nil {
		return searched{}, err
	}

	err = cmd.Start()
	if err != nil {
		return searched{}, err
	}

	var (
		result searched
		file   Found
		count  uint
	)

	flush := func() error {
		if len(file.Matches) == 0 {
			return nil
		}

		sent := file
		file.Matches = nil

		return emit(sent)
	}

	lines := bufio.NewReader(out)

	for err == nil && !result.Truncated {
		var line []byte

		if line, err = lines.ReadBytes('\n'); len(line) == 0 {
			continue
		}

		path, found := with.read(line, p)

		if path = strings.TrimPrefix(path, "./"); path != "" && path != file.Path {
			err = flush()
			if err != nil {
				return searched{}, err
			}

			file.Path = path
		}

		if found == nil {
			continue
		}

		if count++; count > cmp.Or(p.Limit, searchDefault) {
			result.Truncated = true

			break
		}

		file.Matches = append(file.Matches, *found)
	}

	stop()

	if err != nil && !errors.Is(err, io.EOF) {
		return searched{}, err
	}

	err = cmd.Wait()
	if exit, ok := errors.AsType[*exec.ExitError](err); ok && exit.ExitCode() > 1 && !result.Truncated && ctx.Err() == nil {
		return searched{}, &api.Error{Code: api.CodeBadRequest, Message: strings.TrimSpace(said.String())}
	}

	return result, flush()
}

var ripgrep = engine{
	args: func(p searchParams) []string {
		args := []string{"--json", "--no-config", "--hidden", "--glob=!.git"}

		if !p.Regex {
			args = append(args, "--fixed-strings")
		}

		if p.CaseSensitive {
			args = append(args, "--case-sensitive")
		} else {
			args = append(args, "--ignore-case")
		}

		if p.WholeWord {
			args = append(args, "--word-regexp")
		}

		for _, glob := range p.Include {
			args = append(args, "--glob="+glob)
		}

		for _, glob := range p.Exclude {
			args = append(args, "--glob=!"+glob)
		}

		return append(args, "--regexp="+p.Query, "./")
	},
	read: func(line []byte, _ searchParams) (string, *Match) {
		var printed struct {
			Type string `json:"type"`
			Data struct {
				Path       struct{ Text string } `json:"path"`
				Lines      struct{ Text string } `json:"lines"`
				LineNumber int                   `json:"line_number"`
				Submatches []struct{ Start, End int }
			} `json:"data"`
		}

		if err := json.Unmarshal(line, &printed, json.MatchCaseInsensitiveNames(true)); err != nil || printed.Type != "match" || len(printed.Data.Submatches) == 0 || printed.Data.Lines.Text == "" {
			return printed.Data.Path.Text, nil
		}

		text, first := printed.Data.Lines.Text, printed.Data.Submatches[0]

		return printed.Data.Path.Text, &Match{
			Line:   printed.Data.LineNumber,
			Column: 1 + units(text[:first.Start]),
			Length: units(text[first.Start:first.End]),
			Text:   shown(text),
		}
	},
}

var gitGrep = engine{
	args: func(p searchParams) []string {
		args := []string{"-c", "grep.fallbackToNoIndex=true", "grep", "--no-index", "--exclude-standard", "--no-color", "-I", "-z", "--line-number", "--column"}

		if p.Regex {
			args = append(args, "--extended-regexp")
		} else {
			args = append(args, "--fixed-strings")
		}

		if !p.CaseSensitive {
			args = append(args, "--ignore-case")
		}

		if p.WholeWord {
			args = append(args, "--word-regexp")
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

		return args
	},
	read: func(line []byte, p searchParams) (string, *Match) {
		fields := strings.SplitN(string(line), "\x00", 4)
		if len(fields) != 4 || !utf8.ValidString(fields[3]) {
			return "", nil
		}

		number, _ := strconv.Atoi(fields[1])
		column, _ := strconv.Atoi(fields[2])
		text := fields[3]
		found := &Match{Line: number, Column: 1 + units(text[:min(max(column-1, 0), len(text))]), Text: shown(text)}

		if !p.Regex {
			found.Length = units(p.Query)
		}

		return fields[0], found
	},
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
