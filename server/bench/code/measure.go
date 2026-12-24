//go:build codebench

package main

import (
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// A call is one tool call of a trial, kept on its record so the trial's
// measures can be counted again from it.
type call struct {
	// ID is the provider's for the call, and At when the model made it, in
	// seconds from the prompt, where the suite reads that.
	ID string  `json:"id,omitzero"`
	At float64 `json:"at,omitzero"`
	// Name is the tool as the server names it: shell, read, edit, search and
	// find_files for Claude Code's Bash, Read, Edit, Grep and Glob.
	Name string `json:"name"`
	// Command is the command line of a call that ran one.
	Command string `json:"command,omitzero"`
	// Path is the file or folder a read, an edit or a search named, and
	// Pattern what a search looked for.
	Path    string `json:"path,omitzero"`
	Pattern string `json:"pattern,omitzero"`
	Outcome string `json:"outcome,omitzero"`
	// Output is the end of what a command that names nyte code or nyte test
	// printed, kept for a reader of the record. Nothing is counted from it.
	Output string `json:"output,omitzero"`
}

// A use is one command of the engine as a trial ran it, in the order the
// commands ended.
type use struct {
	// Command is the word after nyte code, or test for nyte test, and Subject
	// its first argument: a symbol, a file or a path.
	Command string `json:"command"`
	Subject string `json:"subject,omitzero"`
	Exit    int    `json:"exit"`
	// Step is the tool call that ran it, from 1, and 0 when no call's command
	// line shows it, as when a script ran it.
	Step int `json:"step,omitzero"`
	// Confirmed says a text search for the symbol's name came after an answer
	// that was complete: "same" when it was in the same tool call, written
	// before the answer was read, and "next" when it was in one of the two
	// calls after. It is "" when there was none, when the answer was not
	// complete, and when the symbol was given as a place, which has no name
	// to look for.
	Confirmed string `json:"confirmed,omitzero"`
}

// measures are counted from a trial's tool calls and from what the shim saw.
type measures struct {
	// Steps is every tool call.
	Steps int `json:"steps"`
	// Engine is the engine's commands the trial ran, by command, and Exits the
	// same by command and exit code, as "refs 0".
	Engine map[string]int `json:"engine,omitzero"`
	Exits  map[string]int `json:"exits,omitzero"`
	// Uses is those commands in order.
	Uses []use `json:"uses,omitzero"`
	// Complete, Partial and Unavailable are the answers that exited 0, 4 and 5.
	// Errors are the ones that exited 3: check found errors, or a test failed.
	// Misused are the commands that exited 2: they couldn't run as given, as
	// with a mistyped address or a name several symbols share. Failed are the
	// ones that exited 1, as with a name no symbol has.
	Complete    int `json:"complete,omitzero"`
	Errors      int `json:"found_errors,omitzero"`
	Partial     int `json:"partial,omitzero"`
	Unavailable int `json:"unavailable,omitzero"`
	Misused     int `json:"misused,omitzero"`
	Failed      int `json:"failed,omitzero"`
	// Confirmed counts the complete answers a text search for the same name
	// followed, in the same call or the next two.
	Confirmed int `json:"confirmed,omitzero"`
	// Direct is the language servers the agent reached without nyte code:
	// gopls, tsc --lsp, tsgo --lsp or typescript-language-server at the head
	// of a pipeline, and Claude Code's own LSP tool. Either arm can.
	Direct int `json:"direct,omitzero"`
	// SkillRead says a call read the skill's SKILL.md.
	SkillRead bool `json:"skill_read,omitzero"`
	// Searches is grep, rg, ag, ack, find, fd and git grep at the head of a
	// pipeline, and the agent's own search and file-finding tools.
	Searches int `json:"searches,omitzero"`
	// Reads is the agent's own read tool, and cat, head, tail, less, more, bat,
	// nl and sed -n at the head of a pipeline with a file to read.
	Reads int `json:"reads,omitzero"`
	Edits int `json:"edits,omitzero"`
	// ShellEdits is the shell calls that change files: sed -i, perl -i, git mv,
	// git rm, git apply, mv, rm, cp, tee, patch, gofmt -w, goimports -w, a
	// redirection to a file outside /tmp, and a script given to python, perl
	// or node that writes. EngineEdits is the engine's commands that made one.
	ShellEdits  int `json:"shell_edits,omitzero"`
	EngineEdits int `json:"engine_edits,omitzero"`
	// FirstEdit is when the first of any of these was, in seconds from the
	// prompt, where the calls have times, and 0 when there was none.
	FirstEdit float64 `json:"first_edit,omitzero"`
	// Rereads is the reads of a file read before, and MostRead how often the
	// file read most was read, when one was read again.
	Rereads  int `json:"rereads,omitzero"`
	MostRead int `json:"most_read,omitzero"`
	// Refused is the engine's commands a nyte without the engine was asked for.
	Refused int `json:"engine_refused,omitzero"`
}

// changers are the commands of nyte code that edit files.
var changers = []string{"rename", "extract", "inline", "move", "signature", "act", "fix", "implement", "generate", "format", "imports", "upgrade", "tidy"}

var (
	writesTo  = regexp.MustCompile(`(?:^|[^0-9&<>=-])>{1,2}\s*([^\s&>|;()]+)`)
	writeCall = regexp.MustCompile(`\bwrite(?:_text|File|FileSync|lines)?\(|\bprint\s+\{?\$?\w*OUT`)
	quoted    = regexp.MustCompile(`'[^']*'|"[^"]*"`)
)

// shellEdits says whether a shell command changes files of the copy, as far as
// its text shows. A script file it runs is not looked into.
func shellEdits(command string) bool {
	for _, words := range heads(command) {
		if words = bare(words); len(words) == 0 {
			continue
		}
		name, args := filepath.Base(words[0]), words[1:]
		has := func(want func(arg string) bool) bool { return slices.ContainsFunc(args, want) }
		inTmp := has(func(arg string) bool { return strings.Contains(arg, "/tmp/") || strings.Contains(arg, "$TMPDIR") })
		switch {
		case (name == "sed" || name == "perl" || name == "gsed") && has(func(arg string) bool {
			return strings.HasPrefix(arg, "-") && !strings.HasPrefix(arg, "--") && strings.Contains(arg, "i") || strings.HasPrefix(arg, "--in-place")
		}):
			return true
		case name == "git" && len(args) > 0 && slices.Contains([]string{"mv", "rm", "apply", "checkout", "restore", "revert", "reset", "stash"}, args[0]):
			return true
		case slices.Contains([]string{"mv", "rm", "cp", "tee", "patch"}, name) && !inTmp:
			return true
		case (name == "gofmt" || name == "goimports" || name == "gofumpt") && slices.Contains(args, "-w"), name == "go" && len(args) > 0 && args[0] == "fmt":
			return true
		case (strings.HasPrefix(name, "python") || name == "perl" || name == "node") && writeCall.MatchString(command):
			return true
		}
	}
	// A redirection is read from the first line of a here-document's command
	// and not from its text.
	first, _, isDoc := strings.Cut(command, "<<")
	if isDoc {
		line, _, _ := strings.Cut(command[len(first):], "\n")
		first += " " + line
	}
	for _, to := range writesTo.FindAllStringSubmatch(quoted.ReplaceAllString(first, "x"), -1) {
		if to[1] != "/dev/null" && !strings.Contains(to[1], "tmp/") && !strings.Contains(to[1], "$TMPDIR") {
			return true
		}
	}
	return false
}

// readFiles are the files a call reads, as it names them.
func readFiles(c call) []string {
	if c.Command == "" {
		if strings.EqualFold(c.Name, "read") && c.Path != "" {
			return []string{c.Path}
		}
		return nil
	}
	var files []string
	at := ""
	for _, words := range heads(c.Command) {
		if words = bare(words); len(words) == 0 {
			continue
		}
		name, args := filepath.Base(words[0]), words[1:]
		if name == "cd" && len(args) > 0 {
			at = args[0]
			continue
		}
		if !slices.Contains(readers, name) && (name != "sed" || !slices.Contains(args, "-n")) {
			continue
		}
		for i := 0; i < len(args); i++ {
			arg := args[i]
			switch {
			case strings.ContainsAny(arg, "<>"):
				i += len(args)
			case strings.HasPrefix(arg, "-") || !strings.ContainsAny(arg, "./"):
			case name == "sed" && !strings.ContainsAny(arg, "/."):
			case filepath.IsAbs(arg):
				files = append(files, filepath.Clean(arg))
			default:
				files = append(files, filepath.Join(at, arg))
			}
		}
	}
	return files
}

func (m measures) engineCalls() int {
	total := 0
	for _, n := range m.Engine {
		total += n
	}
	return total
}

// heads splits a shell command line into the commands that start a pipeline,
// each as its words. A command after a pipe filters what the head produced,
// so it is neither a search nor a read of its own. Here-documents are skipped.
func heads(line string) [][]string {
	var (
		found [][]string
		words []string
		word  strings.Builder
		quote byte
		tail  bool
		docs  []string
	)
	endWord := func() {
		if word.Len() > 0 {
			words = append(words, word.String())
			word.Reset()
		}
	}
	endCommand := func(piped bool) {
		endWord()
		if len(words) > 0 && !tail {
			found = append(found, words)
		}
		words, tail = nil, piped
	}
	for i := 0; i < len(line); i++ {
		c := line[i]
		switch {
		case quote != 0:
			if c == quote {
				quote = 0
			} else {
				word.WriteByte(c)
			}
		case c == '\'' || c == '"':
			quote = c
		case c == '\\' && i+1 < len(line):
			i++
			if line[i] != '\n' {
				word.WriteByte(line[i])
			}
		case c == '<' && strings.HasPrefix(line[i:], "<<") && !strings.HasPrefix(line[i:], "<<<"):
			endWord()
			rest := strings.TrimLeft(line[i+2:], "-")
			rest = strings.TrimLeft(rest, " \t")
			end := strings.IndexAny(rest, " \t\n;|&)")
			if end < 0 {
				end = len(rest)
			}
			docs = append(docs, strings.Trim(rest[:end], `'"\`))
			i = len(line) - len(rest) + end - 1
		case c == '\n':
			endCommand(false)
			for _, doc := range docs {
				at := strings.Index("\n"+line[i+1:]+"\n", "\n"+doc+"\n")
				if at < 0 {
					return found
				}
				i += at + len(doc) + 1
			}
			docs = nil
		case c == ';' || c == '(' || c == ')' || c == '{' || c == '}':
			endCommand(false)
		case c == '&':
			if word.Len() > 0 && strings.HasSuffix(word.String(), ">") {
				word.WriteByte(c)
				continue
			}
			endCommand(false)
			if strings.HasPrefix(line[i:], "&&") {
				i++
			}
		case c == '|':
			piped := !strings.HasPrefix(line[i:], "||")
			endCommand(piped)
			if !piped {
				i++
			}
		case c == ' ' || c == '\t':
			endWord()
		default:
			word.WriteByte(c)
		}
	}
	endCommand(false)
	return found
}

var assignment = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)

// bare drops what stands before the command that does the work: variables
// set for it, the commands that only run another, and vt.sh.
func bare(words []string) []string {
	for len(words) > 0 {
		switch first := filepath.Base(words[0]); {
		case assignment.MatchString(words[0]), slices.Contains([]string{"sudo", "time", "command", "exec", "nohup", "env", "then", "do", "else", "if", "while", "!"}, first):
			words = words[1:]
		case first == "timeout" && len(words) > 1:
			words = words[2:]
		case (first == "sh" || first == "bash") && len(words) > 1 && filepath.Base(words[1]) == "vt.sh":
			words = words[2:]
		default:
			return words
		}
	}
	return words
}

var (
	searchers = []string{"grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "fd"}
	readers   = []string{"cat", "head", "tail", "less", "more", "bat", "nl"}
)

// reads says whether a command names a file to read, past its options and
// redirections.
func reads(args []string) bool {
	for i := 0; i < len(args); i++ {
		switch arg := args[i]; {
		case arg == ">" || arg == ">>" || arg == "<" || arg == "2>":
			i++
		case strings.HasPrefix(arg, "-") || strings.ContainsAny(arg[:1], "<>") || strings.Contains(arg, ">"):
		default:
			return true
		}
	}
	return false
}

// searches says whether a command's words are a text search.
func searches(words []string) bool {
	return slices.Contains(searchers, filepath.Base(words[0])) || filepath.Base(words[0]) == "git" && slices.Contains(words[1:min(len(words), 5)], "grep")
}

// nameOf is the name a symbol is searched by: the last part of a name path,
// and "" for a place, a file or a query.
func nameOf(command, subject string) string {
	if !slices.Contains([]string{"refs", "calls", "impls", "types", "def", "rename"}, command) {
		return ""
	}
	if at := strings.LastIndex(subject, ":"); at >= 0 {
		subject = subject[at+1:]
	}
	name := subject[strings.LastIndex(subject, ".")+1:]
	if name == "" || strings.Trim(name, "0123456789") == "" {
		return ""
	}
	return name
}

// classes are the escapes of a search pattern that end in a letter, as the \b
// of \bName\b, which would otherwise read as part of the name.
var classes = regexp.MustCompile(`\\[a-zA-Z<>]`)

// searched says whether a tool call searched text for a name.
func searched(c call, name string) bool {
	word := regexp.MustCompile(`\b` + regexp.QuoteMeta(name) + `\b`)
	names := func(pattern string) bool { return word.MatchString(classes.ReplaceAllString(pattern, " ")) }
	if c.Command == "" {
		return slices.Contains([]string{"search", "grep"}, strings.ToLower(c.Name)) && names(c.Pattern)
	}
	for _, words := range heads(c.Command) {
		if words = bare(words); len(words) > 0 && searches(words) && names(strings.Join(words[1:], " ")) {
			return true
		}
	}
	return false
}

// uses puts the engine's commands the shim saw beside the tool calls that ran
// them. The shim knows how a command ended and the transcript knows when it
// ran, so each command is matched to the first call not yet matched whose
// command line has it with the same arguments, or else the same command.
func uses(calls []call, seen []ran) []use {
	type shown struct {
		step int
		args []string
		used bool
	}
	var lines []*shown
	for i, c := range calls {
		for _, words := range heads(c.Command) {
			if words = bare(words); len(words) > 1 && filepath.Base(words[0]) == "nyte" {
				if _, _, ok := engineCommand(words[1:]); ok {
					lines = append(lines, &shown{step: i + 1, args: words[1:]})
				}
			}
		}
	}
	var found []use
	for _, r := range seen {
		command, subject, _ := engineCommand(r.Args)
		u := use{Command: command, Subject: subject, Exit: r.Exit}
		for _, same := range []func(l *shown) bool{
			func(l *shown) bool { return slices.Equal(l.args, r.Args) },
			func(l *shown) bool { said, _, _ := engineCommand(l.args); return said == command },
		} {
			if at := slices.IndexFunc(lines, func(l *shown) bool { return !l.used && same(l) }); at >= 0 {
				lines[at].used, u.Step = true, lines[at].step
				break
			}
		}
		if name := nameOf(command, subject); name != "" && r.Exit == 0 && u.Step > 0 {
			for step := u.Step; step <= min(u.Step+2, len(calls)) && u.Confirmed == ""; step++ {
				switch {
				case !searched(calls[step-1], name):
				case step == u.Step:
					u.Confirmed = "same"
				default:
					u.Confirmed = "next"
				}
			}
		}
		found = append(found, u)
	}
	return found
}

// measure counts a trial's measures from its tool calls, and the engine's
// commands from what the shim saw of them.
func measure(calls []call, seen []ran) measures {
	refused := 0
	seen = slices.DeleteFunc(slices.Clone(seen), func(r ran) bool {
		if r.Refused {
			refused++
		}
		return r.Refused
	})
	m := measures{Steps: len(calls), Uses: uses(calls, seen), Refused: refused}
	edited := func(at float64) {
		if at > 0 && (m.FirstEdit == 0 || at < m.FirstEdit) {
			m.FirstEdit = at
		}
	}
	for i, u := range m.Uses {
		if u.Exit == 0 && slices.Contains(changers, u.Command) && !slices.Contains(seen[i].Args, "--plan") {
			m.EngineEdits++
			if u.Step > 0 {
				edited(calls[u.Step-1].At)
			}
		}
	}
	read := map[string]int{}
	for _, c := range calls {
		for _, file := range readFiles(c) {
			if read[file]++; read[file] > 1 {
				m.Rereads++
				m.MostRead = max(m.MostRead, read[file])
			}
		}
		if shellEdits(c.Command) {
			m.ShellEdits++
			edited(c.At)
		}
		if c.Command == "" && strings.EqualFold(c.Name, "edit") {
			edited(c.At)
		}
	}
	for _, u := range m.Uses {
		if m.Engine == nil {
			m.Engine, m.Exits = map[string]int{}, map[string]int{}
		}
		m.Engine[u.Command]++
		m.Exits[fmt.Sprintf("%s %d", u.Command, u.Exit)]++
		switch u.Exit {
		case 0:
			m.Complete++
		case 3:
			m.Errors++
		case 4:
			m.Partial++
		case 5:
			m.Unavailable++
		case 2:
			m.Misused++
		case 1:
			m.Failed++
		}
		if u.Confirmed != "" {
			m.Confirmed++
		}
	}
	for _, c := range calls {
		if strings.Contains(c.Path+c.Command, skillName+"/SKILL.md") {
			m.SkillRead = true
		}
		for _, words := range heads(c.Command) {
			words = bare(words)
			if len(words) == 0 {
				continue
			}
			switch name := filepath.Base(words[0]); {
			case name == "gopls", name == "typescript-language-server", (name == "tsc" || name == "tsgo") && slices.Contains(words, "--lsp"):
				m.Direct++
			case searches(words):
				m.Searches++
			case slices.Contains(readers, name) && reads(words[1:]), name == "sed" && slices.Contains(words, "-n"):
				m.Reads++
			}
		}
		if c.Command != "" {
			continue
		}
		switch strings.ToLower(c.Name) {
		case "lsp":
			m.Direct++
		case "search", "find_files", "grep", "glob":
			m.Searches++
		case "read":
			m.Reads++
		case "edit":
			m.Edits++
		}
	}
	return m
}
