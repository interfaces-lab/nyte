package workspace

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/programs"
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

type searchLineParser func(line string) (path string, matches []Match)

func (w *Workspace) search(ctx context.Context, _ api.Owner, p searchParams, emit func(Found) error) (searched, error) {
	root, err := rooted(string(p.Folder))
	if err != nil {
		return searched{}, err
	}
	_ = root.Close()
	if p.Query == "" {
		return searched{}, &api.Error{Code: api.CodeBadRequest, Message: "query is empty"}
	}
	runCtx, stop := context.WithCancel(ctx)
	defer stop()
	cmd, ripgrep, err := p.command(runCtx, []string{"--json"}, []string{"-z", "--line-number", "--column"})
	if err != nil {
		return searched{}, err
	}
	parse := parseRG
	if !ripgrep {
		parse = p.parseGitGrep()
	}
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
	if exit, ok := errors.AsType[*exec.ExitError](waited); ok && exit.ExitCode() > 1 && !passedOver(exit, &stderr) && !result.Truncated && ctx.Err() == nil {
		said := strings.TrimSpace(stderr.String())
		// rg begins so, and git grep names the option the pattern came in.
		if p.Regex && (strings.HasPrefix(said, "rg: regex parse error") || strings.HasPrefix(said, "fatal: -e option")) {
			said = "Invalid pattern"
		}
		return searched{}, &api.Error{Code: api.CodeBadRequest, Message: said}
	}
	return result, nil
}

// command is the search as ripgrep runs it, or as git grep does on a machine
// without ripgrep. rg and git say how each writes what it finds.
func (p searchParams) command(ctx context.Context, rg, git []string) (cmd *exec.Cmd, ripgrep bool, err error) {
	var args, flags []string
	if !p.Regex {
		flags = append(flags, "--fixed-strings")
	}
	if !p.CaseSensitive {
		flags = append(flags, "--ignore-case")
	}
	if p.WholeWord {
		flags = append(flags, "--word-regexp")
	}
	if found, lookErr := programs.Find(ctx, "rg", string(p.Folder)); lookErr == nil {
		args = append(slices.Concat(rg, []string{"--no-config", "--no-messages", "--hidden", "--glob=!.git"}), flags...)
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
		cmd = exec.CommandContext(ctx, found, append(args, "--regexp="+p.Query, "./")...) //nolint:gosec // G204: the query goes in as one argument that can't be read as an option.
		cmd.Dir = string(p.Folder)
		return cmd, true, nil
	}
	tool, err := userGit()
	if err != nil {
		return nil, false, err
	}
	args = append(slices.Concat([]string{"-c", "grep.fallbackToNoIndex=true", "grep", "--no-index", "--exclude-standard", "--no-color", "-I"}, git), flags...)
	if p.Regex {
		// An extended regexp reads \d and \w as the letters d and w, and finds
		// nothing where ripgrep finds a match.
		args = append(args, "--perl-regexp")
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
	cmd = exec.CommandContext(ctx, tool, args...) //nolint:gosec // G204: the query goes in as one argument that can't be read as an option.
	cmd.Dir = string(p.Folder)
	// git reads text as bytes outside a UTF-8 locale, and a server the app
	// started from the Dock may have none.
	cmd.Env = append(cmd.Environ(), "LC_ALL=C.UTF-8")
	return cmd, false, nil
}

// passedOver says that rg exited as it did only because it couldn't read a
// file or a folder, which it goes on without: --no-messages leaves nothing
// but a bad pattern or glob for it to write.
func passedOver(exit *exec.ExitError, stderr *bytes.Buffer) bool {
	return exit.ExitCode() == 2 && stderr.Len() == 0
}

// Mention is text to look for in a folder's files, as files.search reads them.
type Mention struct {
	Text          string
	CaseSensitive bool
	WholeWord     bool
}

// Mentioning lists the files under folder whose text has m in it, among the
// files files.search reads, sorted by path. It reads the files on disk, so
// text that is only in a document isn't found, nor is a file that can't be read.
func Mentioning(ctx context.Context, folder string, m Mention) ([]string, error) {
	p := searchParams{Folder: abs.Path(folder), Query: m.Text, CaseSensitive: m.CaseSensitive, WholeWord: m.WholeWord}
	cmd, _, err := p.command(ctx, []string{"--files-with-matches", "--null"}, []string{"-z", "--files-with-matches"})
	if err != nil {
		return nil, err
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if exit, ok := errors.AsType[*exec.ExitError](err); ok && (exit.ExitCode() == 1 || passedOver(exit, &stderr)) {
		err = nil
	}
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("searching %s for %q: %w: %s", folder, m.Text, err, strings.TrimSpace(stderr.String()))
	}
	var files []string
	for name := range strings.SplitSeq(string(out), "\x00") {
		if name != "" {
			files = append(files, strings.TrimPrefix(name, "./"))
		}
	}
	slices.Sort(files)
	return files, nil
}

func scanSearch(out io.Reader, limit uint, parse searchLineParser, emit func(Found) error) (searched, error) {
	var (
		result searched
		found  Found
		count  uint
	)
	lines := bufio.NewReader(out)
scan:
	for {
		line, err := lines.ReadString('\n')
		path, matches := parse(line)
		path = strings.TrimPrefix(path, "./")
		for _, match := range matches {
			if path != found.Path && len(found.Matches) > 0 {
				if err := emit(found); err != nil {
					return searched{}, err
				}
				found.Matches = nil
			}
			found.Path = path
			if count++; count > limit {
				result.Truncated = true
				break scan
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

// parseRG reads a line of rg --json: every match ripgrep found in a line.
func parseRG(line string) (string, []Match) {
	var m struct {
		Type string
		Data struct {
			Path, Lines struct{ Text string }
			LineNumber  int `json:"line_number"`
			Submatches  []struct{ Start, End int }
		}
	}
	if json.Unmarshal([]byte(line), &m, json.MatchCaseInsensitiveNames(true)) != nil || m.Type != "match" || m.Data.Lines.Text == "" {
		return "", nil
	}
	text, cut := m.Data.Lines.Text, shown(m.Data.Lines.Text)
	matches := make([]Match, 0, len(m.Data.Submatches))
	for _, sub := range m.Data.Submatches {
		if sub.Start < 0 || sub.Start > sub.End || sub.End > len(text) {
			return "", nil
		}
		matches = append(matches, Match{Line: m.Data.LineNumber, Column: 1 + units(text[:sub.Start]), Length: units(text[sub.Start:sub.End]), Text: cut})
	}
	return m.Data.Path.Text, matches
}

// parseGitGrep reads a line of git grep -z --line-number --column, which
// gives the column of a line's first match and not its length. For a query
// taken as written, the length is the query's, and the line's other matches
// are found here, with --word-regexp's rule that a word is ASCII letters,
// digits and underscores. A regex is left at its first match, with no length.
func (p searchParams) parseGitGrep() searchLineParser {
	queryLen := 0
	var others *regexp.Regexp
	if !p.Regex {
		queryLen = units(p.Query)
		expr := regexp.QuoteMeta(p.Query)
		if !p.CaseSensitive {
			expr = "(?i)" + expr
		}
		others = regexp.MustCompile(expr)
	}
	return func(line string) (string, []Match) {
		fields := strings.SplitN(line, "\x00", 4)
		if len(fields) != 4 || !utf8.ValidString(fields[3]) {
			return "", nil
		}
		n, _ := strconv.Atoi(fields[1])
		col, _ := strconv.Atoi(fields[2])
		text := strings.TrimRight(fields[3], "\r\n")
		start := min(max(col-1, 0), len(text))
		matches := []Match{{Line: n, Column: 1 + units(text[:start]), Length: queryLen, Text: shown(text)}}
		if others == nil {
			return fields[0], matches
		}
		from := min(start+len(p.Query), len(text))
		for _, at := range others.FindAllStringIndex(text[from:], -1) {
			begin, end := from+at[0], from+at[1]
			if p.WholeWord && (begin > 0 && wordByte(text[begin-1]) || end < len(text) && wordByte(text[end])) {
				continue
			}
			matches = append(matches, Match{Line: n, Column: 1 + units(text[:begin]), Length: units(text[begin:end]), Text: matches[0].Text})
		}
		return fields[0], matches
	}
}

// wordByte says b is a letter, digit or underscore in ASCII, as git grep
// --word-regexp reads a word.
func wordByte(b byte) bool {
	return b == '_' || '0' <= b && b <= '9' || 'a' <= b|0x20 && b|0x20 <= 'z'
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
