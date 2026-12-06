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
	// searchDefault is how many matches files.search finds when the caller
	// gives no limit: more than anyone reads, few enough to send at once.
	searchDefault = 2000

	// lineLimit is the most bytes of a matching line that are sent. A
	// longer one is a minified file, and nobody reads it in a result list.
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

// Found is one file's matches.
type Found struct {
	api.Object

	Path    string  `json:"path"`
	Matches []Match `json:"matches"`
}

// Match is one place a line matches. Line and Column count from 1, and
// Column and Length count UTF-16 units, as a JavaScript string does. Text
// is the line, cut when it is very long. Length is 0 when the engine didn't
// say where the match ends.
type Match struct {
	Line   int    `json:"line"`
	Column int    `json:"column"`
	Length int    `json:"length"`
	Text   string `json:"text"`
}

type searched struct {
	api.Object

	// Truncated says there were more matches than the limit.
	Truncated bool `json:"truncated,omitzero"`
}

// engine is a search tool on the user's machine: how to start it for a
// search, and how to read a line it prints. A line gives a match, or says
// which file the matches after it are in, or neither.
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

	// ripgrep is the fast one and most machines that write code have it.
	// git is on every one, and searches the same files a little slower.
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

	// Both tools exit with 1 when nothing matched and with 2 or more when
	// they couldn't search, which is nearly always a pattern they can't read.
	err = cmd.Wait()
	if exit, ok := errors.AsType[*exec.ExitError](err); ok && exit.ExitCode() > 1 && !result.Truncated && ctx.Err() == nil {
		return searched{}, &api.Error{Code: api.CodeBadRequest, Message: strings.TrimSpace(said.String())}
	}

	return result, flush()
}

// ripgrep searches hidden files too, as an editor does, and leaves out what
// git ignores and the git directory. It takes no configuration of the
// user's, which could change what it prints.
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

		// Without a path ripgrep searches its standard input.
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

		// A path or a line that isn't UTF-8 is printed as bytes, and has no
		// text here: it is left out.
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

// gitGrep searches the same files with git: everything in the folder that
// git doesn't ignore, whether or not the folder is in a repository. It reads
// extended regular expressions, which are not quite ripgrep's, and says only
// where a match starts.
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

		// A pattern without a slash matches a name in any folder, as it
		// does for ripgrep.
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

// units counts the UTF-16 units of text.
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

// shown is a matching line as a result list shows it: without its line
// ending, and cut at a whole character when it is very long.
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
